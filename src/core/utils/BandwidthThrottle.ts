import { Transform, type TransformCallback } from "node:stream";

function abortableSleep(ms: number, signal?: AbortSignal | null): Promise<void> {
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

/**
 * Simple token bucket rate limiter in bytes per second.
 * Can be shared across concurrent downloads for a global bandwidth cap.
 */
export class TokenBucket {
	private tokens: number;
	private lastRefillTime: number;
	private readonly ratePerMs: number;
	private readonly capacity: number;
	private waitChain: Promise<void> = Promise.resolve();

	constructor(bytesPerSecond: number) {
		const rate = Math.max(1, bytesPerSecond);
		this.ratePerMs = rate / 1000;
		this.capacity = Math.max(1, Math.min(rate, 64 * 1024));
		this.tokens = this.capacity;
		this.lastRefillTime = Date.now();
	}

	private refill(): void {
		const now = Date.now();
		const elapsedMs = Math.max(0, now - this.lastRefillTime);
		if (elapsedMs > 0) {
			this.tokens = Math.min(this.capacity, this.tokens + elapsedMs * this.ratePerMs);
			this.lastRefillTime = now;
		}
	}

	consume(bytes: number, signal?: AbortSignal | null): Promise<void> {
		if (bytes <= 0) {
			return Promise.resolve();
		}
		const run = this.waitChain.then(async () => {
			let remaining = bytes;
			while (remaining > 0) {
				if (signal?.aborted) {
					throw signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
				}
				this.refill();
				if (this.tokens >= 1) {
					const take = Math.min(remaining, this.tokens);
					this.tokens -= take;
					remaining -= take;
				}
				if (remaining > 0) {
					const needed = Math.min(remaining, this.capacity) - this.tokens;
					const waitMs = Math.max(1, Math.ceil(needed / this.ratePerMs));
					await abortableSleep(waitMs, signal);
				}
			}
		});
		this.waitChain = run.catch(() => {});
		return run;
	}
}

/**
 * Creates a Node.js Transform stream that throttles throughput using a `TokenBucket`.
 */
export function createThrottleStream(bucket: TokenBucket, signal?: AbortSignal | null): Transform {
	return new Transform({
		transform(chunk: Buffer | Uint8Array, _encoding: BufferEncoding, callback: TransformCallback) {
			bucket
				.consume(chunk.byteLength, signal)
				.then(() => callback(null, chunk))
				.catch((error: unknown) => callback(error instanceof Error ? error : new Error(String(error))));
		},
	});
}
