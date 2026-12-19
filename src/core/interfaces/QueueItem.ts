import type DownloadManager from "../DownloadManager";

interface QueueItem {
	queue: async.QueueObject<DownloadManager>;
	onComplete?: () => void;
}

export default QueueItem;
