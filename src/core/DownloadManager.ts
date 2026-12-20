import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { promises as fsPromises } from "node:fs";

import { HlsController, type HlsOptions, type HlsPersistedMetadata, isHlsUrl } from "../hls";
import { Controller } from "./Controller";
import { DownloadError } from "./errors";
import type {
	AggregateProgress,
	ChecksumOptions,
	DownloadFileInput,
	DownloadGroupInput,
	DownloadManagerOptions,
	DownloadProgress,
	ErrorEvent,
	FileSnapshot,
	QueueSnapshot,
	QueueSummary,
	RetryEvent,
	RetryOptions,
	StatusChangeEvent,
	WarningEvent,
} from "./interfaces";
import { type PersistedQueueState, type PersistenceOptions, type RestoreResult, sanitizePersistedOptions } from "./persistence";
import { type ConflictPolicy, DownloadStatus } from "./types";
import { ConsoleLog, TokenBucket } from "./utils";
import { TaskQueue } from "./utils/TaskQueue";

type RootTask = { kind: "file"; id: string } | { kind: "group"; id: string };

interface InternalFileEntry {
	id: string;
	groupId?: string;
	url: string;
	directory: string;
	fileName?: string;
	partPath?: string;
	options?: DownloadFileInput["options"];
	conflictPolicy: ConflictPolicy;
	retry?: RetryOptions;
	hls?: HlsOptions;
	checksum?: ChecksumOptions;
	maxBytesPerSecond?: number;
	status: DownloadStatus;
	downloadedBytes: number;
	totalBytes: number;
	etag?: string;
	lastModified?: string;
	metadata?: Record<string, unknown>;
}

interface InternalGroupEntry {
	id: string;
	name?: string;
	concurrency: number;
	directory?: string;
	status: DownloadStatus;
	fileIds: string[];
	queue: TaskQueue<string>;
	paused: boolean;
	active: boolean;
	activeResolve?: () => void;
}

interface ActiveAbort {
	controller: AbortController;
	reason?: "paused" | "canceled";
}

function isTerminalStatus(status: DownloadStatus): boolean {
	return status === DownloadStatus.COMPLETED || status === DownloadStatus.PARTIAL || status === DownloadStatus.FAILED || status === DownloadStatus.CANCELED;
}

function resolveAggregateStatus(files: InternalFileEntry[]): DownloadStatus {
	const hasPaused = files.some((f) => f.status === DownloadStatus.PAUSED);
	if (hasPaused) {
		return DownloadStatus.PAUSED;
	}
	const hasCompleted = files.some((f) => f.status === DownloadStatus.COMPLETED);
	const hasFailed = files.some((f) => f.status === DownloadStatus.FAILED);
	const hasCanceled = files.some((f) => f.status === DownloadStatus.CANCELED);

	if (hasCompleted && (hasFailed || hasCanceled)) {
		return DownloadStatus.PARTIAL;
	}
	if (hasFailed) {
		return DownloadStatus.FAILED;
	}
	if (hasCanceled) {
		return DownloadStatus.CANCELED;
	}
	return DownloadStatus.COMPLETED;
}

function validateConcurrency(concurrency: number): number {
	if (!Number.isInteger(concurrency) || concurrency < 1) {
		throw new DownloadError("INVALID_CONCURRENCY", `Invalid concurrency: ${concurrency}`);
	}
	return concurrency;
}

function computeAggregateProgress(files: FileSnapshot[]): AggregateProgress {
	let downloadedBytes = 0;
	let totalBytes = 0;
	let completedCount = 0;

	for (const file of files) {
		downloadedBytes += file.downloadedBytes;
		totalBytes += file.totalBytes;
		if (file.status === DownloadStatus.COMPLETED) {
			completedCount++;
		}
	}

	let percentage = 0;
	if (totalBytes > 0) {
		percentage = Math.min((downloadedBytes / totalBytes) * 100, 100);
	} else if (files.length > 0) {
		percentage = (completedCount / files.length) * 100;
	}

	return { downloadedBytes, totalBytes, percentage };
}

class DownloadManager {
	private events: EventEmitter;
	private rootQueue: TaskQueue<RootTask>;
	private files = new Map<string, InternalFileEntry>();
	private groups = new Map<string, InternalGroupEntry>();
	private activeAborts = new Map<string, ActiveAbort>();
	private status: DownloadStatus = DownloadStatus.QUEUED;
	private rootPaused = true;
	private rootCanceled = false;
	private readonly defaultRetry?: RetryOptions;
	private readonly defaultConflictPolicy: ConflictPolicy;
	private readonly persistence?: PersistenceOptions;
	private readonly rootThrottleBucket?: TokenBucket;
	private readonly displayLog: boolean;
	private readonly consoleLog: ConsoleLog;
	private flushTimer?: ReturnType<typeof setTimeout>;
	private dirty = false;
	private suppressPersist = false;
	private saveInFlight: Promise<void> = Promise.resolve();

	constructor(options: DownloadManagerOptions = {}) {
		const concurrency = validateConcurrency(options.concurrency ?? 1);
		this.displayLog = options.displayLog ?? false;
		this.defaultRetry = options.retry;
		this.defaultConflictPolicy = options.conflictPolicy ?? "overwrite";
		this.persistence = options.persistence;
		if (options.maxBytesPerSecond !== undefined && options.maxBytesPerSecond > 0) {
			this.rootThrottleBucket = new TokenBucket(options.maxBytesPerSecond);
		}
		this.consoleLog = new ConsoleLog(this.displayLog);
		this.events = new EventEmitter();

		this.rootQueue = new TaskQueue<RootTask>(this.handleRootTask.bind(this), concurrency);
		this.rootQueue.pause();
		this.rootQueue.drain(this.handleRootDrain.bind(this));
		this.rootQueue.error(this.handleRootQueueError.bind(this));
	}

	private isAutoSaveEnabled(): boolean {
		return Boolean(this.persistence && this.persistence.autoSave !== false && !this.suppressPersist);
	}

	private buildPersistedState(): PersistedQueueState {
		const persistHeaders = this.persistence?.persistHeaders ?? false;
		return {
			version: 1,
			updatedAt: new Date().toISOString(),
			rootConcurrency: this.rootQueue.getConcurrency(),
			groups: Array.from(this.groups.values()).map((group) => ({
				id: group.id,
				name: group.name,
				concurrency: group.concurrency,
				directory: group.directory,
				status: group.status,
			})),
			files: Array.from(this.files.values()).map((file) => ({
				id: file.id,
				groupId: file.groupId,
				url: file.url,
				directory: file.directory,
				fileName: file.fileName,
				partPath: file.partPath,
				status: file.status,
				downloadedBytes: file.downloadedBytes,
				totalBytes: file.totalBytes,
				etag: file.etag,
				lastModified: file.lastModified,
				conflictPolicy: file.conflictPolicy,
				options: sanitizePersistedOptions(file.options, persistHeaders),
				metadata: file.metadata,
			})),
		};
	}

	private schedulePersist(): void {
		if (!this.isAutoSaveEnabled()) {
			return;
		}
		this.dirty = true;
		if (this.flushTimer) {
			return;
		}
		const intervalMs = this.persistence?.flushIntervalMs ?? 1000;
		this.flushTimer = setTimeout(() => {
			this.flushTimer = undefined;
			void this.flush();
		}, intervalMs);
	}

	private persistImmediately(): void {
		if (!this.isAutoSaveEnabled()) {
			return;
		}
		this.dirty = true;
		if (this.flushTimer) {
			clearTimeout(this.flushTimer);
			this.flushTimer = undefined;
		}
		void this.flush();
	}

	private async removeHlsTempDirSafely(metadata?: Record<string, unknown>): Promise<void> {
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

	private async removePartFileSafely(partPath?: string): Promise<void> {
		if (!partPath) {
			return;
		}
		try {
			await fsPromises.unlink(partPath);
		} catch (error: unknown) {
			const code = error && typeof error === "object" && "code" in error ? (error as NodeJS.ErrnoException).code : undefined;
			if (code !== "ENOENT") {
				this.events.emit("warning", {
					code: "PART_CLEANUP_FAILED",
					message: `Failed to remove partial file ${partPath}: ${error instanceof Error ? error.message : String(error)}`,
				});
			}
		}
	}

	private setRootStatus(nextStatus: DownloadStatus): void {
		if (this.status === nextStatus) {
			return;
		}
		const previousStatus = this.status;
		this.status = nextStatus;
		this.emitStatusChange({ scope: "root", status: nextStatus, previousStatus });
		this.persistImmediately();
	}

	private setGroupStatus(group: InternalGroupEntry, nextStatus: DownloadStatus): void {
		if (group.status === nextStatus) {
			return;
		}
		const previousStatus = group.status;
		group.status = nextStatus;
		this.emitStatusChange({ scope: "group", groupId: group.id, status: nextStatus, previousStatus });
		this.persistImmediately();
	}

	private setFileStatus(file: InternalFileEntry, nextStatus: DownloadStatus): void {
		if (file.status === nextStatus) {
			return;
		}
		const previousStatus = file.status;
		file.status = nextStatus;
		this.emitStatusChange({ scope: "file", fileId: file.id, groupId: file.groupId, status: nextStatus, previousStatus });
		this.persistImmediately();
	}

	private emitStatusChange(event: StatusChangeEvent): void {
		this.events.emit("statusChange", event);
	}

	private emitError(event: ErrorEvent): void {
		if (this.events.listenerCount("error") > 0) {
			this.events.emit("error", event);
		}
	}

	private ensureUniqueId(id: string): void {
		if (this.files.has(id) || this.groups.has(id)) {
			throw new DownloadError("DUPLICATE_ID", `Duplicate ID: ${id}`);
		}
	}

	private createFileEntry(input: DownloadFileInput, groupId?: string, groupDirectory?: string): InternalFileEntry {
		const id = input.id ?? randomUUID();
		this.ensureUniqueId(id);

		const entry: InternalFileEntry = {
			id,
			groupId,
			url: input.url,
			directory: input.directory ?? groupDirectory ?? "./downloads",
			fileName: input.fileName,
			options: input.options,
			conflictPolicy: input.conflictPolicy ?? this.defaultConflictPolicy,
			retry: input.retry ?? this.defaultRetry,
			hls: input.hls,
			checksum: input.checksum,
			maxBytesPerSecond: input.maxBytesPerSecond,
			status: DownloadStatus.QUEUED,
			downloadedBytes: 0,
			totalBytes: 0,
		};

		this.files.set(id, entry);
		return entry;
	}

	private isRootTaskQueued(kind: RootTask["kind"], id: string): boolean {
		// TaskQueue exposes removeWhere; avoid peeking internals by tracking via check
		// We remove & re-insert only when needed, or keep a lightweight check via Set.
		return this.queuedRootKeys.has(`${kind}:${id}`);
	}

	private queuedRootKeys = new Set<string>();
	private queuedGroupFileIds = new Set<string>();

	private pushRootTask(task: RootTask, front = false): void {
		const key = `${task.kind}:${task.id}`;
		if (this.queuedRootKeys.has(key)) {
			return;
		}
		this.queuedRootKeys.add(key);
		if (front) {
			this.rootQueue.unshift(task);
		} else {
			this.rootQueue.push(task);
		}
	}

	private removeRootTask(kind: RootTask["kind"], id: string): boolean {
		const key = `${kind}:${id}`;
		const removed = this.rootQueue.removeWhere((task) => task.kind === kind && task.id === id);
		this.queuedRootKeys.delete(key);
		return removed.length > 0;
	}

	private pushGroupFile(group: InternalGroupEntry, fileId: string, front = false): void {
		if (this.queuedGroupFileIds.has(fileId)) {
			return;
		}
		this.queuedGroupFileIds.add(fileId);
		if (front) {
			group.queue.unshift(fileId);
		} else {
			group.queue.push(fileId);
		}
	}

	private removeGroupFile(group: InternalGroupEntry, fileId: string): boolean {
		const removed = group.queue.removeWhere((id) => id === fileId);
		this.queuedGroupFileIds.delete(fileId);
		return removed.length > 0;
	}

	private async handleRootTask(task: RootTask): Promise<void> {
		this.queuedRootKeys.delete(`${task.kind}:${task.id}`);
		if (task.kind === "file") {
			await this.executeFile(task.id);
		} else {
			await this.executeGroup(task.id);
		}
	}

	private async executeGroup(groupId: string): Promise<void> {
		const group = this.groups.get(groupId);
		if (!group || group.paused || isTerminalStatus(group.status)) {
			return;
		}

		group.active = true;
		this.setGroupStatus(group, DownloadStatus.DOWNLOADING);

		const groupFiles = group.fileIds.map((id) => this.files.get(id)).filter((f): f is InternalFileEntry => Boolean(f));
		const hasPendingOrActive = groupFiles.some((f) => f.status === DownloadStatus.QUEUED || f.status === DownloadStatus.DOWNLOADING);

		if (!hasPendingOrActive) {
			group.active = false;
			this.finalizeGroupStatus(group);
			return;
		}

		await new Promise<void>((resolve) => {
			group.activeResolve = () => {
				group.active = false;
				group.activeResolve = undefined;
				resolve();
			};
			group.queue.resume();
			this.checkGroupCompletion(group);
		});
	}

	private async executeFile(fileId: string): Promise<void> {
		const file = this.files.get(fileId);
		if (!file || file.status !== DownloadStatus.QUEUED) {
			return;
		}

		this.setFileStatus(file, DownloadStatus.DOWNLOADING);

		const abortController = new AbortController();
		const abortRecord: ActiveAbort = { controller: abortController };
		this.activeAborts.set(fileId, abortRecord);

		const userSignal = file.options?.signal;
		const signal = userSignal ? AbortSignal.any([userSignal, abortController.signal]) : abortController.signal;

		try {
			const shouldUseHls = Boolean(file.hls) || isHlsUrl(file.url);
			let result: {
				fileName: string;
				fullPath: string;
				downloadedBytes: number;
				totalBytes: number;
				etag?: string;
				lastModified?: string;
			};

			const runHls = async (prefetchedPlaylist?: { content: string; finalUrl: string }) => {
				const hlsController = new HlsController();
				hlsController.onProgress((progress: DownloadProgress) => {
					file.fileName = progress.fileName;
					file.downloadedBytes = progress.downloadedBytes;
					file.totalBytes = progress.totalBytes;
					this.schedulePersist();
					this.events.emit("progress", { ...progress, fileId: file.id, groupId: file.groupId });
				});
				hlsController.onRetry((event: RetryEvent) => {
					this.events.emit("retry", { ...event, fileId: file.id, groupId: file.groupId });
				});
				hlsController.onWarning((event: WarningEvent) => {
					this.events.emit("warning", { ...event, fileId: file.id, groupId: file.groupId });
				});
				hlsController.onHlsMetadata((hlsMeta: HlsPersistedMetadata) => {
					file.metadata = { ...file.metadata, hls: hlsMeta };
					this.persistImmediately();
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
			};

			if (shouldUseHls) {
				result = await runHls();
			} else {
				const controller = new Controller(this.displayLog);
				controller.onProgress((progress: DownloadProgress) => {
					file.fileName = progress.fileName;
					file.downloadedBytes = progress.downloadedBytes;
					file.totalBytes = progress.totalBytes;
					this.schedulePersist();
					this.events.emit("progress", { ...progress, fileId: file.id, groupId: file.groupId });
				});
				controller.onMetadata((meta) => {
					file.fileName = meta.fileName;
					file.partPath = meta.partPath;
					file.totalBytes = meta.totalBytes;
					file.etag = meta.etag;
					file.lastModified = meta.lastModified;
					this.persistImmediately();
				});
				controller.onRetry((event: RetryEvent) => {
					this.events.emit("retry", { ...event, fileId: file.id, groupId: file.groupId });
				});
				controller.onWarning((event: WarningEvent) => {
					this.events.emit("warning", { ...event, fileId: file.id, groupId: file.groupId });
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
					onResumeUnsupported: this.persistence?.onResumeUnsupported,
					options: { ...file.options, signal },
					conflictPolicy: file.conflictPolicy,
					retry: file.retry,
					checksum: file.checksum,
					maxBytesPerSecond: file.maxBytesPerSecond,
					throttleBuckets: this.rootThrottleBucket ? [this.rootThrottleBucket] : undefined,
				});

				result = httpResult.hlsDetected ? await runHls(httpResult.hlsDetected) : httpResult;
			}

			if (abortRecord.reason === "paused") {
				if (this.files.get(fileId)?.status === DownloadStatus.DOWNLOADING) {
					this.setFileStatus(file, DownloadStatus.PAUSED);
				}
				return;
			}
			if (abortRecord.reason === "canceled") {
				this.setFileStatus(file, DownloadStatus.CANCELED);
				return;
			}

			file.fileName = result.fileName;
			file.partPath = undefined;
			file.downloadedBytes = result.downloadedBytes;
			file.totalBytes = result.totalBytes;
			file.etag = result.etag;
			file.lastModified = result.lastModified;
			this.setFileStatus(file, DownloadStatus.COMPLETED);
		} catch (error: unknown) {
			if (abortRecord.reason === "paused") {
				if (this.files.get(fileId)?.status === DownloadStatus.DOWNLOADING) {
					this.setFileStatus(file, DownloadStatus.PAUSED);
				}
				return;
			}
			if (abortRecord.reason === "canceled") {
				this.setFileStatus(file, DownloadStatus.CANCELED);
				return;
			}

			const normalizedError = error instanceof Error ? error : new Error(String(error));
			this.consoleLog.show(`Error downloading ${file.fileName ?? file.url}:`, true, normalizedError.message);
			this.setFileStatus(file, DownloadStatus.FAILED);
			this.emitError({ error: normalizedError, fileId: file.id, groupId: file.groupId });
		} finally {
			this.activeAborts.delete(fileId);
			if (file.groupId) {
				const group = this.groups.get(file.groupId);
				if (group) {
					this.checkGroupCompletion(group);
				}
			} else {
				this.checkGlobalCompletion();
			}
		}
	}

	private finalizeGroupStatus(group: InternalGroupEntry): void {
		if (group.paused || group.status === DownloadStatus.CANCELED) {
			return;
		}
		const groupFiles = group.fileIds.map((id) => this.files.get(id)).filter((f): f is InternalFileEntry => Boolean(f));
		this.setGroupStatus(group, resolveAggregateStatus(groupFiles));
	}

	private checkGroupCompletion(group: InternalGroupEntry): void {
		if (group.paused || group.status === DownloadStatus.CANCELED) {
			return;
		}
		const groupFiles = group.fileIds.map((id) => this.files.get(id)).filter((f): f is InternalFileEntry => Boolean(f));
		const stillRunning = groupFiles.some((f) => f.status === DownloadStatus.QUEUED || f.status === DownloadStatus.DOWNLOADING);
		if (!stillRunning && group.queue.running() === 0 && group.queue.length() === 0) {
			this.finalizeGroupStatus(group);
			group.activeResolve?.();
			this.checkGlobalCompletion();
		}
	}

	private handleRootQueueError(error: Error, item: RootTask): void {
		this.consoleLog.show("Error in root queue task:", true, error.message);
		this.emitError({
			error,
			fileId: item.kind === "file" ? item.id : undefined,
			groupId: item.kind === "group" ? item.id : undefined,
		});
	}

	private handleRootDrain(): void {
		this.checkGlobalCompletion();
	}

	private checkGlobalCompletion(): void {
		if (this.rootPaused || this.rootCanceled) {
			return;
		}
		const allFiles = Array.from(this.files.values());
		const hasQueuedOrActive = allFiles.some((f) => f.status === DownloadStatus.QUEUED || f.status === DownloadStatus.DOWNLOADING);
		const hasActiveGroups = Array.from(this.groups.values()).some((g) => g.active || g.status === DownloadStatus.DOWNLOADING);
		const hasQueuedGroups = Array.from(this.groups.values()).some((g) => g.status === DownloadStatus.QUEUED && !g.paused && g.fileIds.length > 0);

		if (hasQueuedOrActive || hasActiveGroups || hasQueuedGroups || this.rootQueue.running() > 0 || this.rootQueue.length() > 0) {
			return;
		}

		const hasPaused = allFiles.some((f) => f.status === DownloadStatus.PAUSED);
		if (hasPaused) {
			return;
		}

		this.consoleLog.show(">>> All downloads completed! <<<");
		this.setRootStatus(resolveAggregateStatus(allFiles));
		this.events.emit("complete");
	}

	private resetRootIfTerminal(): void {
		if (isTerminalStatus(this.status)) {
			this.rootCanceled = false;
			this.setRootStatus(this.rootPaused ? DownloadStatus.QUEUED : DownloadStatus.DOWNLOADING);
		}
	}

	/** Adds a standalone file to the root queue and returns its stable ID. */
	addFile(input: DownloadFileInput): string {
		const entry = this.createFileEntry(input);
		this.resetRootIfTerminal();
		this.pushRootTask({ kind: "file", id: entry.id });
		return entry.id;
	}

	/** Adds a group to the root queue and returns its stable ID. */
	addGroup(input: DownloadGroupInput = {}): string {
		const concurrency = validateConcurrency(input.concurrency ?? 1);
		const groupId = input.id ?? randomUUID();
		this.ensureUniqueId(groupId);

		// Validate all initial file IDs before mutating state
		const seenIds = new Set<string>([groupId]);
		for (const file of input.files ?? []) {
			if (file.id) {
				if (seenIds.has(file.id)) {
					throw new DownloadError("DUPLICATE_ID", `Duplicate ID: ${file.id}`);
				}
				this.ensureUniqueId(file.id);
				seenIds.add(file.id);
			}
		}

		const group: InternalGroupEntry = {
			id: groupId,
			name: input.name,
			concurrency,
			directory: input.directory,
			status: DownloadStatus.QUEUED,
			fileIds: [],
			queue: undefined as unknown as TaskQueue<string>,
			paused: false,
			active: false,
		};

		group.queue = new TaskQueue<string>(async (fileId: string) => {
			this.queuedGroupFileIds.delete(fileId);
			await this.executeFile(fileId);
		}, concurrency);
		group.queue.pause();
		group.queue.drain(() => {
			this.checkGroupCompletion(group);
		});

		this.groups.set(groupId, group);
		this.resetRootIfTerminal();

		for (const fileInput of input.files ?? []) {
			const entry = this.createFileEntry(fileInput, groupId, group.directory);
			group.fileIds.push(entry.id);
			this.pushGroupFile(group, entry.id);
		}

		this.pushRootTask({ kind: "group", id: groupId });
		return groupId;
	}

	/** Adds a file to an existing group and returns its stable ID. */
	addFileToGroup(groupId: string, input: DownloadFileInput): string {
		const group = this.groups.get(groupId);
		if (!group) {
			throw new DownloadError("ITEM_NOT_FOUND", `Group not found: ${groupId}`);
		}

		const entry = this.createFileEntry(input, groupId, group.directory);
		group.fileIds.push(entry.id);
		this.pushGroupFile(group, entry.id);

		if (isTerminalStatus(group.status)) {
			this.setGroupStatus(group, DownloadStatus.QUEUED);
			if (!group.active && !this.isRootTaskQueued("group", groupId)) {
				this.pushRootTask({ kind: "group", id: groupId });
			}
		}

		this.resetRootIfTerminal();
		return entry.id;
	}

	/** Updates concurrency dynamically at runtime for the root queue or a specific group. */
	setConcurrency(concurrency: number, groupId?: string): void {
		const valid = validateConcurrency(concurrency);
		if (groupId === undefined) {
			this.rootQueue.setConcurrency(valid);
			return;
		}
		const group = this.groups.get(groupId);
		if (!group) {
			throw new DownloadError("ITEM_NOT_FOUND", `Group not found: ${groupId}`);
		}
		group.concurrency = valid;
		group.queue.setConcurrency(valid);
	}

	/** Starts or resumes processing globally, for a group, or for a single file. */
	start(targetId?: string): void {
		if (targetId === undefined) {
			const hasPendingWork =
				Array.from(this.files.values()).some((f) => f.status === DownloadStatus.QUEUED || f.status === DownloadStatus.PAUSED) ||
				Array.from(this.groups.values()).some(
					(g) =>
						!isTerminalStatus(g.status) &&
						g.fileIds.some((id) => {
							const f = this.files.get(id);
							return f?.status === DownloadStatus.QUEUED || f?.status === DownloadStatus.PAUSED;
						})
				);
			if (isTerminalStatus(this.status) && !hasPendingWork) {
				return;
			}

			this.rootPaused = false;
			this.rootCanceled = false;
			this.setRootStatus(DownloadStatus.DOWNLOADING);

			// Re-queue individually paused standalone files at the front
			for (const file of this.files.values()) {
				if (!file.groupId && file.status === DownloadStatus.PAUSED) {
					this.setFileStatus(file, DownloadStatus.QUEUED);
					this.pushRootTask({ kind: "file", id: file.id }, true);
				}
			}

			// Resume all paused/active groups and re-queue their paused files at the front
			for (const group of this.groups.values()) {
				if (isTerminalStatus(group.status)) {
					continue;
				}
				for (const fileId of group.fileIds) {
					const file = this.files.get(fileId);
					if (file && file.status === DownloadStatus.PAUSED) {
						this.setFileStatus(file, DownloadStatus.QUEUED);
						this.pushGroupFile(group, file.id, true);
					}
				}
				const hasPending = group.fileIds.some((id) => this.files.get(id)?.status === DownloadStatus.QUEUED);
				group.paused = false;
				if (group.active) {
					this.setGroupStatus(group, DownloadStatus.DOWNLOADING);
					group.queue.resume();
				} else if (hasPending) {
					this.setGroupStatus(group, DownloadStatus.QUEUED);
					this.pushRootTask({ kind: "group", id: group.id }, true);
				}
			}

			this.rootQueue.resume();
			this.checkGlobalCompletion();
			return;
		}

		const group = this.groups.get(targetId);
		if (group) {
			group.paused = false;
			for (const fileId of group.fileIds) {
				const file = this.files.get(fileId);
				if (file && file.status === DownloadStatus.PAUSED) {
					this.setFileStatus(file, DownloadStatus.QUEUED);
					this.pushGroupFile(group, file.id, true);
				}
			}
			const hasPending = group.fileIds.some((id) => this.files.get(id)?.status === DownloadStatus.QUEUED);
			if (group.active) {
				this.setGroupStatus(group, DownloadStatus.DOWNLOADING);
				group.queue.resume();
			} else if (hasPending) {
				this.setGroupStatus(group, DownloadStatus.QUEUED);
				this.pushRootTask({ kind: "group", id: group.id }, true);
				if (!this.rootPaused) {
					this.rootQueue.resume();
				}
			}
			return;
		}

		const file = this.files.get(targetId);
		if (file) {
			if (file.status === DownloadStatus.PAUSED) {
				this.setFileStatus(file, DownloadStatus.QUEUED);
			}
			if (file.status === DownloadStatus.QUEUED) {
				if (file.groupId) {
					const parentGroup = this.groups.get(file.groupId);
					if (parentGroup) {
						this.removeGroupFile(parentGroup, file.id);
						this.pushGroupFile(parentGroup, file.id, true);
						if (!parentGroup.paused && parentGroup.active) {
							parentGroup.queue.resume();
						} else if (!parentGroup.active && !this.isRootTaskQueued("group", parentGroup.id)) {
							this.pushRootTask({ kind: "group", id: parentGroup.id }, true);
						}
					}
				} else {
					this.removeRootTask("file", file.id);
					this.pushRootTask({ kind: "file", id: file.id }, true);
					if (!this.rootPaused) {
						this.rootQueue.resume();
					}
				}
			}
			return;
		}

		throw new DownloadError("ITEM_NOT_FOUND", `Target not found: ${targetId}`);
	}

	/** Alias for `start()` to resume paused queues, groups, or files. */
	resume(targetId?: string): void {
		this.start(targetId);
	}

	/** Pauses globally, a group, or a single file, aborting active streams immediately. */
	pause(targetId?: string): void {
		if (targetId === undefined) {
			if (isTerminalStatus(this.status)) {
				return;
			}
			this.rootPaused = true;
			this.rootQueue.pause();
			this.setRootStatus(DownloadStatus.PAUSED);

			for (const group of this.groups.values()) {
				if (!isTerminalStatus(group.status)) {
					group.paused = true;
					group.queue.pause();
					this.setGroupStatus(group, DownloadStatus.PAUSED);
					group.activeResolve?.();
				}
			}

			for (const [fileId, abortRecord] of this.activeAborts.entries()) {
				const file = this.files.get(fileId);
				abortRecord.reason = "paused";
				abortRecord.controller.abort();
				if (file) {
					this.setFileStatus(file, DownloadStatus.PAUSED);
				}
			}
			return;
		}

		const group = this.groups.get(targetId);
		if (group) {
			group.paused = true;
			group.queue.pause();
			this.removeRootTask("group", group.id);
			if (!isTerminalStatus(group.status)) {
				this.setGroupStatus(group, DownloadStatus.PAUSED);
			}
			for (const fileId of group.fileIds) {
				const abortRecord = this.activeAborts.get(fileId);
				if (abortRecord) {
					abortRecord.reason = "paused";
					abortRecord.controller.abort();
				}
				const file = this.files.get(fileId);
				if (file && file.status === DownloadStatus.DOWNLOADING) {
					this.setFileStatus(file, DownloadStatus.PAUSED);
				}
			}
			group.activeResolve?.();
			return;
		}

		const file = this.files.get(targetId);
		if (file) {
			if (isTerminalStatus(file.status)) {
				return;
			}
			if (file.groupId) {
				const parentGroup = this.groups.get(file.groupId);
				if (parentGroup) {
					this.removeGroupFile(parentGroup, file.id);
				}
			} else {
				this.removeRootTask("file", file.id);
			}

			const abortRecord = this.activeAborts.get(file.id);
			if (abortRecord) {
				abortRecord.reason = "paused";
				abortRecord.controller.abort();
			}
			this.setFileStatus(file, DownloadStatus.PAUSED);
			return;
		}

		throw new DownloadError("ITEM_NOT_FOUND", `Target not found: ${targetId}`);
	}

	/** Cancels globally, a group, or a single file, aborting active streams and clearing pending items. */
	cancel(targetId?: string): void {
		if (targetId === undefined) {
			this.rootPaused = true;
			this.rootCanceled = true;
			this.rootQueue.kill();
			this.queuedRootKeys.clear();
			this.queuedGroupFileIds.clear();

			for (const group of this.groups.values()) {
				group.paused = false;
				group.queue.kill();
				if (!isTerminalStatus(group.status)) {
					this.setGroupStatus(group, DownloadStatus.CANCELED);
				}
				group.activeResolve?.();
			}

			for (const [fileId, abortRecord] of this.activeAborts.entries()) {
				abortRecord.reason = "canceled";
				abortRecord.controller.abort();
				const file = this.files.get(fileId);
				if (file) {
					this.setFileStatus(file, DownloadStatus.CANCELED);
				}
			}

			for (const file of this.files.values()) {
				if (!isTerminalStatus(file.status)) {
					this.setFileStatus(file, DownloadStatus.CANCELED);
					void this.removePartFileSafely(file.partPath);
					void this.removeHlsTempDirSafely(file.metadata);
					file.partPath = undefined;
				}
			}

			this.setRootStatus(DownloadStatus.CANCELED);
			return;
		}

		const group = this.groups.get(targetId);
		if (group) {
			group.paused = false;
			group.queue.kill();
			this.removeRootTask("group", group.id);
			for (const fileId of group.fileIds) {
				this.queuedGroupFileIds.delete(fileId);
				const abortRecord = this.activeAborts.get(fileId);
				if (abortRecord) {
					abortRecord.reason = "canceled";
					abortRecord.controller.abort();
				}
				const file = this.files.get(fileId);
				if (file && !isTerminalStatus(file.status)) {
					this.setFileStatus(file, DownloadStatus.CANCELED);
					void this.removePartFileSafely(file.partPath);
					void this.removeHlsTempDirSafely(file.metadata);
					file.partPath = undefined;
				}
			}
			this.setGroupStatus(group, DownloadStatus.CANCELED);
			group.activeResolve?.();
			this.checkGlobalCompletion();
			return;
		}

		const file = this.files.get(targetId);
		if (file) {
			if (isTerminalStatus(file.status)) {
				return;
			}
			if (file.groupId) {
				const parentGroup = this.groups.get(file.groupId);
				if (parentGroup) {
					this.removeGroupFile(parentGroup, file.id);
				}
			} else {
				this.removeRootTask("file", file.id);
			}

			const abortRecord = this.activeAborts.get(file.id);
			if (abortRecord) {
				abortRecord.reason = "canceled";
				abortRecord.controller.abort();
			}
			const partPathToRemove = file.partPath;
			file.partPath = undefined;
			this.setFileStatus(file, DownloadStatus.CANCELED);
			void this.removePartFileSafely(partPathToRemove);
			void this.removeHlsTempDirSafely(file.metadata);

			if (file.groupId) {
				const parentGroup = this.groups.get(file.groupId);
				if (parentGroup) {
					this.checkGroupCompletion(parentGroup);
				}
			} else {
				this.checkGlobalCompletion();
			}
			return;
		}

		throw new DownloadError("ITEM_NOT_FOUND", `Target not found: ${targetId}`);
	}

	/** Forces an immediate write of any pending state changes to the configured `StateStore`. */
	async flush(): Promise<void> {
		if (!this.persistence) {
			return;
		}
		if (this.flushTimer) {
			clearTimeout(this.flushTimer);
			this.flushTimer = undefined;
		}
		if (!this.dirty) {
			await this.saveInFlight;
			return;
		}
		this.dirty = false;
		const snapshot = this.buildPersistedState();
		const savePromise = this.persistence.store.save(snapshot).catch((error: unknown) => {
			this.events.emit("warning", {
				code: "STATE_STORE_SAVE_FAILED",
				message: error instanceof Error ? error.message : String(error),
			});
		});
		this.saveInFlight = this.saveInFlight.then(() => savePromise);
		await this.saveInFlight;
	}

	/** Pauses active streams, clears debounce timers, and flushes persisted state. */
	async close(): Promise<void> {
		this.pause();
		if (this.flushTimer) {
			clearTimeout(this.flushTimer);
			this.flushTimer = undefined;
		}
		await this.flush();
	}

	/**
	 * Restores groups and files from the configured `StateStore`, converting previously
	 * `"downloading"` items to `"paused"` and reconciling `.part` sizes from disk.
	 */
	async restore(): Promise<RestoreResult> {
		if (!this.persistence) {
			return { restoredFiles: 0, restoredGroups: 0, reconciledFiles: 0 };
		}

		const state = await this.persistence.store.load();
		if (!state) {
			return { restoredFiles: 0, restoredGroups: 0, reconciledFiles: 0 };
		}

		let reconciledFiles = 0;
		let restoredGroups = 0;
		let restoredFiles = 0;

		this.suppressPersist = true;
		try {
			this.rootQueue.setConcurrency(validateConcurrency(state.rootConcurrency));

			for (const persistedGroup of state.groups) {
				if (this.groups.has(persistedGroup.id)) {
					continue;
				}
				const groupStatus = persistedGroup.status === DownloadStatus.DOWNLOADING ? DownloadStatus.PAUSED : persistedGroup.status;
				const group: InternalGroupEntry = {
					id: persistedGroup.id,
					name: persistedGroup.name,
					concurrency: validateConcurrency(persistedGroup.concurrency),
					directory: persistedGroup.directory,
					status: groupStatus,
					fileIds: [],
					queue: undefined as unknown as TaskQueue<string>,
					paused: groupStatus === DownloadStatus.PAUSED,
					active: false,
				};
				group.queue = new TaskQueue<string>(async (fileId: string) => {
					this.queuedGroupFileIds.delete(fileId);
					await this.executeFile(fileId);
				}, group.concurrency);
				group.queue.pause();
				group.queue.drain(() => {
					this.checkGroupCompletion(group);
				});
				this.groups.set(group.id, group);
				restoredGroups++;
			}

			for (const persistedFile of state.files) {
				if (this.files.has(persistedFile.id)) {
					continue;
				}
				const fileStatus = persistedFile.status === DownloadStatus.DOWNLOADING ? DownloadStatus.PAUSED : persistedFile.status;
				let downloadedBytes = persistedFile.downloadedBytes;
				let etag = persistedFile.etag;
				let lastModified = persistedFile.lastModified;

				if (!isTerminalStatus(fileStatus)) {
					if (persistedFile.partPath) {
						try {
							const stats = await fsPromises.stat(persistedFile.partPath);
							if (stats.isFile() && stats.size !== downloadedBytes) {
								downloadedBytes = stats.size;
								reconciledFiles++;
							}
						} catch {
							if (downloadedBytes > 0) {
								downloadedBytes = 0;
								etag = undefined;
								lastModified = undefined;
								reconciledFiles++;
							}
						}
					} else if (downloadedBytes > 0) {
						downloadedBytes = 0;
						etag = undefined;
						lastModified = undefined;
						reconciledFiles++;
					}
				}

				const entry: InternalFileEntry = {
					id: persistedFile.id,
					groupId: persistedFile.groupId,
					url: persistedFile.url,
					directory: persistedFile.directory,
					fileName: persistedFile.fileName,
					partPath: persistedFile.partPath,
					options: persistedFile.options,
					conflictPolicy: persistedFile.conflictPolicy ?? this.defaultConflictPolicy,
					retry: this.defaultRetry,
					status: fileStatus,
					downloadedBytes,
					totalBytes: persistedFile.totalBytes,
					etag,
					lastModified,
					metadata: persistedFile.metadata,
				};

				this.files.set(entry.id, entry);
				restoredFiles++;

				if (entry.groupId) {
					const group = this.groups.get(entry.groupId);
					if (group) {
						group.fileIds.push(entry.id);
						if (entry.status === DownloadStatus.QUEUED) {
							this.pushGroupFile(group, entry.id);
						}
					}
				} else if (entry.status === DownloadStatus.QUEUED) {
					this.pushRootTask({ kind: "file", id: entry.id });
				}
			}

			for (const group of this.groups.values()) {
				const hasQueued = group.fileIds.some((id) => this.files.get(id)?.status === DownloadStatus.QUEUED);
				if (hasQueued && !group.paused && !isTerminalStatus(group.status)) {
					this.pushRootTask({ kind: "group", id: group.id });
				}
			}

			const allFiles = Array.from(this.files.values());
			if (allFiles.some((f) => f.status === DownloadStatus.PAUSED)) {
				this.status = DownloadStatus.PAUSED;
				this.rootPaused = true;
			} else if (allFiles.some((f) => f.status === DownloadStatus.QUEUED)) {
				this.status = DownloadStatus.QUEUED;
				this.rootPaused = true;
			} else if (allFiles.length > 0) {
				this.status = resolveAggregateStatus(allFiles);
			}
		} finally {
			this.suppressPersist = false;
		}

		return { restoredFiles, restoredGroups, reconciledFiles };
	}

	/** Returns the current status of the root queue, a group, or a single file. */
	getStatus(targetId?: string): DownloadStatus {
		if (targetId === undefined) {
			return this.status;
		}
		const group = this.groups.get(targetId);
		if (group) {
			return group.status;
		}
		const file = this.files.get(targetId);
		if (file) {
			return file.status;
		}
		throw new DownloadError("ITEM_NOT_FOUND", `Target not found: ${targetId}`);
	}

	/** Returns an immutable snapshot of the current root queue, groups, and files. */
	getSnapshot(): QueueSnapshot {
		const files = Array.from(this.files.values()).map((file) => ({
			id: file.id,
			groupId: file.groupId,
			status: file.status,
			url: file.url,
			directory: file.directory,
			fileName: file.fileName,
			downloadedBytes: file.downloadedBytes,
			totalBytes: file.totalBytes,
		}));

		const summary: QueueSummary = {
			total: files.length,
			queued: 0,
			downloading: 0,
			paused: 0,
			completed: 0,
			failed: 0,
			canceled: 0,
		};
		for (const file of files) {
			if (file.status === DownloadStatus.QUEUED) summary.queued++;
			else if (file.status === DownloadStatus.DOWNLOADING) summary.downloading++;
			else if (file.status === DownloadStatus.PAUSED) summary.paused++;
			else if (file.status === DownloadStatus.COMPLETED) summary.completed++;
			else if (file.status === DownloadStatus.FAILED) summary.failed++;
			else if (file.status === DownloadStatus.CANCELED) summary.canceled++;
		}

		return {
			status: this.status,
			concurrency: this.rootQueue.getConcurrency(),
			summary,
			progress: computeAggregateProgress(files),
			files,
			groups: Array.from(this.groups.values()).map((group) => {
				const groupFiles = files.filter((f) => f.groupId === group.id);
				return {
					id: group.id,
					name: group.name,
					status: group.status,
					concurrency: group.concurrency,
					directory: group.directory,
					fileIds: [...group.fileIds],
					progress: computeAggregateProgress(groupFiles),
				};
			}),
		};
	}

	/** Re-enqueues failed downloads globally, for a group, or for a single file keeping the same IDs. */
	retry(targetId?: string): void {
		const requeueFile = (file: InternalFileEntry): void => {
			if (file.status !== DownloadStatus.FAILED) {
				return;
			}
			this.setFileStatus(file, DownloadStatus.QUEUED);
			if (file.groupId) {
				const parentGroup = this.groups.get(file.groupId);
				if (parentGroup) {
					this.pushGroupFile(parentGroup, file.id, true);
					if (isTerminalStatus(parentGroup.status)) {
						this.setGroupStatus(parentGroup, DownloadStatus.QUEUED);
					}
					if (!parentGroup.active && !this.isRootTaskQueued("group", parentGroup.id)) {
						this.pushRootTask({ kind: "group", id: parentGroup.id }, true);
					}
					if (!parentGroup.paused && parentGroup.active) {
						parentGroup.queue.resume();
					}
				}
			} else {
				this.pushRootTask({ kind: "file", id: file.id }, true);
			}
		};

		if (targetId === undefined) {
			let count = 0;
			for (const file of this.files.values()) {
				if (file.status === DownloadStatus.FAILED) {
					requeueFile(file);
					count++;
				}
			}
			if (count > 0) {
				this.resetRootIfTerminal();
				if (!this.rootPaused) {
					this.rootQueue.resume();
				}
			}
			return;
		}

		const group = this.groups.get(targetId);
		if (group) {
			let count = 0;
			for (const fileId of group.fileIds) {
				const file = this.files.get(fileId);
				if (file && file.status === DownloadStatus.FAILED) {
					requeueFile(file);
					count++;
				}
			}
			if (count > 0) {
				this.resetRootIfTerminal();
				if (!this.rootPaused) {
					this.rootQueue.resume();
				}
			}
			return;
		}

		const file = this.files.get(targetId);
		if (file) {
			if (file.status === DownloadStatus.FAILED) {
				requeueFile(file);
				this.resetRootIfTerminal();
				if (!this.rootPaused) {
					this.rootQueue.resume();
				}
			}
			return;
		}

		throw new DownloadError("ITEM_NOT_FOUND", `Target not found: ${targetId}`);
	}

	/** Removes a file or group from memory (canceling it first if non-terminal). */
	remove(targetId: string): void {
		const group = this.groups.get(targetId);
		if (group) {
			if (!isTerminalStatus(group.status)) {
				this.cancel(targetId);
			}
			this.removeRootTask("group", group.id);
			for (const fileId of group.fileIds) {
				this.queuedGroupFileIds.delete(fileId);
				this.files.delete(fileId);
			}
			this.groups.delete(group.id);
			this.persistImmediately();
			return;
		}

		const file = this.files.get(targetId);
		if (file) {
			if (!isTerminalStatus(file.status)) {
				this.cancel(targetId);
			}
			if (file.groupId) {
				const parentGroup = this.groups.get(file.groupId);
				if (parentGroup) {
					this.removeGroupFile(parentGroup, file.id);
					parentGroup.fileIds = parentGroup.fileIds.filter((id) => id !== file.id);
				}
			} else {
				this.removeRootTask("file", file.id);
			}
			this.files.delete(file.id);
			this.persistImmediately();
			return;
		}

		throw new DownloadError("ITEM_NOT_FOUND", `Target not found: ${targetId}`);
	}

	/** Removes completed files (and any completed groups that become empty). Returns the number of removed files. */
	clearCompleted(): number {
		let removedCount = 0;

		for (const [fileId, file] of Array.from(this.files.entries())) {
			if (file.status !== DownloadStatus.COMPLETED) {
				continue;
			}
			if (file.groupId) {
				const parentGroup = this.groups.get(file.groupId);
				if (parentGroup) {
					parentGroup.fileIds = parentGroup.fileIds.filter((id) => id !== fileId);
				}
			}
			this.files.delete(fileId);
			removedCount++;
		}

		for (const [groupId, group] of Array.from(this.groups.entries())) {
			if (group.status === DownloadStatus.COMPLETED && group.fileIds.length === 0) {
				this.groups.delete(groupId);
			}
		}

		if (removedCount > 0) {
			this.persistImmediately();
		}

		return removedCount;
	}

	onProgress(callback: (progress: DownloadProgress) => void): () => void {
		this.events.on("progress", callback);
		return () => {
			this.events.off("progress", callback);
		};
	}

	onStatusChange(callback: (event: StatusChangeEvent) => void): () => void {
		this.events.on("statusChange", callback);
		return () => {
			this.events.off("statusChange", callback);
		};
	}

	onError(callback: (event: ErrorEvent) => void): () => void {
		this.events.on("error", callback);
		return () => {
			this.events.off("error", callback);
		};
	}

	onComplete(callback: () => void): () => void {
		this.events.on("complete", callback);
		return () => {
			this.events.off("complete", callback);
		};
	}

	onRetry(callback: (event: RetryEvent) => void): () => void {
		this.events.on("retry", callback);
		return () => {
			this.events.off("retry", callback);
		};
	}

	onWarning(callback: (event: WarningEvent) => void): () => void {
		this.events.on("warning", callback);
		return () => {
			this.events.off("warning", callback);
		};
	}
}

export default DownloadManager;
