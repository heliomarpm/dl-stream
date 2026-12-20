import { DownloadError } from "../errors";

export type QueueWorker<T> = (item: T) => Promise<void>;

export class TaskQueue<T> {
	private items: T[] = [];
	private activeCount = 0;
	private paused = false;
	private killed = false;
	private concurrency: number;
	private readonly worker: QueueWorker<T>;
	private drainCallback?: () => void;
	private errorCallback?: (error: Error, item: T) => void;

	constructor(worker: QueueWorker<T>, concurrency = 1) {
		this.worker = worker;
		this.concurrency = this.validateConcurrency(concurrency);
	}

	private validateConcurrency(concurrency: number): number {
		if (!Number.isInteger(concurrency) || concurrency < 1) {
			throw new DownloadError("INVALID_CONCURRENCY", `Invalid concurrency: ${concurrency}`);
		}
		return concurrency;
	}

	push(item: T): void {
		this.killed = false;
		this.items.push(item);
		this.process();
	}

	unshift(item: T): void {
		this.killed = false;
		this.items.unshift(item);
		this.process();
	}

	removeWhere(predicate: (item: T) => boolean): T[] {
		const removed: T[] = [];
		const remaining: T[] = [];
		for (const item of this.items) {
			if (predicate(item)) {
				removed.push(item);
			} else {
				remaining.push(item);
			}
		}
		this.items = remaining;
		return removed;
	}

	setConcurrency(concurrency: number): void {
		this.concurrency = this.validateConcurrency(concurrency);
		this.process();
	}

	getConcurrency(): number {
		return this.concurrency;
	}

	pause(): void {
		this.paused = true;
	}

	resume(): void {
		this.killed = false;
		this.paused = false;
		this.process();
	}

	kill(): void {
		this.items = [];
		this.killed = true;
		this.paused = true;
	}

	length(): number {
		return this.items.length;
	}

	running(): number {
		return this.activeCount;
	}

	drain(callback: () => void): void {
		this.drainCallback = callback;
	}

	error(callback: (error: Error, item: T) => void): void {
		this.errorCallback = callback;
	}

	private process(): void {
		while (!this.paused && this.activeCount < this.concurrency && this.items.length > 0) {
			const item = this.items.shift();
			if (item === undefined) {
				break;
			}
			void this.runWorker(item);
		}
	}

	private async runWorker(item: T): Promise<void> {
		this.activeCount++;
		try {
			await this.worker(item);
		} catch (error: unknown) {
			const normalizedError = error instanceof Error ? error : new Error(String(error));
			this.errorCallback?.(normalizedError, item);
		} finally {
			this.activeCount--;
			if (!this.paused && this.items.length > 0) {
				this.process();
			} else if (!this.killed && !this.paused && this.activeCount === 0 && this.items.length === 0) {
				this.drainCallback?.();
			}
		}
	}
}
