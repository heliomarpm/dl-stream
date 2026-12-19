import { EventEmitter } from "node:events";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import type { DownloadItem, DownloadProgress } from "./interfaces";
import { ConsoleLog, FileHelper, SpeedFormatter } from "./utils";

/** @internal */
const DEFAULT_TIMEOUT_MS = 5000;

class Controller {
	private events: EventEmitter;
	private consoleLog: ConsoleLog;

	/**
	 * Initializes the `Controller` instance with an optional flag to enable logging.
	 * @param displayLog Flag indicating whether to display log messages. Default is false.
	 */
	constructor(displayLog = false) {
		this.consoleLog = new ConsoleLog(displayLog);
		this.events = new EventEmitter();
	}

	/**
	 * Emits the progress event with the given progress object.
	 * @param progress The progress object to emit.
	 */
	private emitProgress(progress: DownloadProgress) {
		this.events.emit("progress", progress);
	}

	/**
	 * Ensures that the directory and file exist in the given DownloadItem.
	 * @param item The DownloadItem object.
	 * @returns The updated DownloadItem object with resolved fileName and directory.
	 * @throws Error if the file name is not found.
	 */
	private async ensureDirFile(item: DownloadItem): Promise<DownloadItem & { fileName: string; directory: string }> {
		const { fileName, directory } = item;

		const resolvedFileName = fileName || FileHelper.getFileName(item.url);
		const resolvedDirectory = directory || "./downloads";

		if (!resolvedFileName) {
			throw new Error("FILE_NOT_FOUND");
		}

		item.fileName = resolvedFileName;
		item.directory = resolvedDirectory;

		await FileHelper.ensureDir(resolvedDirectory);
		return { ...item, fileName: resolvedFileName, directory: resolvedDirectory };
	}

	/**
	 * Builds the combined AbortSignal from an optional user signal and timeout.
	 */
	private buildSignal(userSignal?: AbortSignal | null, timeout = DEFAULT_TIMEOUT_MS): AbortSignal | undefined {
		const timeoutSignal = timeout > 0 ? AbortSignal.timeout(timeout) : undefined;

		if (userSignal && timeoutSignal) {
			return AbortSignal.any([userSignal, timeoutSignal]);
		}

		return userSignal ?? timeoutSignal;
	}

	/**
	 * Downloads a file from the given URL specified in the DownloadItem object.
	 * @param item The DownloadItem object.
	 * @returns A promise that resolves when the file has been fully written to disk.
	 * @throws Error if an error occurs during the download or write stream.
	 */
	async downloadFile(item: DownloadItem): Promise<void> {
		const _item = await this.ensureDirFile(item);

		const progress: DownloadProgress = {
			fullDirectory: `${_item.directory}/${_item.fileName}`,
			fileName: _item.fileName,
			percentage: 0,
			speed: { value: 0, unit: "" },
		};

		const { timeout = DEFAULT_TIMEOUT_MS, signal: userSignal, ...fetchInit } = _item.options ?? {};
		const signal = this.buildSignal(userSignal, timeout);

		const response = await fetch(_item.url, { ...fetchInit, signal });

		if (!response.ok) {
			throw new Error(`HTTP_${response.status}: ${response.statusText || "Request failed"}`);
		}

		if (!response.body) {
			throw new Error("EMPTY_RESPONSE_BODY");
		}

		const contentLengthHeader = response.headers.get("content-length");
		const totalBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;

		const writerStream = createWriteStream(progress.fullDirectory);
		const readable = Readable.fromWeb(response.body as NodeReadableStream);

		let downloadedBytes = 0;
		const startTime = Date.now();

		readable.on("data", (chunk: Buffer | Uint8Array) => {
			downloadedBytes += chunk.length;
			const elapsedSeconds = Math.max((Date.now() - startTime) / 1000, 0.001);
			progress.speed = SpeedFormatter.formatUnit(downloadedBytes / elapsedSeconds);
			progress.percentage = totalBytes > 0 ? Math.min((downloadedBytes / totalBytes) * 100, 100) : 0;

			this.emitProgress(progress);
		});

		await pipeline(readable, writerStream);
		this.consoleLog.show(`Download of ${_item.fileName} completed`);
	}

	onProgress(callback: (progress: DownloadProgress) => void) {
		this.events.on("progress", callback);
	}
}

export { Controller };
