import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DownloadManager, { type DownloadItem, DownloadStatus } from "../src";
import { images } from "./images";

describe("DownloadManager", () => {
	let dm: DownloadManager;

	beforeEach(() => {
		dm = new DownloadManager(3);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("should enqueue an item correctly", () => {
		const item: DownloadItem = {
			url: images[0],
			directory: "./output_tests/downloads",
			fileName: "image0.jpg",
		};

		dm.enqueueItem(item);

		expect(dm.queueCount()).toBe(1);
		expect(dm.queueStatus()).toBe(DownloadStatus.QUEUED);
	});

	it("should start the download queue correctly", () => {
		dm.start();
		expect(dm.queueStatus()).toBe(DownloadStatus.DOWNLOADING);
	});

	it("should pause the download queue correctly", () => {
		dm.pause();
		expect(dm.queueStatus()).toBe(DownloadStatus.PAUSED);
	});

	it("should cancel the download queue correctly", () => {
		dm.cancel();
		expect(dm.queueStatus()).toBe(DownloadStatus.CANCELED);
	});

	it("should add a download item to the queue when enqueueItem method is called", () => {
		// Act! Call the enqueueItem method
		dm.enqueueItem({ url: "https://example.com/file1", directory: "./downloads", fileName: "file1.txt" });

		// Assert! Check if the queue count is 1
		expect(dm.queueCount()).toBe(1);
	});

	it("should add an item to the download queue when enqueueItem method is called", () => {
		// Arrange
		const item = { url: "https://example.com/file2", directory: "./downloads" };

		// Act
		dm.enqueueItem(item);

		// Assert
		expect(dm.queueCount()).toBe(1);
	});

	// Tests that the queueCount method returns the correct number of items in the download queue
	it("should return the correct number of items in the download queue when queueCount method is called", () => {
		// Arrange
		const item1 = { url: "https://example.com/file1", directory: "./downloads", fileName: "file1.txt" };
		const item2 = { url: "https://example.com/file2", directory: "./downloads", fileName: "file2.txt" };

		// Act
		dm.enqueueItem(item1);
		dm.enqueueItem(item2);

		// Assert
		expect(dm.queueCount()).toBe(2);
	});

	it("should throw an error when the callback function throws an error", () => {
		const callback = vi.fn(() => {
			throw new Error("Callback error");
		});

		dm.onComplete(callback);
		dm.start();

		expect(callback).toThrow("Callback error");
	});

	it("should cancel the download successfully", () => {
		// Create a mock task
		const task: DownloadItem = {
			url: images[2],
			directory: "./output_tests/downloads/items",
			fileName: "",
		};

		dm.enqueueItem(task);
		expect(dm.queueCount()).toBeGreaterThanOrEqual(1);

		dm.cancel();
		expect(dm.queueCount()).toBe(0);
	});

	it("should cancel the download tasks when cancel() is called", () => {
		// Given
		const queueKillSpy = vi.spyOn(dm["queue"], "kill");

		// When
		dm.cancel();

		// Then
		expect(queueKillSpy).toHaveBeenCalled();
	});

	it("should resume the paused download tasks when resume() is called", () => {
		// Given
		const queueResumeSpy = vi.spyOn(dm["queue"], "resume");

		// When
		dm.start();

		// Then
		expect(queueResumeSpy).toHaveBeenCalled();
	});

	it("should pause the download tasks when pause() is called", () => {
		// Given
		const queuePauseSpy = vi.spyOn(dm["queue"], "pause");

		// When
		dm.pause();

		// Then
		expect(queuePauseSpy).toHaveBeenCalled();
	});

	it("should abort in-flight downloads without emitting error or complete when cancel() is called", async () => {
		let receivedSignal: AbortSignal | undefined;
		let signalStarted!: () => void;
		const startedPromise = new Promise<void>((resolve) => {
			signalStarted = resolve;
		});

		vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
			receivedSignal = init?.signal ?? undefined;
			signalStarted();
			return new Promise((_resolve, reject) => {
				receivedSignal?.addEventListener("abort", () => {
					reject(new DOMException("Aborted", "AbortError"));
				});
			});
		});

		const errorSpy = vi.fn();
		const completeSpy = vi.fn();
		dm.onError(errorSpy);
		dm.onComplete(completeSpy);

		dm.enqueueItem({
			url: "https://example.com/large-file.bin",
			directory: "./output_tests/downloads",
			fileName: "large-file.bin",
		});

		dm.start();
		await startedPromise;

		dm.cancel();
		await new Promise((resolve) => setTimeout(resolve, 10));

		expect(receivedSignal?.aborted).toBe(true);
		expect(dm.queueStatus()).toBe(DownloadStatus.CANCELED);
		expect(errorSpy).not.toHaveBeenCalled();
		expect(completeSpy).not.toHaveBeenCalled();
	});

	// it('should start, pause and resume the onComplete download successfully', async () => {
	//     const task: DownloadItem = { url: images[1], directory: './downloads', fileName: 'image-0.jpg' };

	//     dm.enqueueItem(task);
	//     dm.start();
	//     expect(dm.queueStatus()).toBe(DownloadStatus.DOWNLOADING);

	//     dm.pause();
	//     expect(dm.queueStatus()).toBe(DownloadStatus.PAUSED);

	//     dm.start();
	//     expect(dm.queueStatus()).toBe(DownloadStatus.DOWNLOADING);

	//     dm.onComplete(() => {
	//         expect(dm.queueStatus()).toBe(DownloadStatus.COMPLETED);
	//     })
	// });
});
