import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { createReadStream, createWriteStream, promises as fsPromises } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";

import type { DownloadFileResult } from "../core/Controller";
import { DownloadError } from "../core/errors";
import type { DownloadFileInput, DownloadProgress, DownloadRequestOptions, RetryEvent, RetryOptions, WarningEvent } from "../core/interfaces";
import { FileHelper, SpeedFormatter, verifyFileChecksum } from "../core/utils";
import { TaskQueue } from "../core/utils/TaskQueue";
import { FfmpegRemuxer } from "./FfmpegRemuxer";
import { HlsDecryptor } from "./HlsDecryptor";
import { HlsParser } from "./HlsParser";
import type { HlsByteRange, HlsMediaPlaylist, HlsPersistedMetadata, HlsSegment } from "./types";

const DEFAULT_SEGMENT_CONCURRENCY = 4;
const DEFAULT_RETRY_OPTIONS: Required<RetryOptions> = {
	maxAttempts: 3,
	baseDelayMs: 500,
	maxDelayMs: 15000,
	retryableStatusCodes: [408, 429, 500, 502, 503, 504],
};

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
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

export type HlsControllerInput = DownloadFileInput & {
	groupId?: string;
	persistedHls?: HlsPersistedMetadata;
	prefetchedPlaylist?: {
		content: string;
		finalUrl: string;
	};
};

async function fileHasContent(targetPath: string): Promise<boolean> {
	try {
		const stats = await fsPromises.stat(targetPath);
		return stats.isFile() && stats.size > 0;
	} catch {
		return false;
	}
}

async function concatenateFiles(inputs: string[], outputPath: string): Promise<number> {
	const writer = createWriteStream(outputPath, { flags: "w" });
	let totalBytes = 0;

	try {
		for (const inputPath of inputs) {
			const stats = await fsPromises.stat(inputPath);
			totalBytes += stats.size;
			await new Promise<void>((resolve, reject) => {
				const reader = createReadStream(inputPath);
				reader.on("error", reject);
				reader.on("end", resolve);
				reader.pipe(writer, { end: false });
			});
		}
		await new Promise<void>((resolve, reject) => {
			writer.end((err?: Error | null) => (err ? reject(err) : resolve()));
		});
	} catch (error: unknown) {
		writer.destroy();
		throw error;
	}

	return totalBytes;
}

function buildFetchHeaders(options: DownloadRequestOptions | undefined, byteRange?: HlsByteRange): Record<string, string> {
	const headers: Record<string, string> = {};
	const source = options?.headers;
	if (source instanceof Headers) {
		source.forEach((value, key) => {
			headers[key] = value;
		});
	} else if (Array.isArray(source)) {
		for (const [key, value] of source) {
			headers[key] = String(value);
		}
	} else if (source) {
		for (const [key, value] of Object.entries(source)) {
			headers[key] = String(value);
		}
	}
	if (byteRange) {
		headers.Range = `bytes=${byteRange.offset}-${byteRange.offset + byteRange.length - 1}`;
	}
	return headers;
}

export class HlsController {
	private readonly events = new EventEmitter();
	private readonly decryptor = new HlsDecryptor();

	private emitProgress(progress: DownloadProgress): void {
		this.events.emit("progress", progress);
	}

	private emitWarning(event: WarningEvent): void {
		this.events.emit("warning", event);
	}

	private emitRetry(event: RetryEvent): void {
		this.events.emit("retry", event);
	}

	private emitHlsMetadata(meta: HlsPersistedMetadata): void {
		this.events.emit("hlsMetadata", meta);
	}

	private async fetchText(url: string, options: DownloadRequestOptions | undefined, signal?: AbortSignal): Promise<{ text: string; finalUrl: string }> {
		const { timeout: _t, signal: _s, headers: _h, ...fetchInit } = options ?? {};
		const response = await fetch(url, { ...fetchInit, headers: buildFetchHeaders(options), signal });
		if (!response.ok) {
			throw new DownloadError(`HTTP_${response.status}` as `HTTP_${number}`, `HTTP_${response.status}: ${response.statusText || "Request failed"}`, {
				statusCode: response.status,
			});
		}
		return { text: await response.text(), finalUrl: response.url || url };
	}

	private resolveRetryOptions(retry?: RetryOptions): Required<RetryOptions> {
		return {
			maxAttempts: Math.max(1, retry?.maxAttempts ?? DEFAULT_RETRY_OPTIONS.maxAttempts),
			baseDelayMs: Math.max(0, retry?.baseDelayMs ?? DEFAULT_RETRY_OPTIONS.baseDelayMs),
			maxDelayMs: Math.max(0, retry?.maxDelayMs ?? DEFAULT_RETRY_OPTIONS.maxDelayMs),
			retryableStatusCodes: retry?.retryableStatusCodes ?? DEFAULT_RETRY_OPTIONS.retryableStatusCodes,
		};
	}

	private async downloadSegmentBuffer(
		url: string,
		options: DownloadRequestOptions | undefined,
		byteRange: HlsByteRange | undefined,
		signal: AbortSignal | undefined,
		retry: Required<RetryOptions>,
		meta: { fileId?: string; groupId?: string }
	): Promise<Buffer> {
		const { timeout: _t, signal: _s, headers: _h, ...fetchInit } = options ?? {};

		for (let attempt = 1; attempt <= retry.maxAttempts; attempt++) {
			try {
				const response = await fetch(url, { ...fetchInit, headers: buildFetchHeaders(options, byteRange), signal });
				if (!response.ok) {
					const httpError = new DownloadError(
						`HTTP_${response.status}` as `HTTP_${number}`,
						`HTTP_${response.status}: ${response.statusText || "Segment download failed"}`,
						{
							statusCode: response.status,
						}
					);
					await response.body?.cancel().catch(() => {});
					throw httpError;
				}
				return Buffer.from(await response.arrayBuffer());
			} catch (error: unknown) {
				const normalizedError = error instanceof Error ? error : new Error(String(error));
				const isNonRetryable = error instanceof DownloadError && error.statusCode !== undefined && !retry.retryableStatusCodes.includes(error.statusCode);
				if (signal?.aborted || isNonRetryable || attempt >= retry.maxAttempts) {
					throw normalizedError;
				}
				const delayMs = Math.min(retry.baseDelayMs * 2 ** (attempt - 1), retry.maxDelayMs);
				this.emitRetry({
					fileId: meta.fileId,
					groupId: meta.groupId,
					attempt,
					maxAttempts: retry.maxAttempts,
					delayMs,
					error: normalizedError,
				});
				await abortableDelay(delayMs, signal);
			}
		}

		throw new Error("Segment download failed after maximum retry attempts");
	}

	private async downloadTrackSegments(
		playlist: HlsMediaPlaylist,
		tempDir: string,
		prefix: string,
		completedSet: Set<number>,
		concurrency: number,
		options: DownloadRequestOptions | undefined,
		signal: AbortSignal | undefined,
		retry: Required<RetryOptions>,
		meta: { fileId?: string; groupId?: string },
		onSegmentDone: (segmentIndex: number, bytes: number) => void
	): Promise<string[]> {
		const filePaths: string[] = [];
		const pending: HlsSegment[] = [];

		// Optional fMP4 init segment (#EXT-X-MAP)
		if (playlist.map) {
			const initPath = path.join(tempDir, `${prefix}_init.mp4`);
			if (!(await fileHasContent(initPath))) {
				const initBuf = await this.downloadSegmentBuffer(playlist.map.url, options, playlist.map.byteRange, signal, retry, meta);
				await fsPromises.writeFile(initPath, initBuf);
			}
			filePaths.push(initPath);
		}

		for (const segment of playlist.segments) {
			const segPath = path.join(tempDir, `${prefix}_seg_${String(segment.index).padStart(6, "0")}.bin`);
			filePaths.push(segPath);
			if (completedSet.has(segment.index) && (await fileHasContent(segPath))) {
				continue;
			}
			completedSet.delete(segment.index);
			pending.push(segment);
		}

		if (pending.length === 0) {
			return filePaths;
		}

		await new Promise<void>((resolve, reject) => {
			let settled = false;
			const queue = new TaskQueue<HlsSegment>(async (segment) => {
				if (signal?.aborted) {
					throw new DOMException("Aborted", "AbortError");
				}
				const segPath = path.join(tempDir, `${prefix}_seg_${String(segment.index).padStart(6, "0")}.bin`);
				let data = await this.downloadSegmentBuffer(segment.url, options, segment.byteRange, signal, retry, meta);

				if (segment.key?.method === "AES-128" && segment.key.uri) {
					const key = await this.decryptor.fetchKey(segment.key.uri, options, signal);
					const iv = this.decryptor.deriveIv(segment.sequence, segment.key.iv);
					data = this.decryptor.decryptSegment(data, key, iv);
				}

				await fsPromises.writeFile(segPath, data);
				completedSet.add(segment.index);
				onSegmentDone(segment.index, data.byteLength);
			}, concurrency);

			const onAbort = () => {
				queue.kill();
				if (!settled) {
					settled = true;
					reject(new DOMException("Aborted", "AbortError"));
				}
			};
			if (signal) {
				if (signal.aborted) {
					onAbort();
					return;
				}
				signal.addEventListener("abort", onAbort, { once: true });
			}

			queue.error((error) => {
				queue.kill();
				signal?.removeEventListener("abort", onAbort);
				if (!settled) {
					settled = true;
					reject(error);
				}
			});

			queue.drain(() => {
				signal?.removeEventListener("abort", onAbort);
				if (!settled) {
					settled = true;
					resolve();
				}
			});

			for (const segment of pending) {
				queue.push(segment);
			}
		});

		return filePaths;
	}

	async downloadHls(item: HlsControllerInput): Promise<DownloadFileResult> {
		const hlsOptions = item.hls ?? {};
		const signal = item.options?.signal ?? undefined;
		const directory = item.directory || "./downloads";
		const segmentConcurrency = Math.max(1, hlsOptions.segmentConcurrency ?? DEFAULT_SEGMENT_CONCURRENCY);
		const remuxMode = hlsOptions.remux ?? "auto";
		const ffmpegPath = hlsOptions.ffmpegPath ?? "ffmpeg";
		const demuxedWithoutFfmpeg = hlsOptions.demuxedWithoutFfmpeg ?? "fail";
		const retry = this.resolveRetryOptions(item.retry);
		const conflictPolicy = item.conflictPolicy ?? "overwrite";

		await FileHelper.ensureDir(directory);

		let videoPlaylistUrl: string;
		let audioPlaylistUrl: string | undefined;

		if (item.persistedHls?.variantUrl) {
			videoPlaylistUrl = item.persistedHls.variantUrl;
			audioPlaylistUrl = item.persistedHls.audioUrl;
		} else {
			const rootFetch = item.prefetchedPlaylist
				? { text: item.prefetchedPlaylist.content, finalUrl: item.prefetchedPlaylist.finalUrl }
				: await this.fetchText(item.url, item.options, signal);
			const firstLine = rootFetch.text
				.replace(/^\uFEFF/, "")
				.split(/\r?\n/)
				.find((l) => l.trim().length > 0)
				?.trim();
			if (!firstLine?.startsWith("#EXTM3U")) {
				throw new DownloadError("HLS_INVALID_PLAYLIST", "Playlist does not start with #EXTM3U");
			}

			if (rootFetch.text.includes("#EXT-X-STREAM-INF:")) {
				const master = HlsParser.parseMasterPlaylist(rootFetch.text, rootFetch.finalUrl);
				const chosenVariant = HlsParser.selectVariant(master.variants, hlsOptions.quality ?? "highest");
				videoPlaylistUrl = chosenVariant.url;
				if (chosenVariant.audioGroupId) {
					const audioTrack = HlsParser.selectAudioTrack(master.audioTracks, chosenVariant.audioGroupId, hlsOptions.audioLanguage);
					audioPlaylistUrl = audioTrack?.url;
				}
			} else {
				videoPlaylistUrl = rootFetch.finalUrl;
			}
		}

		const videoMediaFetch = await this.fetchText(videoPlaylistUrl, item.options, signal);
		const videoPlaylist = HlsParser.parseMediaPlaylist(videoMediaFetch.text, videoMediaFetch.finalUrl);

		let audioPlaylist: HlsMediaPlaylist | undefined;
		if (audioPlaylistUrl) {
			const audioMediaFetch = await this.fetchText(audioPlaylistUrl, item.options, signal);
			audioPlaylist = HlsParser.parseMediaPlaylist(audioMediaFetch.text, audioMediaFetch.finalUrl);
		}

		const isDemuxed = Boolean(audioPlaylist);
		const tempDir = item.persistedHls?.tempDir ?? path.join(directory, `.hls-${item.id ?? randomUUID()}`);
		await FileHelper.ensureDir(tempDir);

		const completedVideoSet = new Set<number>(item.persistedHls?.completedSegments ?? []);
		const completedAudioSet = new Set<number>(item.persistedHls?.completedAudioSegments ?? []);

		const totalVideoSegments = videoPlaylist.segments.length;
		const totalAudioSegments = audioPlaylist?.segments.length ?? 0;
		const totalSegments = totalVideoSegments + totalAudioSegments;

		const keyUri = videoPlaylist.segments.find((s) => s.key?.uri)?.key?.uri;

		const emitMeta = () => {
			this.emitHlsMetadata({
				variantUrl: videoPlaylistUrl,
				audioUrl: audioPlaylistUrl,
				tempDir,
				completedSegments: Array.from(completedVideoSet).sort((a, b) => a - b),
				completedAudioSegments: isDemuxed ? Array.from(completedAudioSet).sort((a, b) => a - b) : undefined,
				totalSegments: totalVideoSegments,
				totalAudioSegments: isDemuxed ? totalAudioSegments : undefined,
				keyUri,
				hasMap: Boolean(videoPlaylist.map),
			});
		};

		// Emit initial metadata (never contains raw key bytes)
		emitMeta();

		const startTime = Date.now();
		let totalDownloadedBytes = 0;

		const baseNameFromUrl = FileHelper.sanitizeFileName(item.fileName) ?? FileHelper.sanitizeFileName(FileHelper.getFileName(item.url)) ?? "video.m3u8";
		const stem = baseNameFromUrl.replace(/\.m3u8$/i, "") || "video";
		const hasExistingExt = /\.(mp4|ts|mkv|mov)$/i.test(baseNameFromUrl);

		const reportProgress = () => {
			const doneCount = completedVideoSet.size + completedAudioSet.size;
			const elapsedSeconds = Math.max((Date.now() - startTime) / 1000, 0.001);
			const percentage = totalSegments > 0 ? Math.min((doneCount / totalSegments) * 100, 100) : 100;
			this.emitProgress({
				fileId: item.id,
				groupId: item.groupId,
				fullDirectory: directory,
				fileName: hasExistingExt ? baseNameFromUrl : `${stem}.mp4`,
				percentage,
				downloadedBytes: totalDownloadedBytes,
				totalBytes: 0,
				speed: SpeedFormatter.formatUnit(totalDownloadedBytes / elapsedSeconds),
			});
		};

		const eventMeta = { fileId: item.id, groupId: item.groupId };
		const videoSegPaths = await this.downloadTrackSegments(
			videoPlaylist,
			tempDir,
			"video",
			completedVideoSet,
			segmentConcurrency,
			item.options,
			signal,
			retry,
			eventMeta,
			(_idx, bytes) => {
				totalDownloadedBytes += bytes;
				emitMeta();
				reportProgress();
			}
		);

		const audioSegPaths = audioPlaylist
			? await this.downloadTrackSegments(audioPlaylist, tempDir, "audio", completedAudioSet, segmentConcurrency, item.options, signal, retry, eventMeta, (_idx, bytes) => {
					totalDownloadedBytes += bytes;
					emitMeta();
					reportProgress();
				})
			: [];

		// Decide assembly strategy
		const videoConcatPath = path.join(tempDir, videoPlaylist.map ? "video_joined.mp4" : "video_joined.ts");
		await concatenateFiles(videoSegPaths, videoConcatPath);

		let audioConcatPath: string | undefined;
		if (audioPlaylist && audioSegPaths.length > 0) {
			audioConcatPath = path.join(tempDir, audioPlaylist.map ? "audio_joined.mp4" : "audio_joined.ts");
			await concatenateFiles(audioSegPaths, audioConcatPath);
		}

		const shouldCheckFfmpeg = remuxMode !== "never" && (remuxMode === "always" || isDemuxed);
		const ffmpegAvailable = shouldCheckFfmpeg ? await FfmpegRemuxer.isFfmpegAvailable(ffmpegPath) : false;

		if (remuxMode === "always" && !ffmpegAvailable) {
			throw new DownloadError("FFMPEG_NOT_FOUND", `ffmpeg binary not found: ${ffmpegPath}`);
		}

		let finalFileName: string;
		let finalFullPath: string;
		let finalBytes = 0;

		if (isDemuxed && audioConcatPath && !ffmpegAvailable) {
			if (demuxedWithoutFfmpeg === "fail") {
				throw new DownloadError("FFMPEG_REQUIRED_FOR_DEMUXED", "Demuxed HLS stream (separate video and audio) requires ffmpeg");
			}
			const videoExt = videoPlaylist.map ? ".mp4" : ".ts";
			const audioExt = audioPlaylist?.map ? ".mp4" : ".aac";
			const videoTarget = await FileHelper.resolveConflictPath(directory, `${stem}.video${videoExt}`, conflictPolicy);
			const audioTarget = await FileHelper.resolveConflictPath(directory, `${stem}.audio${audioExt}`, conflictPolicy);
			await pipeline(createReadStream(videoConcatPath), createWriteStream(videoTarget.fullPath));
			await pipeline(createReadStream(audioConcatPath), createWriteStream(audioTarget.fullPath));
			const vStat = await fsPromises.stat(videoTarget.fullPath);
			const aStat = await fsPromises.stat(audioTarget.fullPath);
			finalFileName = videoTarget.fileName;
			finalFullPath = videoTarget.fullPath;
			finalBytes = vStat.size + aStat.size;
			this.emitWarning({
				code: "FFMPEG_UNAVAILABLE_SEPARATE_OUTPUT",
				message: `Saved separate video (${videoTarget.fileName}) and audio (${audioTarget.fileName}) files`,
				fileId: item.id,
				groupId: item.groupId,
			});
		} else if (ffmpegAvailable && (remuxMode === "always" || isDemuxed)) {
			const targetName = hasExistingExt ? baseNameFromUrl : `${stem}.mp4`;
			const target = await FileHelper.resolveConflictPath(directory, targetName, conflictPolicy);
			const inputs = audioConcatPath ? [videoConcatPath, audioConcatPath] : [videoConcatPath];
			await FfmpegRemuxer.remux(inputs, target.fullPath, ffmpegPath, signal);
			const stat = await fsPromises.stat(target.fullPath);
			finalFileName = target.fileName;
			finalFullPath = target.fullPath;
			finalBytes = stat.size;
		} else {
			const ext = videoPlaylist.map ? ".mp4" : ".ts";
			const targetName = hasExistingExt ? baseNameFromUrl : `${stem}${ext}`;
			const target = await FileHelper.resolveConflictPath(directory, targetName, conflictPolicy);
			await fsPromises.rename(videoConcatPath, target.fullPath);
			const stat = await fsPromises.stat(target.fullPath);
			finalFileName = target.fileName;
			finalFullPath = target.fullPath;
			finalBytes = stat.size;
		}

		if (item.checksum) {
			try {
				await verifyFileChecksum(finalFullPath, item.checksum);
			} catch (checksumError) {
				await fsPromises.unlink(finalFullPath).catch(() => {});
				await fsPromises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
				throw checksumError;
			}
		}

		// Clean up temp directory only after final output succeeds (RNF-02)
		await fsPromises.rm(tempDir, { recursive: true, force: true }).catch(() => {});

		return {
			fileName: finalFileName,
			fullPath: finalFullPath,
			downloadedBytes: finalBytes,
			totalBytes: finalBytes,
			skipped: false,
		};
	}

	onProgress(callback: (progress: DownloadProgress) => void): void {
		this.events.on("progress", callback);
	}

	onWarning(callback: (event: WarningEvent) => void): void {
		this.events.on("warning", callback);
	}

	onRetry(callback: (event: RetryEvent) => void): void {
		this.events.on("retry", callback);
	}

	onHlsMetadata(callback: (meta: HlsPersistedMetadata) => void): void {
		this.events.on("hlsMetadata", callback);
	}
}
