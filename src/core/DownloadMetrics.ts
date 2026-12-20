import { DownloadError } from "./errors";
import type { AggregateProgress, QueueSummary } from "./interfaces";
import { DownloadStatus } from "./types";

export function isTerminalStatus(status: DownloadStatus): boolean {
	return status === DownloadStatus.COMPLETED || status === DownloadStatus.PARTIAL || status === DownloadStatus.FAILED || status === DownloadStatus.CANCELED;
}

export function validateConcurrency(concurrency: number): number {
	if (!Number.isInteger(concurrency) || concurrency < 1) {
		throw new DownloadError("INVALID_CONCURRENCY", `Invalid concurrency: ${concurrency}`);
	}
	return concurrency;
}

export function resolveAggregateStatus(files: ReadonlyArray<{ status: DownloadStatus }>): DownloadStatus {
	if (files.some((f) => f.status === DownloadStatus.PAUSED)) {
		return DownloadStatus.PAUSED;
	}
	const hasCompleted = files.some((f) => f.status === DownloadStatus.COMPLETED);
	const hasFailed = files.some((f) => f.status === DownloadStatus.FAILED);
	const hasCanceled = files.some((f) => f.status === DownloadStatus.CANCELED);

	if (hasCompleted && (hasFailed || hasCanceled)) {
		return DownloadStatus.PARTIAL;
	}
	if (hasFailed) {
		return DownloadStatus.FAILED;
	}
	if (hasCanceled) {
		return DownloadStatus.CANCELED;
	}
	return DownloadStatus.COMPLETED;
}

export function computeQueueSummary(files: ReadonlyArray<{ status: DownloadStatus }>): QueueSummary {
	const summary: QueueSummary = {
		total: files.length,
		queued: 0,
		downloading: 0,
		paused: 0,
		completed: 0,
		failed: 0,
		canceled: 0,
	};

	for (const file of files) {
		if (file.status === DownloadStatus.QUEUED) summary.queued++;
		else if (file.status === DownloadStatus.DOWNLOADING) summary.downloading++;
		else if (file.status === DownloadStatus.PAUSED) summary.paused++;
		else if (file.status === DownloadStatus.COMPLETED) summary.completed++;
		else if (file.status === DownloadStatus.FAILED) summary.failed++;
		else if (file.status === DownloadStatus.CANCELED) summary.canceled++;
	}

	return summary;
}

export function computeAggregateProgress(files: ReadonlyArray<{ status: DownloadStatus; downloadedBytes: number; totalBytes: number }>): AggregateProgress {
	let downloadedBytes = 0;
	let totalBytes = 0;
	let completedCount = 0;

	for (const file of files) {
		downloadedBytes += file.downloadedBytes;
		totalBytes += file.totalBytes;
		if (file.status === DownloadStatus.COMPLETED) {
			completedCount++;
		}
	}

	let percentage = 0;
	if (totalBytes > 0) {
		percentage = Math.min((downloadedBytes / totalBytes) * 100, 100);
	} else if (files.length > 0) {
		percentage = (completedCount / files.length) * 100;
	}

	return { downloadedBytes, totalBytes, percentage };
}
