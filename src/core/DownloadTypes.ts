import type { HlsOptions } from "../hls";
import type { ChecksumOptions, DownloadFileInput, RetryOptions } from "./interfaces";
import type { ConflictPolicy, DownloadStatus } from "./types";
import type { TaskQueue } from "./utils/TaskQueue";

export type RootTask = { kind: "file"; id: string } | { kind: "group"; id: string };

export interface InternalFileEntry {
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

export interface InternalGroupEntry {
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

export interface ActiveAbort {
	controller: AbortController;
	reason?: "paused" | "canceled";
}

export interface ManagerRuntimeContext {
	readonly files: Map<string, InternalFileEntry>;
	readonly groups: Map<string, InternalGroupEntry>;
	readonly activeAborts: Map<string, ActiveAbort>;
	readonly rootQueue: TaskQueue<RootTask>;
	readonly queuedRootKeys: Set<string>;
	readonly queuedGroupFileIds: Set<string>;
	getRootStatus: () => DownloadStatus;
	getRootPaused: () => boolean;
	setRootPaused: (paused: boolean) => void;
	setRootCanceled: (canceled: boolean) => void;
	setRootStatus: (nextStatus: DownloadStatus) => void;
	setGroupStatus: (group: InternalGroupEntry, nextStatus: DownloadStatus) => void;
	setFileStatus: (file: InternalFileEntry, nextStatus: DownloadStatus) => void;
	resetRootIfTerminal: () => void;
	isRootTaskQueued: (kind: RootTask["kind"], id: string) => boolean;
	pushRootTask: (task: RootTask, front?: boolean) => void;
	removeRootTask: (kind: RootTask["kind"], id: string) => boolean;
	pushGroupFile: (group: InternalGroupEntry, fileId: string, front?: boolean) => void;
	removeGroupFile: (group: InternalGroupEntry, fileId: string) => boolean;
	checkGroupCompletion: (group: InternalGroupEntry) => void;
	checkGlobalCompletion: () => void;
	reconcileRootStatus: () => void;
	executeFile: (fileId: string) => Promise<void>;
	executeGroup: (groupId: string) => Promise<void>;
	removePartFileSafely: (partPath?: string) => Promise<void>;
	removeHlsTempDirSafely: (metadata?: Record<string, unknown>) => Promise<void>;
	persistImmediately: () => void;
}
