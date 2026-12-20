import { EventEmitter } from "node:events";

import type DownloadManager from "./DownloadManager";
import type { DownloadItem, DownloadProgress } from "./interfaces";
import { DownloadStatus } from "./types";
import { ConsoleLog } from "./utils";
import { TaskQueue } from "./utils/TaskQueue";

/**
 * Coordinates multiple `DownloadManager` queues with a configurable concurrency limit.
 */
class QueueManager {
	private events: EventEmitter;
	private queue!: TaskQueue<DownloadManager>;
	private activeManagers = new Set<DownloadManager>();
	private cancelResolvers = new Set<() => void>();
	private status: DownloadStatus = DownloadStatus.QUEUED;
	private consoleLog: ConsoleLog;

	/**
	 * Initializes a new `QueueManager` instance.
	 * @param concurrency Maximum number of `DownloadManager` queues running concurrently. Defaults to 1.
	 * @param displayLog Flag indicating whether to display log messages. Defaults to false.
	 */
	constructor(concurrency = 1, displayLog = false) {
		this.events = new EventEmitter();
		this.consoleLog = new ConsoleLog(displayLog);
		this.initializeQueue(concurrency);
	}

	private initializeQueue(concurrency: number) {
		const _concurrency = Math.max(1, concurrency);

		this.queue = new TaskQueue<DownloadManager>(this.handleDownload.bind(this), _concurrency);
		this.queue.pause();
		this.queue.drain(this.handleQueueDrain.bind(this));
		this.queue.error(this.handleQueueError.bind(this));
	}

	private handleDownload(manager: DownloadManager): Promise<void> {
		this.activeManagers.add(manager);

		manager.onProgress((progress: DownloadProgress) => {
			this.events.emit("progress", progress);
		});

		manager.onError((error: Error, item: DownloadItem) => {
			this.consoleLog.show(`Error downloading ${item.fileName}:`, true, error.message);
			this.status = DownloadStatus.FAILED;
			if (this.events.listenerCount("error") > 0) {
				this.events.emit("error", error, item);
			}
		});

		return new Promise<void>((resolve) => {
			const finish = () => {
				this.activeManagers.delete(manager);
				this.cancelResolvers.delete(finish);
				resolve();
			};

			this.cancelResolvers.add(finish);
			manager.onComplete(finish);
			manager.start();
		});
	}

	private handleQueueError(error: Error, item: DownloadManager) {
		this.consoleLog.show("Error in queued DownloadManager:", true, error.message);
		this.status = DownloadStatus.FAILED;
		if (this.events.listenerCount("error") > 0) {
			this.events.emit("error", error, item);
		}
	}

	private handleQueueDrain() {
		this.consoleLog.show(">>> All queued managers completed! <<<");
		this.status = DownloadStatus.COMPLETED;
		this.events.emit("complete");
	}

	/** Starts or resumes dispatching queued `DownloadManager` instances. */
	start() {
		this.status = DownloadStatus.DOWNLOADING;
		for (const manager of this.activeManagers) {
			manager.start();
		}
		this.queue.resume();
	}

	/** Pauses dispatching new managers and pauses currently active ones. */
	pause() {
		this.status = DownloadStatus.PAUSED;
		this.queue.pause();
		for (const manager of this.activeManagers) {
			manager.pause();
		}
	}

	/** Clears pending managers and cancels all currently active ones. */
	cancel() {
		this.status = DownloadStatus.CANCELED;
		this.queue.kill();
		for (const manager of this.activeManagers) {
			manager.cancel();
		}
		this.activeManagers.clear();
		for (const resolve of this.cancelResolvers) {
			resolve();
		}
		this.cancelResolvers.clear();
	}

	/** Adds a `DownloadManager` instance to the queue. */
	enqueueItem(item: DownloadManager) {
		this.queue.push(item);
	}

	/** Returns the number of pending `DownloadManager` instances waiting to start. */
	queueCount() {
		return this.queue.length();
	}

	/** Returns the current status of the queue manager. */
	queueStatus() {
		return this.status;
	}

	/** Registers a listener invoked on download progress updates from any managed queue. */
	onProgress(callback: (progress: DownloadProgress) => void) {
		this.events.on("progress", callback);
	}

	/** Registers a listener invoked when a managed download fails. */
	onError(callback: (error: Error, item: DownloadItem | DownloadManager) => void) {
		this.events.on("error", callback);
	}

	/** Registers a listener invoked when all queued managers have completed. */
	onComplete(callback: () => void) {
		this.events.on("complete", callback);
	}
}

export { QueueManager };
