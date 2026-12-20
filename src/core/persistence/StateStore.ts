import type { DownloadRequestOptions } from "../interfaces";
import type { ConflictPolicy, DownloadStatus } from "../types";

export type ResumeUnsupportedPolicy = "restart" | "fail";

export interface PersistedFileEntry {
	id: string;
	groupId?: string;
	url: string;
	directory: string;
	fileName?: string;
	partPath?: string;
	status: DownloadStatus;
	downloadedBytes: number;
	totalBytes: number;
	etag?: string;
	lastModified?: string;
	conflictPolicy?: ConflictPolicy;
	options?: Omit<DownloadRequestOptions, "signal">;
	metadata?: Record<string, unknown>;
}

export interface PersistedGroupEntry {
	id: string;
	name?: string;
	concurrency: number;
	directory?: string;
	status: DownloadStatus;
}

export interface PersistedQueueState {
	version: 1;
	updatedAt: string;
	rootConcurrency: number;
	groups: PersistedGroupEntry[];
	files: PersistedFileEntry[];
}

export interface RestoreResult {
	restoredFiles: number;
	restoredGroups: number;
	reconciledFiles: number;
}

export interface StateStore {
	load(): Promise<PersistedQueueState | null>;
	save(state: PersistedQueueState): Promise<void>;
	clear(): Promise<void>;
}

export interface PersistenceOptions {
	store: StateStore;
	/** Debounce interval in milliseconds for saving progress updates. Defaults to 1000ms. */
	flushIntervalMs?: number;
	/** Behavior when the server rejects Range or remote validators changed. Defaults to "restart". */
	onResumeUnsupported?: ResumeUnsupportedPolicy;
	/** Automatically save state on transitions and progress updates. Defaults to true. */
	autoSave?: boolean;
	/** Persist sensitive headers (Authorization, Cookie, Proxy-Authorization). Defaults to false. */
	persistHeaders?: boolean;
}

const SENSITIVE_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);

function headersToRecord(headers: RequestInit["headers"] | undefined, persistHeaders: boolean): Record<string, string> | undefined {
	if (!headers) {
		return undefined;
	}
	const record: Record<string, string> = {};
	const entries: Array<[string, string]> = [];

	if (headers instanceof Headers) {
		headers.forEach((value, key) => {
			entries.push([key, value]);
		});
	} else if (Array.isArray(headers)) {
		for (const [key, value] of headers) {
			entries.push([key, String(value)]);
		}
	} else {
		for (const [key, value] of Object.entries(headers)) {
			entries.push([key, String(value)]);
		}
	}

	for (const [key, value] of entries) {
		if (!persistHeaders && SENSITIVE_HEADERS.has(key.toLowerCase())) {
			continue;
		}
		record[key] = value;
	}

	return Object.keys(record).length > 0 ? record : undefined;
}

/**
 * Strips non-serializable fields (`signal`) and optionally omits sensitive headers before persisting.
 */
export function sanitizePersistedOptions(options?: DownloadRequestOptions, persistHeaders = false): Omit<DownloadRequestOptions, "signal"> | undefined {
	if (!options) {
		return undefined;
	}
	const { signal: _signal, headers, ...rest } = options;
	const sanitizedHeaders = headersToRecord(headers, persistHeaders);
	const result: Omit<DownloadRequestOptions, "signal"> = { ...rest };
	if (sanitizedHeaders) {
		result.headers = sanitizedHeaders;
	}
	return Object.keys(result).length > 0 ? result : undefined;
}
