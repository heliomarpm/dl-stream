import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { createReadStream, createWriteStream, promises as fsPromises } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";

import type { DownloadFileResult } from "../core/Controller";
import { DownloadError } from "../core/errors";
import type { DownloadFileInput, DownloadProgress, DownloadRequestOptions, RetryEvent, RetryOptions, WarningEvent } from "../core/interfaces";
import type { ConflictPolicy } from "../core/types";
import { FileHelper, SpeedFormatter, verifyFileChecksum } from "../core/utils";
import { abortableDelay, cancelBodySafely, createHttpError, resolveRetryOptions, toHeaderRecord } from "../core/utils/HttpUtils";
import { TaskQueue } from "../core/utils/TaskQueue";
import { FfmpegRemuxer } from "./FfmpegRemuxer";
import { HlsDecryptor } from "./HlsDecryptor";
import { HlsParser } from "./HlsParser";
import type { HlsByteRange, HlsMediaPlaylist, HlsOptions, HlsPersistedMetadata, HlsSegment } from "./types";

const DEFAULT_SEGMENT_CONCURRENCY = 4;

export type HlsControllerInput = DownloadFileInput & {
	groupId?: string;
	persistedHls?: HlsPersistedMetadata;
	prefetchedPlaylist?: {
		content: string;
		finalUrl: string;
	};
};

interface ResolvedPlaylists {
	videoPlaylistUrl: string;
	audioPlaylistUrl?: string;
	videoPlaylist: HlsMediaPlaylist;
	audioPlaylist?: HlsMediaPlaylist;
}

interface AssembleParams {
	item: HlsControllerInput;
	directory: string;
	tempDir: string;
	baseNameFromUrl: string;
	stem: string;
	hasExistingExt: boolean;
	conflictPolicy: ConflictPolicy;
	remuxMode: NonNullable<HlsOptions["remux"]>;
	ffmpegPath: string;
	demuxedWithoutFfmpeg: NonNullable<HlsOptions["demuxedWithoutFfmpeg"]>;
	videoPlaylist: HlsMediaPlaylist;
	audioPlaylist?: HlsMediaPlaylist;
	videoSegPaths: string[];
	audioSegPaths: string[];
	signal?: AbortSignal;
}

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
	const headers = toHeaderRecord(options?.headers);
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
			throw createHttpError(response);
		}
		return { text: await response.text(), finalUrl: response.url || url };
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
					const httpError = createHttpError(response, "Segment download failed");
					await cancelBodySafely(response.body);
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

	private async resolveTrackPlaylists(item: HlsControllerInput, hlsOptions: HlsOptions, signal?: AbortSignal): Promise<ResolvedPlaylists> {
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

		return { videoPlaylistUrl, audioPlaylistUrl, videoPlaylist, audioPlaylist };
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

	private async assembleOutput(params: AssembleParams): Promise<{ finalFileName: string; finalFullPath: string; finalBytes: number }> {
		const isDemuxed = Boolean(params.audioPlaylist);
		const videoConcatPath = path.join(params.tempDir, params.videoPlaylist.map ? "video_joined.mp4" : "video_joined.ts");
		await concatenateFiles(params.videoSegPaths, videoConcatPath);

		let audioConcatPath: string | undefined;
		if (params.audioPlaylist && params.audioSegPaths.length > 0) {
			audioConcatPath = path.join(params.tempDir, params.audioPlaylist.map ? "audio_joined.mp4" : "audio_joined.ts");
			await concatenateFiles(params.audioSegPaths, audioConcatPath);
		}

		const shouldCheckFfmpeg = params.remuxMode !== "never" && (params.remuxMode === "always" || isDemuxed);
		const ffmpegAvailable = shouldCheckFfmpeg ? await FfmpegRemuxer.isFfmpegAvailable(params.ffmpegPath) : false;

		if (params.remuxMode === "always" && !ffmpegAvailable) {
			throw new DownloadError("FFMPEG_NOT_FOUND", `ffmpeg binary not found: ${params.ffmpegPath}`);
		}

		if (isDemuxed && audioConcatPath && !ffmpegAvailable) {
			if (params.demuxedWithoutFfmpeg === "fail") {
				throw new DownloadError("FFMPEG_REQUIRED_FOR_DEMUXED", "Demuxed HLS stream (separate video and audio) requires ffmpeg");
			}
			const videoExt = params.videoPlaylist.map ? ".mp4" : ".ts";
			const audioExt = params.audioPlaylist?.map ? ".mp4" : ".aac";
			const videoTarget = await FileHelper.resolveConflictPath(params.directory, `${params.stem}.video${videoExt}`, params.conflictPolicy);
			const audioTarget = await FileHelper.resolveConflictPath(params.directory, `${params.stem}.audio${audioExt}`, params.conflictPolicy);
			await pipeline(createReadStream(videoConcatPath), createWriteStream(videoTarget.fullPath));
			await pipeline(createReadStream(audioConcatPath), createWriteStream(audioTarget.fullPath));
			const vStat = await fsPromises.stat(videoTarget.fullPath);
			const aStat = await fsPromises.stat(audioTarget.fullPath);
			this.emitWarning({
				code: "FFMPEG_UNAVAILABLE_SEPARATE_OUTPUT",
				message: `Saved separate video (${videoTarget.fileName}) and audio (${audioTarget.fileName}) files`,
				fileId: params.item.id,
				groupId: params.item.groupId,
			});
			return { finalFileName: videoTarget.fileName, finalFullPath: videoTarget.fullPath, finalBytes: vStat.size + aStat.size };
		}

		if (ffmpegAvailable && (params.remuxMode === "always" || isDemuxed)) {
			const targetName = params.hasExistingExt ? params.baseNameFromUrl : `${params.stem}.mp4`;
			const target = await FileHelper.resolveConflictPath(params.directory, targetName, params.conflictPolicy);
			const inputs = audioConcatPath ? [videoConcatPath, audioConcatPath] : [videoConcatPath];
			await FfmpegRemuxer.remux(inputs, target.fullPath, params.ffmpegPath, params.signal);
			const stat = await fsPromises.stat(target.fullPath);
			return { finalFileName: target.fileName, finalFullPath: target.fullPath, finalBytes: stat.size };
		}

		const ext = params.videoPlaylist.map ? ".mp4" : ".ts";
		const targetName = params.hasExistingExt ? params.baseNameFromUrl : `${params.stem}${ext}`;
		const target = await FileHelper.resolveConflictPath(params.directory, targetName, params.conflictPolicy);
		await fsPromises.rename(videoConcatPath, target.fullPath);
		const stat = await fsPromises.stat(target.fullPath);
		return { finalFileName: target.fileName, finalFullPath: target.fullPath, finalBytes: stat.size };
	}

	async downloadHls(item: HlsControllerInput): Promise<DownloadFileResult> {
		const hlsOptions = item.hls ?? {};
		const signal = item.options?.signal ?? undefined;
		const directory = item.directory || "./downloads";
		const segmentConcurrency = Math.max(1, hlsOptions.segmentConcurrency ?? DEFAULT_SEGMENT_CONCURRENCY);
		const remuxMode = hlsOptions.remux ?? "auto";
		const ffmpegPath = hlsOptions.ffmpegPath ?? "ffmpeg";
		const demuxedWithoutFfmpeg = hlsOptions.demuxedWithoutFfmpeg ?? "fail";
		const retry = resolveRetryOptions(item.retry);
		const conflictPolicy = item.conflictPolicy ?? "overwrite";

		await FileHelper.ensureDir(directory);

		const { videoPlaylistUrl, audioPlaylistUrl, videoPlaylist, audioPlaylist } = await this.resolveTrackPlaylists(item, hlsOptions, signal);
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
		const onSegmentDone = (_idx: number, bytes: number) => {
			totalDownloadedBytes += bytes;
			emitMeta();
			reportProgress();
		};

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
			onSegmentDone
		);
		const audioSegPaths = audioPlaylist
			? await this.downloadTrackSegments(audioPlaylist, tempDir, "audio", completedAudioSet, segmentConcurrency, item.options, signal, retry, eventMeta, onSegmentDone)
			: [];

		const { finalFileName, finalFullPath, finalBytes } = await this.assembleOutput({
			item,
			directory,
			tempDir,
			baseNameFromUrl,
			stem,
			hasExistingExt,
			conflictPolicy,
			remuxMode,
			ffmpegPath,
			demuxedWithoutFfmpeg,
			videoPlaylist,
			audioPlaylist,
			videoSegPaths,
			audioSegPaths,
			signal,
		});

		if (item.checksum) {
			try {
				await verifyFileChecksum(finalFullPath, item.checksum);
			} catch (checksumError) {
				await fsPromises.unlink(finalFullPath).catch(() => {});
				await fsPromises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
				throw checksumError;
			}
		}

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
