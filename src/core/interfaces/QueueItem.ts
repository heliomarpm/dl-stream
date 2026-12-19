import type DownloadManager from "../DownloadManager";
import type { TaskQueue } from "../utils/TaskQueue";

interface QueueItem {
	queue: TaskQueue<DownloadManager>;
	onComplete?: () => void;
}

export default QueueItem;
