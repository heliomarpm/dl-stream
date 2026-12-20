import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";

import { computeAggregateProgress, computeQueueSummary, isTerminalStatus, resolveAggregateStatus, validateConcurrency } from "./DownloadMetrics";
import type { ActiveAbort, InternalFileEntry, InternalGroupEntry, RootTask } from "./DownloadTypes";
import { DownloadError } from "./errors";
import { FileExecutor } from "./FileExecutor";
import type {
	DownloadFileInput,
	DownloadGroupInput,
	DownloadManagerOptions,
	DownloadProgress,
	ErrorEvent,
	QueueSnapshot,
	RetryEvent,
	RetryOptions,
	StatusChangeEvent,
	WarningEvent,
} from "./interfaces";
import { LifecycleCoordinator } from "./LifecycleCoordinator";
import { type PersistedQueueState, type PersistenceOptions, type RestoreResult, sanitizePersistedOptions } from "./persistence";
import { PersistenceCoordinator } from "./persistence/PersistenceCoordinator";
import { type ConflictPolicy, DownloadStatus } from "./types";
import { ConsoleLog, TokenBucket } from "./utils";
import { TaskQueue } from "./utils/TaskQueue";

class DownloadManager {
	private events: EventEmitter;
	private rootQueue: TaskQueue<RootTask>;
	private files = new Map<string, InternalFileEntry>();
	private groups = new Map<string, InternalGroupEntry>();
	private activeAborts = new Map<string, ActiveAbort>();
	private queuedRootKeys = new Set<string>();
	private queuedGroupFileIds = new Set<string>();
	private status: DownloadStatus = DownloadStatus.QUEUED;
	private rootPaused = true;
	private rootCanceled = false;
	private readonly defaultRetry?: RetryOptions;
	private readonly defaultConflictPolicy: ConflictPolicy;
	private readonly persistence?: PersistenceOptions;
	private readonly persistenceCoordinator: PersistenceCoordinator;
	private readonly fileExecutor: FileExecutor;
	private readonly lifecycle: LifecycleCoordinator;
	private readonly rootThrottleBucket?: TokenBucket;
	private readonly displayLog: boolean;
	private readonly consoleLog: ConsoleLog;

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

		this.persistenceCoordinator = new PersistenceCoordinator({
			persistence: this.persistence,
			buildState: () => this.buildPersistedState(),
			onWarning: (event) => {
				this.events.emit("warning", event);
			},
		});

		this.fileExecutor = new FileExecutor({
			files: this.files,
			groups: this.groups,
			activeAborts: this.activeAborts,
			displayLog: this.displayLog,
			consoleLog: this.consoleLog,
			rootThrottleBucket: this.rootThrottleBucket,
			onResumeUnsupported: this.persistence?.onResumeUnsupported,
			setFileStatus: (file, nextStatus) => this.setFileStatus(file, nextStatus),
			schedulePersist: () => this.persistenceCoordinator.schedulePersist(),
			persistImmediately: () => this.persistenceCoordinator.persistImmediately(),
			emitProgress: (progress) => {
				this.events.emit("progress", progress);
			},
			emitRetry: (event) => {
				this.events.emit("retry", event);
			},
			emitWarning: (event) => {
				this.events.emit("warning", event);
			},
			emitError: (event) => this.emitError(event),
			checkGroupCompletion: (group) => this.checkGroupCompletion(group),
			checkGlobalCompletion: () => this.checkGlobalCompletion(),
		});

		this.lifecycle = new LifecycleCoordinator({
			files: this.files,
			groups: this.groups,
			activeAborts: this.activeAborts,
			rootQueue: undefined as unknown as TaskQueue<RootTask>,
			queuedRootKeys: this.queuedRootKeys,
			queuedGroupFileIds: this.queuedGroupFileIds,
			getRootStatus: () => this.status,
			getRootPaused: () => this.rootPaused,
			setRootPaused: (paused) => {
				this.rootPaused = paused;
			},
			setRootCanceled: (canceled) => {
				this.rootCanceled = canceled;
			},
			setRootStatus: (nextStatus) => this.setRootStatus(nextStatus),
			setGroupStatus: (group, nextStatus) => this.setGroupStatus(group, nextStatus),
			setFileStatus: (file, nextStatus) => this.setFileStatus(file, nextStatus),
			resetRootIfTerminal: () => this.resetRootIfTerminal(),
			isRootTaskQueued: (kind, id) => this.isRootTaskQueued(kind, id),
			pushRootTask: (task, front) => this.pushRootTask(task, front),
			removeRootTask: (kind, id) => this.removeRootTask(kind, id),
			pushGroupFile: (group, fileId, front) => this.pushGroupFile(group, fileId, front),
			removeGroupFile: (group, fileId) => this.removeGroupFile(group, fileId),
			checkGroupCompletion: (group) => this.checkGroupCompletion(group),
			checkGlobalCompletion: () => this.checkGlobalCompletion(),
			reconcileRootStatus: () => this.reconcileRootStatus(),
			executeFile: (fileId) => this.fileExecutor.executeFile(fileId),
			executeGroup: (groupId) => this.executeGroup(groupId),
			removePartFileSafely: (partPath) => this.fileExecutor.removePartFileSafely(partPath),
			removeHlsTempDirSafely: (metadata) => this.fileExecutor.removeHlsTempDirSafely(metadata),
			persistImmediately: () => this.persistenceCoordinator.persistImmediately(),
		});

		this.rootQueue = new TaskQueue<RootTask>(this.handleRootTask.bind(this), concurrency);
		(this.lifecycle as unknown as { ctx: { rootQueue: TaskQueue<RootTask> } }).ctx.rootQueue = this.rootQueue;
		this.rootQueue.pause();
		this.rootQueue.drain(this.handleRootDrain.bind(this));
		this.rootQueue.error(this.handleRootQueueError.bind(this));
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

	private setRootStatus(nextStatus: DownloadStatus): void {
		if (this.status === nextStatus) {
			return;
		}
		const previousStatus = this.status;
		this.status = nextStatus;
		this.emitStatusChange({ scope: "root", status: nextStatus, previousStatus });
		this.persistenceCoordinator.persistImmediately();
	}

	private setGroupStatus(group: InternalGroupEntry, nextStatus: DownloadStatus): void {
		if (group.status === nextStatus) {
			return;
		}
		const previousStatus = group.status;
		group.status = nextStatus;
		this.emitStatusChange({ scope: "group", groupId: group.id, status: nextStatus, previousStatus });
		this.persistenceCoordinator.persistImmediately();
	}

	private setFileStatus(file: InternalFileEntry, nextStatus: DownloadStatus): void {
		if (file.status === nextStatus) {
			return;
		}
		const previousStatus = file.status;
		file.status = nextStatus;
		this.emitStatusChange({ scope: "file", fileId: file.id, groupId: file.groupId, status: nextStatus, previousStatus });
		this.persistenceCoordinator.persistImmediately();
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

	private createGroupEntry(id: string, name: string | undefined, concurrency: number, directory: string | undefined, status: DownloadStatus): InternalGroupEntry {
		const group: InternalGroupEntry = {
			id,
			name,
			concurrency,
			directory,
			status,
			fileIds: [],
			queue: undefined as unknown as TaskQueue<string>,
			paused: status === DownloadStatus.PAUSED,
			active: false,
		};
		group.queue = new TaskQueue<string>(async (fileId: string) => {
			this.queuedGroupFileIds.delete(fileId);
			await this.fileExecutor.executeFile(fileId);
		}, concurrency);
		group.queue.pause();
		group.queue.drain(() => {
			this.checkGroupCompletion(group);
		});
		return group;
	}

	private isRootTaskQueued(kind: RootTask["kind"], id: string): boolean {
		return this.queuedRootKeys.has(`${kind}:${id}`);
	}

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
			await this.fileExecutor.executeFile(task.id);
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
		if (!groupFiles.some((f) => f.status === DownloadStatus.QUEUED || f.status === DownloadStatus.DOWNLOADING)) {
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

		if (this.rootPaused && !this.rootCanceled) {
			this.reconcileRootStatus();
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

	private reconcileRootStatus(): void {
		if (this.rootCanceled) {
			return;
		}
		const allFiles = Array.from(this.files.values());
		const allGroups = Array.from(this.groups.values());
		if (allFiles.some((f) => f.status === DownloadStatus.DOWNLOADING) || allGroups.some((g) => g.active || g.status === DownloadStatus.DOWNLOADING)) {
			this.setRootStatus(DownloadStatus.DOWNLOADING);
		} else if (allFiles.length > 0 && allFiles.every((f) => isTerminalStatus(f.status))) {
			this.setRootStatus(resolveAggregateStatus(allFiles));
		} else if (allFiles.some((f) => f.status === DownloadStatus.PAUSED) || allGroups.some((g) => g.paused)) {
			this.setRootStatus(DownloadStatus.PAUSED);
		} else {
			this.setRootStatus(DownloadStatus.QUEUED);
		}
	}

	private checkGlobalCompletion(): void {
		if (this.rootPaused || this.rootCanceled) {
			if (this.rootPaused && !this.rootCanceled) {
				this.reconcileRootStatus();
			}
			return;
		}
		const allFiles = Array.from(this.files.values());
		const hasQueuedOrActive = allFiles.some((f) => f.status === DownloadStatus.QUEUED || f.status === DownloadStatus.DOWNLOADING);
		const hasActiveGroups = Array.from(this.groups.values()).some((g) => g.active || g.status === DownloadStatus.DOWNLOADING);
		const hasQueuedGroups = Array.from(this.groups.values()).some((g) => g.status === DownloadStatus.QUEUED && !g.paused && g.fileIds.length > 0);

		if (hasQueuedOrActive || hasActiveGroups || hasQueuedGroups || this.rootQueue.running() > 0 || this.rootQueue.length() > 0) {
			return;
		}
		if (allFiles.some((f) => f.status === DownloadStatus.PAUSED)) {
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

		const group = this.createGroupEntry(groupId, input.name, concurrency, input.directory, DownloadStatus.QUEUED);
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
		this.lifecycle.start(targetId);
	}

	/** Alias for `start()` to resume paused queues, groups, or files. */
	resume(targetId?: string): void {
		this.lifecycle.start(targetId);
	}

	/** Pauses globally, a group, or a single file, aborting active streams immediately. */
	pause(targetId?: string): void {
		this.lifecycle.pause(targetId);
	}

	/** Cancels globally, a group, or a single file, aborting active streams and clearing pending items. */
	cancel(targetId?: string): void {
		this.lifecycle.cancel(targetId);
	}

	/** Re-enqueues failed downloads globally, for a group, or for a single file keeping the same IDs. */
	retry(targetId?: string): void {
		this.lifecycle.retry(targetId);
	}

	/** Removes a file or group from memory (canceling it first if non-terminal). */
	remove(targetId: string): void {
		this.lifecycle.remove(targetId);
	}

	/** Removes completed files (and any completed groups that become empty). Returns the number of removed files. */
	clearCompleted(): number {
		return this.lifecycle.clearCompleted();
	}

	/** Forces an immediate write of any pending state changes to the configured `StateStore`. */
	async flush(): Promise<void> {
		await this.persistenceCoordinator.flush();
	}

	/** Pauses active streams, clears debounce timers, and flushes persisted state. */
	async close(): Promise<void> {
		this.pause();
		this.persistenceCoordinator.clearTimer();
		await this.flush();
	}

	/**
	 * Restores groups and files from the configured `StateStore`, converting previously
	 * `"downloading"` items to `"paused"` and reconciling `.part` sizes from disk.
	 */
	async restore(): Promise<RestoreResult> {
		const state = await this.persistenceCoordinator.load();
		if (!state) {
			return { restoredFiles: 0, restoredGroups: 0, reconciledFiles: 0 };
		}

		let reconciledFiles = 0;
		let restoredGroups = 0;
		let restoredFiles = 0;

		this.persistenceCoordinator.setSuppressed(true);
		try {
			this.rootQueue.setConcurrency(validateConcurrency(state.rootConcurrency));

			for (const persistedGroup of state.groups) {
				if (this.groups.has(persistedGroup.id)) {
					continue;
				}
				const groupStatus = persistedGroup.status === DownloadStatus.DOWNLOADING ? DownloadStatus.PAUSED : persistedGroup.status;
				const group = this.createGroupEntry(persistedGroup.id, persistedGroup.name, validateConcurrency(persistedGroup.concurrency), persistedGroup.directory, groupStatus);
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
					const reconciled = await PersistenceCoordinator.reconcilePartFileSize(persistedFile.partPath, downloadedBytes, etag, lastModified);
					downloadedBytes = reconciled.downloadedBytes;
					etag = reconciled.etag;
					lastModified = reconciled.lastModified;
					if (reconciled.reconciled) {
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
			this.persistenceCoordinator.setSuppressed(false);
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

		return {
			status: this.status,
			concurrency: this.rootQueue.getConcurrency(),
			summary: computeQueueSummary(files),
			progress: computeAggregateProgress(files),
			files,
			groups: Array.from(this.groups.values()).map((group) => ({
				id: group.id,
				name: group.name,
				status: group.status,
				concurrency: group.concurrency,
				directory: group.directory,
				fileIds: [...group.fileIds],
				progress: computeAggregateProgress(files.filter((f) => f.groupId === group.id)),
			})),
		};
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
