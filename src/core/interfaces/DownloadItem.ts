export interface DownloadRequestOptions extends RequestInit {
	/** Request timeout in milliseconds. Defaults to 5000ms. */
	timeout?: number;
}

interface DownloadItem {
	url: string;
	directory?: string;
	fileName?: string;
	options?: DownloadRequestOptions;
}

export default DownloadItem;
