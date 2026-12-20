import { DownloadError, type DownloadErrorCode } from "../errors";
import type { RetryOptions } from "../interfaces";

export const DEFAULT_RETRY_OPTIONS: Required<RetryOptions> = {
	maxAttempts: 3,
	baseDelayMs: 500,
	maxDelayMs: 15000,
	retryableStatusCodes: [408, 429, 500, 502, 503, 504],
};

export function resolveRetryOptions(retry?: RetryOptions): Required<RetryOptions> {
	return {
		maxAttempts: Math.max(1, retry?.maxAttempts ?? DEFAULT_RETRY_OPTIONS.maxAttempts),
		baseDelayMs: Math.max(0, retry?.baseDelayMs ?? DEFAULT_RETRY_OPTIONS.baseDelayMs),
		maxDelayMs: Math.max(0, retry?.maxDelayMs ?? DEFAULT_RETRY_OPTIONS.maxDelayMs),
		retryableStatusCodes: retry?.retryableStatusCodes ?? DEFAULT_RETRY_OPTIONS.retryableStatusCodes,
	};
}

export function abortableDelay(ms: number, signal?: AbortSignal | null): Promise<void> {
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

export function toHeaderRecord(headers?: RequestInit["headers"]): Record<string, string> {
	const record: Record<string, string> = {};
	if (!headers) {
		return record;
	}
	if (headers instanceof Headers) {
		headers.forEach((value, key) => {
			record[key] = value;
		});
	} else if (Array.isArray(headers)) {
		for (const [key, value] of headers) {
			record[key] = String(value);
		}
	} else {
		for (const [key, value] of Object.entries(headers)) {
			record[key] = String(value);
		}
	}
	return record;
}

export async function cancelBodySafely(body: ReadableStream<Uint8Array> | null): Promise<void> {
	if (!body) {
		return;
	}
	try {
		await body.cancel();
	} catch {
		// Ignore cancellation errors on unused response bodies
	}
}

export function createHttpError(response: Response, fallbackMessage = "Request failed"): DownloadError {
	return new DownloadError(`HTTP_${response.status}` as DownloadErrorCode, `HTTP_${response.status}: ${response.statusText || fallbackMessage}`, {
		statusCode: response.status,
	});
}
