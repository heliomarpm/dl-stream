export type DownloadErrorCode =
	| "DUPLICATE_ID"
	| "ITEM_NOT_FOUND"
	| "INVALID_CONCURRENCY"
	| "FILE_NOT_FOUND"
	| "EMPTY_RESPONSE_BODY"
	| "CHECKSUM_MISMATCH"
	| "RESUME_NOT_SUPPORTED"
	| "REMOTE_FILE_CHANGED"
	| "STATE_STORE_CORRUPTED"
	| "HLS_INVALID_PLAYLIST"
	| "HLS_LIVE_NOT_SUPPORTED"
	| "HLS_DRM_NOT_SUPPORTED"
	| "HLS_QUALITY_NOT_FOUND"
	| "HLS_KEY_FETCH_FAILED"
	| "FFMPEG_NOT_FOUND"
	| "FFMPEG_REQUIRED_FOR_DEMUXED"
	| "FFMPEG_REMUX_FAILED"
	| `HTTP_${number}`;

export interface DownloadErrorOptions {
	statusCode?: number;
	cause?: unknown;
}

export class DownloadError extends Error {
	readonly code: DownloadErrorCode;
	readonly statusCode?: number;

	constructor(code: DownloadErrorCode, message?: string, options?: DownloadErrorOptions) {
		super(message ?? code, options?.cause !== undefined ? { cause: options.cause } : undefined);
		this.name = "DownloadError";
		this.code = code;
		this.statusCode = options?.statusCode;
	}
}
