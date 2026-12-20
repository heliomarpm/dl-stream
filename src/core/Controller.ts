import { EventEmitter } from "node:events";
import { createWriteStream, promises as fsPromises } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import { isHlsContentType } from "../hls/HlsParser";
import { DownloadError } from "./errors";
import type { DownloadFileInput, DownloadProgress, RetryEvent, WarningEvent } from "./interfaces";
import type { ResumeUnsupportedPolicy } from "./persistence";
import type { ConflictPolicy } from "./types";
import { ConsoleLog, createThrottleStream, FileHelper, SpeedFormatter, TokenBucket, verifyFileChecksum } from "./utils";
import { abortableDelay, cancelBodySafely, createHttpError, resolveRetryOptions, toHeaderRecord } from "./utils/HttpUtils";

/** @internal */
const DEFAULT_TIMEOUT_MS = 5000;

export interface DownloadMetadataEvent {
	fileId?: string;
	groupId?: string;
	fileName: string;
	partPath: string;
	totalBytes: number;
	etag?: string;
	lastModified?: string;
}

export interface DownloadFileResult {
	fileName: string;
	fullPath: string;
	partPath?: string;
	downloadedBytes: number;
	totalBytes: number;
	etag?: string;
	lastModified?: string;
	skipped: boolean;
	hlsDetected?: {
		content: string;
		finalUrl: string;
	};
}

export type ControllerDownloadInput = DownloadFileInput & {
	groupId?: string;
	partPath?: string;
	resumeOffset?: number;
	etag?: string;
	lastModified?: string;
	onResumeUnsupported?: ResumeUnsupportedPolicy;
	throttleBuckets?: TokenBucket[];
};

interface ResumeContext {
	activeOffset: number;
	expectedEtag?: string;
	expectedLastModified?: string;
	onResumeUnsupported: ResumeUnsupportedPolicy;
	fetchInit: Omit<RequestInit, "signal" | "headers">;
	userHeaders?: RequestInit["headers"];
	signal?: AbortSignal;
}

interface ResolvedDestination {
	fullPath: string;
	partPath: string;
	fileName: string;
	skipped: boolean;
}

async function getExistingFileSize(targetPath: string | undefined): Promise<number> {
	if (!targetPath) {
		return 0;
	}
	try {
		const stats = await fsPromises.stat(targetPath);
		return stats.isFile() ? stats.size : 0;
	} catch {
		return 0;
	}
}

function parseContentRange(header: string | null): { start: number; end?: number; total?: number } | null {
	if (!header) {
		return null;
	}
	const fullMatch = header.match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
	if (fullMatch?.[1] && fullMatch[2] && fullMatch[3]) {
		return {
			start: Number.parseInt(fullMatch[1], 10),
			end: Number.parseInt(fullMatch[2], 10),
			total: fullMatch[3] === "*" ? undefined : Number.parseInt(fullMatch[3], 10),
		};
	}
	const unsatisfiedMatch = header.match(/^bytes\s+\*\/(\d+)$/i);
	if (unsatisfiedMatch?.[1]) {
		return {
			start: -1,
			total: Number.parseInt(unsatisfiedMatch[1], 10),
		};
	}
	return null;
}

class Controller {
	private events: EventEmitter;
	private consoleLog: ConsoleLog;

	/**
	 * Initializes the `Controller` instance with an optional flag to enable logging.
	 * @param displayLog Flag indicating whether to display log messages. Default is false.
	 */
	constructor(displayLog = false) {
		this.consoleLog = new ConsoleLog(displayLog);
		this.events = new EventEmitter();
	}

	private emitProgress(progress: DownloadProgress) {
		this.events.emit("progress", progress);
	}

	private emitRetry(event: RetryEvent) {
		this.events.emit("retry", event);
	}

	private emitWarning(event: WarningEvent) {
		this.events.emit("warning", event);
	}

	private emitMetadata(event: DownloadMetadataEvent) {
		this.events.emit("metadata", event);
	}

	private buildSignal(userSignal?: AbortSignal | null, timeout = DEFAULT_TIMEOUT_MS): AbortSignal | undefined {
		const timeoutSignal = timeout > 0 ? AbortSignal.timeout(timeout) : undefined;
		if (userSignal && timeoutSignal) {
			return AbortSignal.any([userSignal, timeoutSignal]);
		}
		return userSignal ?? timeoutSignal;
	}

	private isNonRetryableError(error: unknown, retryableStatusCodes: number[]): boolean {
		if (!(error instanceof DownloadError)) {
			return false;
		}
		if (
			error.code === "FILE_NOT_FOUND" ||
			error.code === "EMPTY_RESPONSE_BODY" ||
			error.code === "CHECKSUM_MISMATCH" ||
			error.code === "RESUME_NOT_SUPPORTED" ||
			error.code === "REMOTE_FILE_CHANGED"
		) {
			return true;
		}
		return error.statusCode !== undefined && !retryableStatusCodes.includes(error.statusCode);
	}

	private async refetchFromStart(item: ControllerDownloadInput, ctx: ResumeContext): Promise<Response> {
		const response = await fetch(item.url, { ...ctx.fetchInit, headers: toHeaderRecord(ctx.userHeaders), signal: ctx.signal });
		if (!response.ok) {
			const httpError = createHttpError(response);
			await cancelBodySafely(response.body);
			throw httpError;
		}
		return response;
	}

	private async handleRangeNotSatisfiable(
		response: Response,
		item: ControllerDownloadInput,
		ctx: ResumeContext
	): Promise<{ completed: DownloadFileResult } | { response: Response }> {
		const contentRange = parseContentRange(response.headers.get("content-range"));
		await cancelBodySafely(response.body);

		if (contentRange?.total !== undefined && contentRange.total === ctx.activeOffset && item.partPath) {
			const finalPath = item.partPath.endsWith(".part") ? item.partPath.slice(0, -".part".length) : item.partPath;
			await fsPromises.rename(item.partPath, finalPath);
			const fileName = FileHelper.sanitizeFileName(finalPath.split(/[\\/]/).pop()) ?? finalPath;
			return {
				completed: {
					fileName,
					fullPath: finalPath,
					downloadedBytes: ctx.activeOffset,
					totalBytes: contentRange.total,
					etag: ctx.expectedEtag,
					lastModified: ctx.expectedLastModified,
					skipped: false,
				},
			};
		}

		if (ctx.onResumeUnsupported === "fail") {
			throw new DownloadError("RESUME_NOT_SUPPORTED", "Server returned 416 Range Not Satisfiable", { statusCode: 416 });
		}

		this.emitWarning({
			code: "RESUME_NOT_SUPPORTED",
			message: "Server returned 416 Range Not Satisfiable; restarting download from byte 0",
			fileId: item.id,
			groupId: item.groupId,
		});
		ctx.activeOffset = 0;
		ctx.expectedEtag = undefined;
		ctx.expectedLastModified = undefined;
		return { response: await this.refetchFromStart(item, ctx) };
	}

	private async negotiateResumeResponse(
		initialResponse: Response,
		item: ControllerDownloadInput,
		ctx: ResumeContext
	): Promise<{ response: Response; appendMode: boolean; startOffset: number; totalBytes: number; responseEtag?: string; responseLastModified?: string }> {
		let response = initialResponse;
		const responseEtag = response.headers.get("etag") ?? undefined;
		const responseLastModified = response.headers.get("last-modified") ?? undefined;

		if (ctx.activeOffset <= 0) {
			const contentLengthHeader = response.headers.get("content-length");
			return {
				response,
				appendMode: false,
				startOffset: 0,
				totalBytes: contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0,
				responseEtag,
				responseLastModified,
			};
		}

		const etagChanged = Boolean(ctx.expectedEtag && responseEtag && ctx.expectedEtag !== responseEtag);
		const lastModifiedChanged = Boolean(ctx.expectedLastModified && responseLastModified && ctx.expectedLastModified !== responseLastModified);

		if (etagChanged || lastModifiedChanged) {
			if (ctx.onResumeUnsupported === "fail") {
				await cancelBodySafely(response.body);
				throw new DownloadError("REMOTE_FILE_CHANGED", "Remote file validator (ETag/Last-Modified) changed");
			}
			this.emitWarning({
				code: "REMOTE_FILE_CHANGED",
				message: "Remote file validator changed; restarting download from byte 0",
				fileId: item.id,
				groupId: item.groupId,
			});
			ctx.activeOffset = 0;
			ctx.expectedEtag = responseEtag;
			ctx.expectedLastModified = responseLastModified;
			if (response.status === 206) {
				await cancelBodySafely(response.body);
				response = await this.refetchFromStart(item, ctx);
			}
		} else if (response.status === 206) {
			const contentRange = parseContentRange(response.headers.get("content-range"));
			if (contentRange && contentRange.start === ctx.activeOffset) {
				const contentLengthHeader = response.headers.get("content-length");
				const remainingLength = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;
				return {
					response,
					appendMode: true,
					startOffset: ctx.activeOffset,
					totalBytes: contentRange.total ?? (remainingLength > 0 ? ctx.activeOffset + remainingLength : 0),
					responseEtag,
					responseLastModified,
				};
			}
			if (ctx.onResumeUnsupported === "fail") {
				await cancelBodySafely(response.body);
				throw new DownloadError("RESUME_NOT_SUPPORTED", `Invalid Content-Range for offset ${ctx.activeOffset}`, { statusCode: 206 });
			}
			this.emitWarning({
				code: "RESUME_NOT_SUPPORTED",
				message: `Invalid Content-Range for offset ${ctx.activeOffset}; restarting download from byte 0`,
				fileId: item.id,
				groupId: item.groupId,
			});
			await cancelBodySafely(response.body);
			ctx.activeOffset = 0;
			response = await this.refetchFromStart(item, ctx);
		} else {
			if (ctx.onResumeUnsupported === "fail") {
				await cancelBodySafely(response.body);
				throw new DownloadError("RESUME_NOT_SUPPORTED", "Server ignored Range header and responded with 200 OK", { statusCode: response.status });
			}
			this.emitWarning({
				code: "RESUME_NOT_SUPPORTED",
				message: "Server does not support Range requests; restarting download from byte 0",
				fileId: item.id,
				groupId: item.groupId,
			});
			ctx.activeOffset = 0;
		}

		const contentLengthHeader = response.headers.get("content-length");
		return {
			response,
			appendMode: false,
			startOffset: 0,
			totalBytes: contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0,
			responseEtag,
			responseLastModified,
		};
	}

	private async resolveDestination(
		item: ControllerDownloadInput,
		response: Response,
		directory: string,
		conflictPolicy: ConflictPolicy,
		appendMode: boolean
	): Promise<ResolvedDestination> {
		const resolvedFileName =
			FileHelper.sanitizeFileName(item.fileName) ??
			FileHelper.getFileNameFromContentDisposition(response.headers.get("content-disposition")) ??
			FileHelper.sanitizeFileName(FileHelper.getFileName(item.url));

		if (!resolvedFileName) {
			await cancelBodySafely(response.body);
			throw new DownloadError("FILE_NOT_FOUND", "FILE_NOT_FOUND");
		}

		if (!response.body) {
			throw new DownloadError("EMPTY_RESPONSE_BODY", "EMPTY_RESPONSE_BODY");
		}

		await FileHelper.ensureDir(directory);

		if (appendMode && item.partPath) {
			const fullPath = item.partPath.endsWith(".part") ? item.partPath.slice(0, -".part".length) : item.partPath;
			return { fullPath, partPath: item.partPath, fileName: resolvedFileName, skipped: false };
		}

		const conflict = await FileHelper.resolveConflictPath(directory, resolvedFileName, conflictPolicy);
		if (conflict.skipped) {
			await cancelBodySafely(response.body);
			this.emitWarning({
				code: "FILE_SKIPPED",
				message: `File already exists and was skipped: ${conflict.fullPath}`,
				fileId: item.id,
				groupId: item.groupId,
			});
			return { fullPath: conflict.fullPath, partPath: `${conflict.fullPath}.part`, fileName: conflict.fileName, skipped: true };
		}

		return { fullPath: conflict.fullPath, partPath: `${conflict.fullPath}.part`, fileName: conflict.fileName, skipped: false };
	}

	private async streamAndFinalize(
		response: Response,
		item: ControllerDownloadInput,
		destination: ResolvedDestination,
		startOffset: number,
		totalBytes: number,
		appendMode: boolean,
		signal?: AbortSignal
	): Promise<number> {
		const progress: DownloadProgress = {
			fileId: item.id,
			groupId: item.groupId,
			fullDirectory: destination.fullPath,
			fileName: destination.fileName,
			percentage: totalBytes > 0 ? Math.min((startOffset / totalBytes) * 100, 100) : 0,
			downloadedBytes: startOffset,
			totalBytes,
			speed: { value: 0, unit: "" },
		};

		const writerStream = createWriteStream(destination.partPath, { flags: appendMode ? "a" : "w" });
		const readable = Readable.fromWeb(response.body as NodeReadableStream);

		let sessionBytes = 0;
		const startTime = Date.now();

		readable.on("data", (chunk: Buffer | Uint8Array) => {
			sessionBytes += chunk.length;
			const downloadedBytes = startOffset + sessionBytes;
			const elapsedSeconds = Math.max((Date.now() - startTime) / 1000, 0.001);
			progress.downloadedBytes = downloadedBytes;
			progress.speed = SpeedFormatter.formatUnit(sessionBytes / elapsedSeconds);
			progress.percentage = totalBytes > 0 ? Math.min((downloadedBytes / totalBytes) * 100, 100) : 0;

			this.emitProgress(progress);
		});

		const activeBuckets: TokenBucket[] = [...(item.throttleBuckets ?? [])];
		if (item.maxBytesPerSecond !== undefined && item.maxBytesPerSecond > 0) {
			activeBuckets.push(new TokenBucket(item.maxBytesPerSecond));
		}

		if (activeBuckets.length > 0) {
			const throttleStreams = activeBuckets.map((bucket) => createThrottleStream(bucket, signal));
			await pipeline([readable, ...throttleStreams, writerStream]);
		} else {
			await pipeline(readable, writerStream);
		}

		if (item.checksum) {
			try {
				await verifyFileChecksum(destination.partPath, item.checksum);
			} catch (checksumError) {
				await fsPromises.unlink(destination.partPath).catch(() => {});
				throw checksumError;
			}
		}

		await fsPromises.rename(destination.partPath, destination.fullPath);
		this.consoleLog.show(`Download of ${destination.fileName} completed`);

		return startOffset + sessionBytes;
	}

	/**
	 * Downloads a file using a `.part` temp file, optional HTTP Range resume, retry, Content-Disposition resolution, checksum and conflict policy.
	 */
	async downloadFile(item: ControllerDownloadInput): Promise<DownloadFileResult> {
		const { timeout = DEFAULT_TIMEOUT_MS, signal: userSignal, headers: userHeaders, ...fetchInit } = item.options ?? {};
		const retry = resolveRetryOptions(item.retry);
		const directory = item.directory || "./downloads";
		const conflictPolicy = item.conflictPolicy ?? "overwrite";

		const diskPartSize = await getExistingFileSize(item.partPath);
		const ctx: ResumeContext = {
			activeOffset: Math.max(diskPartSize, 0),
			expectedEtag: item.etag,
			expectedLastModified: item.lastModified,
			onResumeUnsupported: item.onResumeUnsupported ?? "restart",
			fetchInit,
			userHeaders,
		};

		for (let attempt = 1; attempt <= retry.maxAttempts; attempt++) {
			ctx.signal = this.buildSignal(userSignal, timeout);

			try {
				const requestHeaders = toHeaderRecord(userHeaders);
				if (ctx.activeOffset > 0) {
					requestHeaders.Range = `bytes=${ctx.activeOffset}-`;
					const validator = ctx.expectedEtag ?? ctx.expectedLastModified;
					if (validator) {
						requestHeaders["If-Range"] = validator;
					}
				}

				let response = await fetch(item.url, { ...fetchInit, headers: requestHeaders, signal: ctx.signal });

				if (ctx.activeOffset > 0 && response.status === 416) {
					const handled = await this.handleRangeNotSatisfiable(response, item, ctx);
					if ("completed" in handled) {
						return handled.completed;
					}
					response = handled.response;
				}

				if (!response.ok) {
					const httpError = createHttpError(response);
					await cancelBodySafely(response.body);
					throw httpError;
				}

				const negotiated = await this.negotiateResumeResponse(response, item, ctx);

				if (!negotiated.appendMode && isHlsContentType(negotiated.response.headers.get("content-type"))) {
					const content = await negotiated.response.text();
					return {
						fileName: item.fileName ?? "",
						fullPath: "",
						downloadedBytes: 0,
						totalBytes: 0,
						skipped: false,
						hlsDetected: {
							content,
							finalUrl: negotiated.response.url || item.url,
						},
					};
				}

				const destination = await this.resolveDestination(item, negotiated.response, directory, conflictPolicy, negotiated.appendMode);
				if (destination.skipped) {
					return {
						fileName: destination.fileName,
						fullPath: destination.fullPath,
						downloadedBytes: 0,
						totalBytes: 0,
						skipped: true,
					};
				}

				const finalEtag = negotiated.responseEtag ?? ctx.expectedEtag;
				const finalLastModified = negotiated.responseLastModified ?? ctx.expectedLastModified;

				this.emitMetadata({
					fileId: item.id,
					groupId: item.groupId,
					fileName: destination.fileName,
					partPath: destination.partPath,
					totalBytes: negotiated.totalBytes,
					etag: finalEtag,
					lastModified: finalLastModified,
				});

				const downloadedBytes = await this.streamAndFinalize(
					negotiated.response,
					item,
					destination,
					negotiated.startOffset,
					negotiated.totalBytes,
					negotiated.appendMode,
					ctx.signal
				);

				return {
					fileName: destination.fileName,
					fullPath: destination.fullPath,
					downloadedBytes,
					totalBytes: negotiated.totalBytes,
					etag: finalEtag,
					lastModified: finalLastModified,
					skipped: false,
				};
			} catch (error: unknown) {
				const normalizedError = error instanceof Error ? error : new Error(String(error));

				if (userSignal?.aborted || this.isNonRetryableError(error, retry.retryableStatusCodes) || attempt >= retry.maxAttempts) {
					throw normalizedError;
				}

				const delayMs = Math.min(retry.baseDelayMs * 2 ** (attempt - 1), retry.maxDelayMs);
				this.emitRetry({
					fileId: item.id,
					groupId: item.groupId,
					attempt,
					maxAttempts: retry.maxAttempts,
					delayMs,
					error: normalizedError,
				});
				await abortableDelay(delayMs, userSignal);
			}
		}

		throw new Error("Download failed after maximum retry attempts");
	}

	onProgress(callback: (progress: DownloadProgress) => void) {
		this.events.on("progress", callback);
	}

	onRetry(callback: (event: RetryEvent) => void) {
		this.events.on("retry", callback);
	}

	onWarning(callback: (event: WarningEvent) => void) {
		this.events.on("warning", callback);
	}

	onMetadata(callback: (event: DownloadMetadataEvent) => void) {
		this.events.on("metadata", callback);
	}
}

export { Controller };
