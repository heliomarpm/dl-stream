interface DownloadProgress {
	fileId?: string;
	groupId?: string;
	fullDirectory: string;
	fileName: string;
	percentage: number;
	downloadedBytes: number;
	totalBytes: number;
	speed: { value: number; unit: string };
}

export default DownloadProgress;
