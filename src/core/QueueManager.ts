import { EventEmitter } from "node:events";
import async from "async";

import type DownloadManager from "./DownloadManager";
import type { DownloadItem, DownloadProgress } from "./interfaces";
import { DownloadStatus } from "./types";

class QueueManager extends EventEmitter {
	private queue!: async.QueueObject<DownloadManager>;
	private status: DownloadStatus = DownloadStatus.QUEUED;

	constructor(concurrency = 1) {
		super();

		this.initializeQueue(concurrency);
	}

	private initializeQueue(concurrency: number) {
		const _concurrency = Math.max(1, concurrency);

		this.queue = async.queue(this.handleDownload.bind(this), _concurrency);
		this.queue.pause();
		this.queue.drain(this.handleQueueDrain.bind(this));
		this.queue.error(this.handleQueueError.bind(this));
	}

	private async handleDownload(item: DownloadManager, callback: (error?: unknown | null, item?: DownloadManager) => void) {
		try {
			item.start();
			item.onComplete(() => {
				callback();
			});
		} catch (error) {
			callback(error, item);
		}
	}

	private handleQueueError(error: Error, item: DownloadManager) {
		this.consoleLog(`Error downloading ${item}:`, true, error.message);
		this.status = DownloadStatus.FAILED;
		this.emit("error", error, item);
	}

	private handleQueueDrain() {
		this.consoleLog(">>> All downloads completed! <<<");
		this.status = DownloadStatus.COMPLETED;
		this.emit("complete");
	}

	private consoleLog(message?: unknown, logError = false, ...optionalParams: unknown[]) {
		// if (!this._displayLog) return;

		if (logError) {
			console.error(message, optionalParams);
		} else {
			console.log(message, optionalParams);
		}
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
	}

	enqueueItem(item: DownloadManager) {
		this.queue.push(item);
	}

	queueCount() {
		return this.queue.length();
	}

	queueStatus() {
		return this.status;
	}

	onProgress(callback: (progress: DownloadProgress) => void) {
		this.on("progress", callback);
	}

	onError(callback: (error: Error, item: DownloadItem) => void) {
		this.on("error", callback);
	}

	onComplete(callback: () => void) {
		this.on("complete", callback);
	}
}

// import { QueueItem } from './interfaces';

// class QueueManager extends EventEmitter {
//     private queueList: QueueItem[] = [];

//     enqueueQueue(queue: async.QueueObject<any>, onComplete?: () => void) {
//         const queueItem: QueueItem = { queue, onComplete };
//         this.queueList.push(queueItem);
//         queue.drain(this.handleQueueComplete.bind(this, queueItem));
//     }

//     start() {
//         this.queueList.forEach(queueItem => {
//             queueItem.queue.resume();
//         });
//     }

//     private handleQueueComplete(queueItem: QueueItem) {
//         const index = this.queueList.indexOf(queueItem);
//         if (index !== -1) {
//             this.queueList.splice(index, 1);
//             if (queueItem.onComplete) {
//                 queueItem.onComplete();
//             }
//         }
//         if (this.queueList.length === 0) {
//             this.emit('complete');
//         }
//     }

//     onComplete(callback: () => void) {
//         this.on('complete', callback);
//     }
// }

// export { QueueManager };
