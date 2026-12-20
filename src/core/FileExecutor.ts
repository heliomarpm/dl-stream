import { promises as fsPromises } from "node:fs";

import { HlsController, type HlsPersistedMetadata, isHlsUrl } from "../hls";
import { Controller } from "./Controller";
import type { ActiveAbort, InternalFileEntry, InternalGroupEntry } from "./DownloadTypes";
import type { DownloadProgress, ErrorEvent, RetryEvent, WarningEvent } from "./interfaces";
import type { ResumeUnsupportedPolicy } from "./persistence";
import { DownloadStatus } from "./types";
import type { ConsoleLog, TokenBucket } from "./utils";

export interface FileExecutorDeps {
	files: Map<string, InternalFileEntry>;
	groups: Map<string, InternalGroupEntry>;
	activeAborts: Map<string, ActiveAbort>;
	displayLog: boolean;
	consoleLog: ConsoleLog;
	rootThrottleBucket?: TokenBucket;
	onResumeUnsupported?: ResumeUnsupportedPolicy;
	setFileStatus: (file: InternalFileEntry, status: DownloadStatus) => void;
	schedulePersist: () => void;
	persistImmediately: () => void;
	emitProgress: (progress: DownloadProgress) => void;
	emitRetry: (event: RetryEvent) => void;
	emitWarning: (event: WarningEvent) => void;
	emitError: (event: ErrorEvent) => void;
	checkGroupCompletion: (group: InternalGroupEntry) => void;
	checkGlobalCompletion: () => void;
}

export class FileExecutor {
	private readonly deps: FileExecutorDeps;

	constructor(deps: FileExecutorDeps) {
		this.deps = deps;
	}

	async removeHlsTempDirSafely(metadata?: Record<string, unknown>): Promise<void> {
		const hlsMeta = metadata?.hls as Partial<HlsPersistedMetadata> | undefined;
		if (!hlsMeta?.tempDir) {
			return;
		}
		try {
			await fsPromises.rm(hlsMeta.tempDir, { recursive: true, force: true });
		} catch {
			// Best-effort cleanup
		}
	}

	async removePartFileSafely(partPath?: string): Promise<void> {
		if (!partPath) {
			return;
		}
		try {
			await fsPromises.unlink(partPath);
		} catch (error: unknown) {
			const code = error && typeof error === "object" && "code" in error ? (error as NodeJS.ErrnoException).code : undefined;
			if (code !== "ENOENT") {
				this.deps.emitWarning({
					code: "PART_CLEANUP_FAILED",
					message: `Failed to remove partial file ${partPath}: ${error instanceof Error ? error.message : String(error)}`,
				});
			}
		}
	}

	private async runHls(file: InternalFileEntry, signal: AbortSignal, prefetchedPlaylist?: { content: string; finalUrl: string }) {
		const hlsController = new HlsController();
		hlsController.onProgress((progress: DownloadProgress) => {
			file.fileName = progress.fileName;
			file.downloadedBytes = progress.downloadedBytes;
			file.totalBytes = progress.totalBytes;
			this.deps.schedulePersist();
			this.deps.emitProgress({ ...progress, fileId: file.id, groupId: file.groupId });
		});
		hlsController.onRetry((event: RetryEvent) => {
			this.deps.emitRetry({ ...event, fileId: file.id, groupId: file.groupId });
		});
		hlsController.onWarning((event: WarningEvent) => {
			this.deps.emitWarning({ ...event, fileId: file.id, groupId: file.groupId });
		});
		hlsController.onHlsMetadata((hlsMeta: HlsPersistedMetadata) => {
			file.metadata = { ...file.metadata, hls: hlsMeta };
			this.deps.persistImmediately();
		});

		return hlsController.downloadHls({
			id: file.id,
			groupId: file.groupId,
			url: file.url,
			directory: file.directory,
			fileName: file.fileName,
			options: { ...file.options, signal },
			conflictPolicy: file.conflictPolicy,
			retry: file.retry,
			hls: file.hls,
			checksum: file.checksum,
			persistedHls: file.metadata?.hls as HlsPersistedMetadata | undefined,
			prefetchedPlaylist,
		});
	}

	private async runHttp(file: InternalFileEntry, signal: AbortSignal) {
		const controller = new Controller(this.deps.displayLog);
		controller.onProgress((progress: DownloadProgress) => {
			file.fileName = progress.fileName;
			file.downloadedBytes = progress.downloadedBytes;
			file.totalBytes = progress.totalBytes;
			this.deps.schedulePersist();
			this.deps.emitProgress({ ...progress, fileId: file.id, groupId: file.groupId });
		});
		controller.onMetadata((meta) => {
			file.fileName = meta.fileName;
			file.partPath = meta.partPath;
			file.totalBytes = meta.totalBytes;
			file.etag = meta.etag;
			file.lastModified = meta.lastModified;
			this.deps.persistImmediately();
		});
		controller.onRetry((event: RetryEvent) => {
			this.deps.emitRetry({ ...event, fileId: file.id, groupId: file.groupId });
		});
		controller.onWarning((event: WarningEvent) => {
			this.deps.emitWarning({ ...event, fileId: file.id, groupId: file.groupId });
		});

		const httpResult = await controller.downloadFile({
			id: file.id,
			groupId: file.groupId,
			url: file.url,
			directory: file.directory,
			fileName: file.fileName,
			partPath: file.partPath,
			resumeOffset: file.downloadedBytes,
			etag: file.etag,
			lastModified: file.lastModified,
			onResumeUnsupported: this.deps.onResumeUnsupported,
			options: { ...file.options, signal },
			conflictPolicy: file.conflictPolicy,
			retry: file.retry,
			checksum: file.checksum,
			maxBytesPerSecond: file.maxBytesPerSecond,
			throttleBuckets: this.deps.rootThrottleBucket ? [this.deps.rootThrottleBucket] : undefined,
		});

		return httpResult.hlsDetected ? this.runHls(file, signal, httpResult.hlsDetected) : httpResult;
	}

	private handleAbortStatus(file: InternalFileEntry, abortRecord: ActiveAbort): boolean {
		if (abortRecord.reason === "paused") {
			if (this.deps.files.get(file.id)?.status === DownloadStatus.DOWNLOADING) {
				this.deps.setFileStatus(file, DownloadStatus.PAUSED);
			}
			return true;
		}
		if (abortRecord.reason === "canceled") {
			this.deps.setFileStatus(file, DownloadStatus.CANCELED);
			return true;
		}
		return false;
	}

	async executeFile(fileId: string): Promise<void> {
		const file = this.deps.files.get(fileId);
		if (!file || file.status !== DownloadStatus.QUEUED) {
			return;
		}

		this.deps.setFileStatus(file, DownloadStatus.DOWNLOADING);

		const abortController = new AbortController();
		const abortRecord: ActiveAbort = { controller: abortController };
		this.deps.activeAborts.set(fileId, abortRecord);

		const userSignal = file.options?.signal;
		const signal = userSignal ? AbortSignal.any([userSignal, abortController.signal]) : abortController.signal;

		try {
			const shouldUseHls = Boolean(file.hls) || isHlsUrl(file.url);
			const result = shouldUseHls ? await this.runHls(file, signal) : await this.runHttp(file, signal);

			if (this.handleAbortStatus(file, abortRecord)) {
				return;
			}

			file.fileName = result.fileName;
			file.partPath = undefined;
			file.downloadedBytes = result.downloadedBytes;
			file.totalBytes = result.totalBytes;
			file.etag = result.etag;
			file.lastModified = result.lastModified;
			this.deps.setFileStatus(file, DownloadStatus.COMPLETED);
		} catch (error: unknown) {
			if (this.handleAbortStatus(file, abortRecord)) {
				return;
			}

			const normalizedError = error instanceof Error ? error : new Error(String(error));
			this.deps.consoleLog.show(`Error downloading ${file.fileName ?? file.url}:`, true, normalizedError.message);
			this.deps.setFileStatus(file, DownloadStatus.FAILED);
			this.deps.emitError({ error: normalizedError, fileId: file.id, groupId: file.groupId });
		} finally {
			this.deps.activeAborts.delete(fileId);
			if (file.groupId) {
				const group = this.deps.groups.get(file.groupId);
				if (group) {
					this.deps.checkGroupCompletion(group);
				}
			} else {
				this.deps.checkGlobalCompletion();
			}
		}
	}
}
