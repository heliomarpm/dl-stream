export type DownloadErrorCode =
	| "DUPLICATE_ID"
	| "ITEM_NOT_FOUND"
	| "INVALID_CONCURRENCY"
	| "FILE_NOT_FOUND"
	| "EMPTY_RESPONSE_BODY"
	| "RESUME_NOT_SUPPORTED"
	| "REMOTE_FILE_CHANGED"
	| "STATE_STORE_CORRUPTED"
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
