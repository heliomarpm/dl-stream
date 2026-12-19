import { EventEmitter } from "node:events";

import { Controller } from "./Controller";
import type { DownloadItem, DownloadProgress } from "./interfaces";
import { DownloadStatus } from "./types";
import { ConsoleLog } from "./utils";
import { TaskQueue } from "./utils/TaskQueue";

class DownloadManager {
	private events: EventEmitter;
	private queue!: TaskQueue<DownloadItem>;
	private activeAbortControllers = new Set<AbortController>();
	private status: DownloadStatus = DownloadStatus.QUEUED;
	private consoleLog: ConsoleLog;
	private displayLog: boolean;

	constructor(concurrency = 1, displayLog = false) {
		this.displayLog = displayLog;
		this.consoleLog = new ConsoleLog(displayLog);

		this.events = new EventEmitter();
		this.initializeQueue(concurrency);
	}

	private initializeQueue(concurrency: number) {
		const _concurrency = Math.max(1, concurrency);

		this.queue = new TaskQueue<DownloadItem>(this.handleDownload.bind(this), _concurrency);
		this.queue.pause();
		this.queue.drain(this.handleQueueDrain.bind(this));
		this.queue.error(this.handleQueueError.bind(this));
	}

	private async handleDownload(item: DownloadItem): Promise<void> {
		this.status = DownloadStatus.DOWNLOADING;

		const abortController = new AbortController();
		this.activeAbortControllers.add(abortController);

		const userSignal = item.options?.signal;
		const signal = userSignal ? AbortSignal.any([userSignal, abortController.signal]) : abortController.signal;

		try {
			const controller = new Controller(this.displayLog);
			controller.onProgress((progress: DownloadProgress) => {
				this.events.emit("progress", progress);
			});
			await controller.downloadFile({
				...item,
				options: { ...item.options, signal },
			});
		} catch (error: unknown) {
			if (abortController.signal.aborted) {
				return;
			}
			throw error;
		} finally {
			this.activeAbortControllers.delete(abortController);
		}
	}

	private handleQueueError(error: Error, item: DownloadItem) {
		this.consoleLog.show(`Error downloading ${item.fileName}:`, true, error.message);
		this.status = DownloadStatus.FAILED;
		this.events.emit("error", error, item);
	}

	private handleQueueDrain() {
		this.consoleLog.show(">>> All downloads completed! <<<");
		this.status = DownloadStatus.COMPLETED;
		this.events.emit("complete");
	}
	start() {
		this.status = DownloadStatus.DOWNLOADING;
		this.queue.resume();
	}

	pause() {
		this.status = DownloadStatus.PAUSED;
		this.queue.pause();
	}

	cancel() {
		this.status = DownloadStatus.CANCELED;
		this.queue.kill();
		for (const abortController of this.activeAbortControllers) {
			abortController.abort();
		}
		this.activeAbortControllers.clear();
	}

	enqueueItem(item: DownloadItem) {
		this.queue.push(item);
	}

	queueCount() {
		return this.queue.length();
	}

	queueStatus() {
		return this.status;
	}

	onProgress(callback: (progress: DownloadProgress) => void) {
		this.events.on("progress", callback);
	}

	onError(callback: (error: Error, item: DownloadItem) => void) {
		this.events.on("error", callback);
	}

	onComplete(callback: () => void) {
		this.events.on("complete", callback);
	}
}

export default DownloadManager;
