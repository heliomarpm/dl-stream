import { EventEmitter } from "node:events";
import { createWriteStream, promises as fsPromises } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import { isHlsContentType } from "../hls/HlsParser";
import { DownloadError, type DownloadErrorCode } from "./errors";
import type { DownloadFileInput, DownloadProgress, RetryEvent, RetryOptions, WarningEvent } from "./interfaces";
import type { ResumeUnsupportedPolicy } from "./persistence";
import { ConsoleLog, createThrottleStream, FileHelper, SpeedFormatter, TokenBucket, verifyFileChecksum } from "./utils";

/** @internal */
const DEFAULT_TIMEOUT_MS = 5000;
/** @internal */
const DEFAULT_RETRY_OPTIONS: Required<RetryOptions> = {
	maxAttempts: 3,
	baseDelayMs: 500,
	maxDelayMs: 15000,
	retryableStatusCodes: [408, 429, 500, 502, 503, 504],
};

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

async function cancelBodySafely(body: ReadableStream<Uint8Array> | null): Promise<void> {
	if (!body) {
		return;
	}
	try {
		await body.cancel();
	} catch {
		// Ignore cancellation errors on unused response bodies
	}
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

function abortableDelay(ms: number, signal?: AbortSignal | null): Promise<void> {
	if (ms <= 0) {
		return Promise.resolve();
	}
	if (signal?.aborted) {
		return Promise.reject(signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"));
	}
	return new Promise<void>((resolve, reject) => {
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"));
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function toHeaderRecord(headers?: RequestInit["headers"]): Record<string, string> {
	const record: Record<string, string> = {};
	if (!headers) {
		return record;
	}
	if (headers instanceof Headers) {
		headers.forEach((value, key) => {
			record[key] = value;
		});
	} else if (Array.isArray(headers)) {
		for (const [key, value] of headers) {
			record[key] = String(value);
		}
	} else {
		for (const [key, value] of Object.entries(headers)) {
			record[key] = String(value);
		}
	}
	return record;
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

	/**
	 * Builds the combined AbortSignal from an optional user signal and timeout.
	 */
	private buildSignal(userSignal?: AbortSignal | null, timeout = DEFAULT_TIMEOUT_MS): AbortSignal | undefined {
		const timeoutSignal = timeout > 0 ? AbortSignal.timeout(timeout) : undefined;

		if (userSignal && timeoutSignal) {
			return AbortSignal.any([userSignal, timeoutSignal]);
		}

		return userSignal ?? timeoutSignal;
	}

	private resolveRetryOptions(retry?: RetryOptions): Required<RetryOptions> {
		return {
			maxAttempts: Math.max(1, retry?.maxAttempts ?? DEFAULT_RETRY_OPTIONS.maxAttempts),
			baseDelayMs: Math.max(0, retry?.baseDelayMs ?? DEFAULT_RETRY_OPTIONS.baseDelayMs),
			maxDelayMs: Math.max(0, retry?.maxDelayMs ?? DEFAULT_RETRY_OPTIONS.maxDelayMs),
			retryableStatusCodes: retry?.retryableStatusCodes ?? DEFAULT_RETRY_OPTIONS.retryableStatusCodes,
		};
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
		if (error.statusCode !== undefined && !retryableStatusCodes.includes(error.statusCode)) {
			return true;
		}
		return false;
	}

	/**
	 * Downloads a file using a `.part` temp file, optional HTTP Range resume, retry, Content-Disposition resolution and conflict policy.
	 */
	async downloadFile(item: ControllerDownloadInput): Promise<DownloadFileResult> {
		const { timeout = DEFAULT_TIMEOUT_MS, signal: userSignal, headers: userHeaders, ...fetchInit } = item.options ?? {};
		const retry = this.resolveRetryOptions(item.retry);
		const directory = item.directory || "./downloads";
		const conflictPolicy = item.conflictPolicy ?? "overwrite";
		const onResumeUnsupported = item.onResumeUnsupported ?? "restart";

		const diskPartSize = await getExistingFileSize(item.partPath);
		let activeOffset = Math.max(diskPartSize, 0);
		let expectedEtag = item.etag;
		let expectedLastModified = item.lastModified;

		for (let attempt = 1; attempt <= retry.maxAttempts; attempt++) {
			const signal = this.buildSignal(userSignal, timeout);
			let response: Response | undefined;

			try {
				const requestHeaders = toHeaderRecord(userHeaders);
				if (activeOffset > 0) {
					requestHeaders.Range = `bytes=${activeOffset}-`;
					const validator = expectedEtag ?? expectedLastModified;
					if (validator) {
						requestHeaders["If-Range"] = validator;
					}
				}

				response = await fetch(item.url, { ...fetchInit, headers: requestHeaders, signal });

				// Handle 416 Range Not Satisfiable
				if (activeOffset > 0 && response.status === 416) {
					const contentRange = parseContentRange(response.headers.get("content-range"));
					await cancelBodySafely(response.body);
					if (contentRange?.total !== undefined && contentRange.total === activeOffset && item.partPath) {
						const finalPath = item.partPath.endsWith(".part") ? item.partPath.slice(0, -".part".length) : item.partPath;
						await fsPromises.rename(item.partPath, finalPath);
						const fileName = FileHelper.sanitizeFileName(finalPath.split(/[\\/]/).pop()) ?? finalPath;
						return {
							fileName,
							fullPath: finalPath,
							downloadedBytes: activeOffset,
							totalBytes: contentRange.total,
							etag: expectedEtag,
							lastModified: expectedLastModified,
							skipped: false,
						};
					}

					if (onResumeUnsupported === "fail") {
						throw new DownloadError("RESUME_NOT_SUPPORTED", "Server returned 416 Range Not Satisfiable", { statusCode: 416 });
					}

					this.emitWarning({
						code: "RESUME_NOT_SUPPORTED",
						message: "Server returned 416 Range Not Satisfiable; restarting download from byte 0",
						fileId: item.id,
						groupId: item.groupId,
					});
					activeOffset = 0;
					expectedEtag = undefined;
					expectedLastModified = undefined;
					response = await fetch(item.url, { ...fetchInit, headers: toHeaderRecord(userHeaders), signal });
				}

				if (!response.ok) {
					const httpError = new DownloadError(`HTTP_${response.status}` as DownloadErrorCode, `HTTP_${response.status}: ${response.statusText || "Request failed"}`, {
						statusCode: response.status,
					});
					await cancelBodySafely(response.body);
					throw httpError;
				}

				const responseEtag = response.headers.get("etag") ?? undefined;
				const responseLastModified = response.headers.get("last-modified") ?? undefined;

				let appendMode = false;
				let startOffset = 0;
				let totalBytes = 0;

				if (activeOffset > 0) {
					const etagChanged = Boolean(expectedEtag && responseEtag && expectedEtag !== responseEtag);
					const lastModifiedChanged = Boolean(expectedLastModified && responseLastModified && expectedLastModified !== responseLastModified);

					if (etagChanged || lastModifiedChanged) {
						if (onResumeUnsupported === "fail") {
							await cancelBodySafely(response.body);
							throw new DownloadError("REMOTE_FILE_CHANGED", "Remote file validator (ETag/Last-Modified) changed");
						}
						this.emitWarning({
							code: "REMOTE_FILE_CHANGED",
							message: "Remote file validator changed; restarting download from byte 0",
							fileId: item.id,
							groupId: item.groupId,
						});
						activeOffset = 0;
						expectedEtag = responseEtag;
						expectedLastModified = responseLastModified;
						if (response.status === 206) {
							await cancelBodySafely(response.body);
							response = await fetch(item.url, { ...fetchInit, headers: toHeaderRecord(userHeaders), signal });
							if (!response.ok) {
								const httpError = new DownloadError(
									`HTTP_${response.status}` as DownloadErrorCode,
									`HTTP_${response.status}: ${response.statusText || "Request failed"}`,
									{
										statusCode: response.status,
									}
								);
								await cancelBodySafely(response.body);
								throw httpError;
							}
						}
					} else if (response.status === 206) {
						const contentRange = parseContentRange(response.headers.get("content-range"));
						if (contentRange && contentRange.start === activeOffset) {
							appendMode = true;
							startOffset = activeOffset;
							const contentLengthHeader = response.headers.get("content-length");
							const remainingLength = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;
							totalBytes = contentRange.total ?? (remainingLength > 0 ? activeOffset + remainingLength : 0);
						} else if (onResumeUnsupported === "fail") {
							await cancelBodySafely(response.body);
							throw new DownloadError("RESUME_NOT_SUPPORTED", `Invalid Content-Range for offset ${activeOffset}`, { statusCode: 206 });
						} else {
							this.emitWarning({
								code: "RESUME_NOT_SUPPORTED",
								message: `Invalid Content-Range for offset ${activeOffset}; restarting download from byte 0`,
								fileId: item.id,
								groupId: item.groupId,
							});
							await cancelBodySafely(response.body);
							activeOffset = 0;
							response = await fetch(item.url, { ...fetchInit, headers: toHeaderRecord(userHeaders), signal });
							if (!response.ok) {
								const httpError = new DownloadError(
									`HTTP_${response.status}` as DownloadErrorCode,
									`HTTP_${response.status}: ${response.statusText || "Request failed"}`,
									{
										statusCode: response.status,
									}
								);
								await cancelBodySafely(response.body);
								throw httpError;
							}
						}
					} else {
						// Server responded 200 OK instead of 206 Partial Content
						if (onResumeUnsupported === "fail") {
							await cancelBodySafely(response.body);
							throw new DownloadError("RESUME_NOT_SUPPORTED", "Server ignored Range header and responded with 200 OK", { statusCode: response.status });
						}
						this.emitWarning({
							code: "RESUME_NOT_SUPPORTED",
							message: "Server does not support Range requests; restarting download from byte 0",
							fileId: item.id,
							groupId: item.groupId,
						});
						activeOffset = 0;
					}
				}

				if (!appendMode && isHlsContentType(response.headers.get("content-type"))) {
					const content = await response.text();
					return {
						fileName: item.fileName ?? "",
						fullPath: "",
						downloadedBytes: 0,
						totalBytes: 0,
						skipped: false,
						hlsDetected: {
							content,
							finalUrl: response.url || item.url,
						},
					};
				}

				if (!appendMode) {
					const contentLengthHeader = response.headers.get("content-length");
					totalBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;
				}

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

				let fullPath: string;
				let partPath: string;
				let fileName: string;

				if (appendMode && item.partPath) {
					partPath = item.partPath;
					fullPath = partPath.endsWith(".part") ? partPath.slice(0, -".part".length) : partPath;
					fileName = resolvedFileName;
				} else {
					const conflict = await FileHelper.resolveConflictPath(directory, resolvedFileName, conflictPolicy);
					if (conflict.skipped) {
						await cancelBodySafely(response.body);
						this.emitWarning({
							code: "FILE_SKIPPED",
							message: `File already exists and was skipped: ${conflict.fullPath}`,
							fileId: item.id,
							groupId: item.groupId,
						});
						return {
							fileName: conflict.fileName,
							fullPath: conflict.fullPath,
							downloadedBytes: 0,
							totalBytes: 0,
							skipped: true,
						};
					}
					fullPath = conflict.fullPath;
					fileName = conflict.fileName;
					partPath = `${fullPath}.part`;
				}

				const finalEtag = responseEtag ?? expectedEtag;
				const finalLastModified = responseLastModified ?? expectedLastModified;

				this.emitMetadata({
					fileId: item.id,
					groupId: item.groupId,
					fileName,
					partPath,
					totalBytes,
					etag: finalEtag,
					lastModified: finalLastModified,
				});

				const progress: DownloadProgress = {
					fileId: item.id,
					groupId: item.groupId,
					fullDirectory: fullPath,
					fileName,
					percentage: totalBytes > 0 ? Math.min((startOffset / totalBytes) * 100, 100) : 0,
					downloadedBytes: startOffset,
					totalBytes,
					speed: { value: 0, unit: "" },
				};

				const writerStream = createWriteStream(partPath, { flags: appendMode ? "a" : "w" });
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
						await verifyFileChecksum(partPath, item.checksum);
					} catch (checksumError) {
						await fsPromises.unlink(partPath).catch(() => {});
						throw checksumError;
					}
				}

				await fsPromises.rename(partPath, fullPath);
				this.consoleLog.show(`Download of ${fileName} completed`);

				return {
					fileName,
					fullPath,
					downloadedBytes: startOffset + sessionBytes,
					totalBytes,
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
