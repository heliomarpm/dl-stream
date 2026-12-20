import type { HlsOptions } from "../../hls/types";
import type { PersistenceOptions } from "../persistence";
import type { ConflictPolicy, DownloadStatus } from "../types";

export interface DownloadRequestOptions extends RequestInit {
	/** Request timeout in milliseconds. Defaults to 5000ms. */
	timeout?: number;
}

export interface RetryOptions {
	/** Maximum number of attempts including the initial request. Defaults to 3. */
	maxAttempts?: number;
	/** Initial backoff delay in milliseconds. Defaults to 500ms. */
	baseDelayMs?: number;
	/** Maximum backoff delay in milliseconds. Defaults to 15000ms. */
	maxDelayMs?: number;
	/** HTTP status codes considered retryable. Defaults to [408, 429, 500, 502, 503, 504]. */
	retryableStatusCodes?: number[];
}

export type ChecksumAlgorithm = "sha256" | "sha512" | "md5";

export interface ChecksumOptions {
	algorithm: ChecksumAlgorithm;
	value: string;
}

export interface AggregateProgress {
	downloadedBytes: number;
	totalBytes: number;
	percentage: number;
}

export interface DownloadManagerOptions {
	/** Maximum number of concurrent root entries (standalone files and groups). Defaults to 1. */
	concurrency?: number;
	/** Flag indicating whether to print log messages to console. Defaults to false. */
	displayLog?: boolean;
	/** Default retry configuration applied to all files unless overridden. */
	retry?: RetryOptions;
	/** Default conflict policy when destination file already exists. Defaults to "overwrite". */
	conflictPolicy?: ConflictPolicy;
	/** Optional state persistence configuration for resuming across process restarts. */
	persistence?: PersistenceOptions;
	/** Optional global download speed limit in bytes per second. */
	maxBytesPerSecond?: number;
}

export interface DownloadFileInput {
	id?: string;
	url: string;
	directory?: string;
	fileName?: string;
	options?: DownloadRequestOptions;
	conflictPolicy?: ConflictPolicy;
	retry?: RetryOptions;
	hls?: HlsOptions;
	/** Optional file integrity check verified before finalizing the download. */
	checksum?: ChecksumOptions;
	/** Optional per-file download speed limit in bytes per second. */
	maxBytesPerSecond?: number;
}

export interface DownloadGroupInput {
	id?: string;
	name?: string;
	concurrency?: number;
	directory?: string;
	files?: DownloadFileInput[];
}

export interface FileSnapshot {
	id: string;
	groupId?: string;
	status: DownloadStatus;
	url: string;
	directory: string;
	fileName?: string;
	downloadedBytes: number;
	totalBytes: number;
}

export interface GroupSnapshot {
	id: string;
	name?: string;
	status: DownloadStatus;
	concurrency: number;
	directory?: string;
	fileIds: string[];
	progress: AggregateProgress;
}

export interface QueueSummary {
	total: number;
	queued: number;
	downloading: number;
	paused: number;
	completed: number;
	failed: number;
	canceled: number;
}

export interface QueueSnapshot {
	status: DownloadStatus;
	concurrency: number;
	summary: QueueSummary;
	progress: AggregateProgress;
	files: FileSnapshot[];
	groups: GroupSnapshot[];
}

export interface StatusChangeEvent {
	scope: "root" | "group" | "file";
	status: DownloadStatus;
	previousStatus: DownloadStatus;
	fileId?: string;
	groupId?: string;
}

export interface RetryEvent {
	fileId?: string;
	groupId?: string;
	attempt: number;
	maxAttempts: number;
	delayMs: number;
	error: Error;
}

export interface WarningEvent {
	code: string;
	message: string;
	fileId?: string;
	groupId?: string;
}

export interface ErrorEvent {
	error: Error;
	fileId?: string;
	groupId?: string;
}

export type DownloadItem = DownloadFileInput;

export default DownloadItem;
