enum DownloadStatus {
	QUEUED = "queued",
	DOWNLOADING = "downloading",
	PAUSED = "paused",
	COMPLETED = "completed",
	PARTIAL = "partial",
	FAILED = "failed",
	CANCELED = "canceled",
}

export type ConflictPolicy = "overwrite" | "rename" | "skip";

export default DownloadStatus;
