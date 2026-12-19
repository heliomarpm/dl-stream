import { existsSync, readFileSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Controller } from "../src/core/Controller";
import type { DownloadItem, DownloadProgress } from "../src/core/interfaces";

const TEST_DIR = "./output_tests/controller";

describe("Controller", () => {
	let controller: Controller;

	beforeEach(() => {
		controller = new Controller();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		if (existsSync(TEST_DIR)) {
			rmSync(TEST_DIR, { recursive: true, force: true });
		}
	});

	describe("downloadFile", () => {
		it("should throw FILE_NOT_FOUND when item has no fileName and URL has no file name", async () => {
			const item: DownloadItem = {
				url: "https://example.com/",
			};

			await expect(controller.downloadFile(item)).rejects.toThrow("FILE_NOT_FOUND");
		});

		it("should throw an error when fetch rejects", async () => {
			const item: DownloadItem = {
				url: "https://example.com/file.txt",
				directory: TEST_DIR,
			};

			vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Download Error"));

			await expect(controller.downloadFile(item)).rejects.toThrow("Download Error");
		});

		it("should throw on non-OK HTTP response without creating output file", async () => {
			const item: DownloadItem = {
				url: "https://example.com/missing.txt",
				directory: TEST_DIR,
				fileName: "missing.txt",
				options: { timeout: 10000 },
			};

			vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 404, statusText: "Not Found" }));

			await expect(controller.downloadFile(item)).rejects.toThrow("HTTP_404: Not Found");
			expect(existsSync(`${TEST_DIR}/missing.txt`)).toBe(false);
		});

		it("should stream response to disk and emit valid progress updates", async () => {
			const payload = new TextEncoder().encode("hello dl-stream!");
			const stream = new ReadableStream<Uint8Array>({
				start(streamController) {
					streamController.enqueue(payload.slice(0, 6));
					streamController.enqueue(payload.slice(6));
					streamController.close();
				},
			});

			const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
				new Response(stream, {
					status: 200,
					headers: { "content-length": String(payload.byteLength) },
				})
			);

			const progressEvents: DownloadProgress[] = [];
			controller.onProgress((progress) => {
				progressEvents.push({ ...progress, speed: { ...progress.speed } });
			});

			const item: DownloadItem = {
				url: "https://example.com/sample.txt",
				directory: TEST_DIR,
				fileName: "sample.txt",
				options: { headers: { "x-test": "1" }, timeout: 3000 },
			};

			await controller.downloadFile(item);

			expect(fetchSpy).toHaveBeenCalledOnce();
			expect(existsSync(`${TEST_DIR}/sample.txt`)).toBe(true);
			expect(readFileSync(`${TEST_DIR}/sample.txt`, "utf8")).toBe("hello dl-stream!");
			expect(progressEvents.length).toBeGreaterThanOrEqual(1);
			for (const event of progressEvents) {
				expect(Number.isFinite(event.speed.value)).toBe(true);
				expect(Number.isFinite(event.percentage)).toBe(true);
			}
			expect(progressEvents.at(-1)?.percentage).toBe(100);
		});
	});
});
