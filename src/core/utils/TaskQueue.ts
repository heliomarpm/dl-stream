export type QueueWorker<T> = (item: T) => Promise<void>;

export class TaskQueue<T> {
	private items: T[] = [];
	private activeCount = 0;
	private paused = false;
	private killed = false;
	private readonly concurrency: number;
	private readonly worker: QueueWorker<T>;
	private drainCallback?: () => void;
	private errorCallback?: (error: Error, item: T) => void;

	constructor(worker: QueueWorker<T>, concurrency = 1) {
		this.worker = worker;
		this.concurrency = Math.max(1, concurrency);
	}

	push(item: T): void {
		this.killed = false;
		this.items.push(item);
		this.process();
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
			} else if (!this.killed && this.activeCount === 0 && this.items.length === 0) {
				this.drainCallback?.();
			}
		}
	}
}
