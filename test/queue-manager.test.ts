import { existsSync, rmSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import DownloadManager, { type DownloadItem, type DownloadProgress, DownloadStatus, QueueManager } from "../src";

const TEST_DIR = "./output_tests/queue-manager";

function createStreamResponse(content: string): Response {
	const bytes = new TextEncoder().encode(content);
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(bytes);
			controller.close();
		},
	});
	return new Response(stream, {
		status: 200,
		headers: { "content-length": String(bytes.byteLength) },
	});
}

describe("QueueManager", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		if (existsSync(TEST_DIR)) {
			rmSync(TEST_DIR, { recursive: true, force: true });
		}
	});

	it("should enqueue DownloadManager instances and report initial QUEUED status", () => {
		const qm = new QueueManager(2);
		const dm1 = new DownloadManager(1);
		const dm2 = new DownloadManager(1);

		qm.enqueueItem(dm1);
		qm.enqueueItem(dm2);

		expect(qm.queueCount()).toBe(2);
		expect(qm.queueStatus()).toBe(DownloadStatus.QUEUED);
	});

	it("should process queued managers, forward progress, and emit complete", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => createStreamResponse(`data:${String(input)}`));

		const qm = new QueueManager(2);
		const progressEvents: DownloadProgress[] = [];
		qm.onProgress((progress) => progressEvents.push(progress));

		const dm1 = new DownloadManager(1);
		dm1.enqueueItem({ url: "https://example.com/a.txt", directory: TEST_DIR, fileName: "a.txt" });

		const dm2 = new DownloadManager(1);
		dm2.enqueueItem({ url: "https://example.com/b.txt", directory: TEST_DIR, fileName: "b.txt" });

		const completed = new Promise<void>((resolve) => {
			qm.onComplete(resolve);
		});

		qm.enqueueItem(dm1);
		qm.enqueueItem(dm2);
		qm.start();

		await completed;

		expect(qm.queueStatus()).toBe(DownloadStatus.COMPLETED);
		expect(progressEvents.length).toBeGreaterThanOrEqual(2);
		expect(existsSync(`${TEST_DIR}/a.txt`)).toBe(true);
		expect(existsSync(`${TEST_DIR}/b.txt`)).toBe(true);
	});

	it("should forward errors from managed downloads", async () => {
		vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));

		const qm = new QueueManager(1);
		const errors: Array<{ message: string; item: DownloadItem | DownloadManager }> = [];
		qm.onError((error, item) => {
			errors.push({ message: error.message, item });
		});

		const dm = new DownloadManager(1);
		dm.enqueueItem({ url: "https://example.com/fail.txt", directory: TEST_DIR, fileName: "fail.txt" });

		const completed = new Promise<void>((resolve) => {
			qm.onComplete(resolve);
		});

		qm.enqueueItem(dm);
		qm.start();

		await completed;

		expect(errors).toHaveLength(1);
		expect(errors[0].message).toBe("network down");
	});

	it("should propagate pause() and start() to active managers", async () => {
		let startedResolve!: () => void;
		const started = new Promise<void>((resolve) => {
			startedResolve = resolve;
		});

		vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
			startedResolve();
			return new Promise((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
			});
		});

		const qm = new QueueManager(1);
		const dm = new DownloadManager(1);
		const pauseSpy = vi.spyOn(dm, "pause");
		const startSpy = vi.spyOn(dm, "start");

		dm.enqueueItem({ url: "https://example.com/slow.bin", directory: TEST_DIR, fileName: "slow.bin" });
		qm.enqueueItem(dm);
		qm.start();

		await started;
		qm.pause();
		expect(qm.queueStatus()).toBe(DownloadStatus.PAUSED);
		expect(pauseSpy).toHaveBeenCalledOnce();

		qm.start();
		expect(qm.queueStatus()).toBe(DownloadStatus.DOWNLOADING);
		expect(startSpy).toHaveBeenCalledTimes(2);

		qm.cancel();
	});

	it("should cancel active and pending managers without emitting complete", async () => {
		let startedResolve!: () => void;
		const started = new Promise<void>((resolve) => {
			startedResolve = resolve;
		});

		vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
			startedResolve();
			return new Promise((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
			});
		});

		const qm = new QueueManager(1);
		const completeSpy = vi.fn();
		qm.onComplete(completeSpy);

		const dm1 = new DownloadManager(1);
		dm1.enqueueItem({ url: "https://example.com/first.bin", directory: TEST_DIR, fileName: "first.bin" });

		const dm2 = new DownloadManager(1);
		dm2.enqueueItem({ url: "https://example.com/second.bin", directory: TEST_DIR, fileName: "second.bin" });

		qm.enqueueItem(dm1);
		qm.enqueueItem(dm2);
		qm.start();

		await started;
		qm.cancel();
		await new Promise((resolve) => setTimeout(resolve, 15));

		expect(qm.queueStatus()).toBe(DownloadStatus.CANCELED);
		expect(qm.queueCount()).toBe(0);
		expect(dm1.queueStatus()).toBe(DownloadStatus.CANCELED);
		expect(completeSpy).not.toHaveBeenCalled();
	});
});
