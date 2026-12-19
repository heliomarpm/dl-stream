import type { AxiosRequestConfig } from "axios";

interface DownloadItem {
	url: string;
	directory?: string;
	fileName?: string;
	options?: AxiosRequestConfig;
}

export default DownloadItem;
