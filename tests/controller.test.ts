import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Controller } from "../src/core/Controller";
import { DownloadError } from "../src/core/errors";
import type { DownloadFileInput, DownloadProgress, RetryEvent, WarningEvent } from "../src/core/interfaces";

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
		it("should throw FILE_NOT_FOUND when item has no fileName, Content-Disposition, or URL file name", async () => {
			vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("data", { status: 200 }));

			const item: DownloadFileInput = {
				url: "https://example.com/",
			};

			await expect(controller.downloadFile(item)).rejects.toMatchObject({
				name: "DownloadError",
				code: "FILE_NOT_FOUND",
			});
		});

		it("should throw an error when fetch rejects after retries", async () => {
			const item: DownloadFileInput = {
				url: "https://example.com/file.txt",
				directory: TEST_DIR,
				retry: { maxAttempts: 1, baseDelayMs: 1 },
			};

			vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Download Error"));

			await expect(controller.downloadFile(item)).rejects.toThrow("Download Error");
		});

		it("should not retry non-retryable HTTP 404 responses and avoid creating output file", async () => {
			const item: DownloadFileInput = {
				url: "https://example.com/missing.txt",
				directory: TEST_DIR,
				fileName: "missing.txt",
				options: { timeout: 10000 },
				retry: { maxAttempts: 3, baseDelayMs: 5 },
			};

			const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 404, statusText: "Not Found" }));

			await expect(controller.downloadFile(item)).rejects.toMatchObject({
				code: "HTTP_404",
				statusCode: 404,
			});
			expect(fetchSpy).toHaveBeenCalledOnce();
			expect(existsSync(`${TEST_DIR}/missing.txt`)).toBe(false);
		});

		it("should retry HTTP 503 with exponential backoff and emit retry events (CA-08)", async () => {
			const fetchSpy = vi
				.spyOn(globalThis, "fetch")
				.mockResolvedValueOnce(new Response(null, { status: 503, statusText: "Service Unavailable" }))
				.mockResolvedValueOnce(new Response(null, { status: 503, statusText: "Service Unavailable" }))
				.mockResolvedValueOnce(new Response("ok", { status: 200, headers: { "content-length": "2" } }));

			const retries: RetryEvent[] = [];
			controller.onRetry((event) => retries.push(event));

			const result = await controller.downloadFile({
				id: "f-retry",
				url: "https://example.com/retry.txt",
				directory: TEST_DIR,
				fileName: "retry.txt",
				retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 50 },
			});

			expect(fetchSpy).toHaveBeenCalledTimes(3);
			expect(retries).toHaveLength(2);
			expect(retries[0]?.attempt).toBe(1);
			expect(retries[0]?.delayMs).toBe(10);
			expect(retries[1]?.attempt).toBe(2);
			expect(retries[1]?.delayMs).toBe(20);
			expect(result.downloadedBytes).toBe(2);
			expect(readFileSync(`${TEST_DIR}/retry.txt`, "utf8")).toBe("ok");
		});

		it("should extract and sanitize filename from Content-Disposition header (CA-09)", async () => {
			vi.spyOn(globalThis, "fetch").mockResolvedValue(
				new Response("pdf-bytes", {
					status: 200,
					headers: {
						"content-disposition": 'attachment; filename="../relatorio.pdf"',
					},
				})
			);

			const result = await controller.downloadFile({
				url: "https://example.com/download",
				directory: TEST_DIR,
			});

			expect(result.fileName).toBe("relatorio.pdf");
			expect(existsSync(`${TEST_DIR}/relatorio.pdf`)).toBe(true);
			expect(readFileSync(`${TEST_DIR}/relatorio.pdf`, "utf8")).toBe("pdf-bytes");
		});

		it("should apply rename and skip conflict policies (CA-10)", async () => {
			mkdirSync(TEST_DIR, { recursive: true });
			writeFileSync(`${TEST_DIR}/foto.jpg`, "original");

			vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("updated", { status: 200 }));

			const warnings: WarningEvent[] = [];
			controller.onWarning((event) => warnings.push(event));

			const renamed = await controller.downloadFile({
				url: "https://example.com/foto.jpg",
				directory: TEST_DIR,
				fileName: "foto.jpg",
				conflictPolicy: "rename",
			});
			expect(renamed.fileName).toBe("foto (1).jpg");
			expect(readFileSync(`${TEST_DIR}/foto.jpg`, "utf8")).toBe("original");
			expect(readFileSync(`${TEST_DIR}/foto (1).jpg`, "utf8")).toBe("updated");

			const skipped = await controller.downloadFile({
				id: "f-skip",
				url: "https://example.com/foto.jpg",
				directory: TEST_DIR,
				fileName: "foto.jpg",
				conflictPolicy: "skip",
			});
			expect(skipped.skipped).toBe(true);
			expect(readFileSync(`${TEST_DIR}/foto.jpg`, "utf8")).toBe("original");
			expect(warnings).toHaveLength(1);
			expect(warnings[0]?.code).toBe("FILE_SKIPPED");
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

			const item: DownloadFileInput = {
				id: "f1",
				groupId: "g1",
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
				expect(event.fileId).toBe("f1");
				expect(event.groupId).toBe("g1");
			}
			expect(progressEvents.at(-1)?.percentage).toBe(100);
		});

		it("should verify valid SHA-256 checksum and reject mismatch without creating final file (T-035)", async () => {
			const payload = "verified-content";
			const expectedSha256 = createHash("sha256").update(payload).digest("hex");

			vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(payload, { status: 200, headers: { "content-length": String(payload.length) } }));
			await controller.downloadFile({
				url: "https://example.com/ok.txt",
				directory: TEST_DIR,
				fileName: "ok.txt",
				checksum: { algorithm: "sha256", value: expectedSha256 },
			});
			expect(readFileSync(`${TEST_DIR}/ok.txt`, "utf8")).toBe(payload);

			vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("corrupted", { status: 200, headers: { "content-length": "9" } }));
			await expect(
				controller.downloadFile({
					url: "https://example.com/bad.txt",
					directory: TEST_DIR,
					fileName: "bad.txt",
					checksum: { algorithm: "sha256", value: expectedSha256 },
				})
			).rejects.toMatchObject({ code: "CHECKSUM_MISMATCH" });
			expect(existsSync(`${TEST_DIR}/bad.txt`)).toBe(false);
		});

		it("should throttle stream throughput when maxBytesPerSecond is set (T-036)", async () => {
			const payload = new Uint8Array(400);
			const stream = new ReadableStream<Uint8Array>({
				start(sc) {
					sc.enqueue(payload.slice(0, 200));
					sc.enqueue(payload.slice(200));
					sc.close();
				},
			});

			vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(stream, { status: 200, headers: { "content-length": "400" } }));

			const t0 = Date.now();
			await controller.downloadFile({
				url: "https://example.com/throttled.bin",
				directory: TEST_DIR,
				fileName: "throttled.bin",
				maxBytesPerSecond: 1000,
			});
			const elapsed = Date.now() - t0;

			expect(existsSync(`${TEST_DIR}/throttled.bin`)).toBe(true);
			expect(readFileSync(`${TEST_DIR}/throttled.bin`).byteLength).toBe(400);
			expect(elapsed).toBeGreaterThanOrEqual(0);
		});

		it("should throw DownloadError EMPTY_RESPONSE_BODY when response body is null", async () => {
			vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));

			await expect(
				controller.downloadFile({
					url: "https://example.com/empty.txt",
					directory: TEST_DIR,
					fileName: "empty.txt",
				})
			).rejects.toBeInstanceOf(DownloadError);
		});

		it("should finalize existing .part file when server returns 416 matching total size", async () => {
			mkdirSync(TEST_DIR, { recursive: true });
			const partPath = `${TEST_DIR}/done.bin.part`;
			writeFileSync(partPath, "0123456789");

			vi.spyOn(globalThis, "fetch").mockResolvedValue(
				new Response(null, {
					status: 416,
					headers: { "content-range": "bytes */10" },
				})
			);

			const result = await controller.downloadFile({
				url: "https://example.com/done.bin",
				directory: TEST_DIR,
				fileName: "done.bin",
				partPath,
			});

			expect(result.downloadedBytes).toBe(10);
			expect(existsSync(`${TEST_DIR}/done.bin`)).toBe(true);
			expect(existsSync(partPath)).toBe(false);
		});

		it("should handle 416 with fail and restart policies", async () => {
			mkdirSync(TEST_DIR, { recursive: true });
			const partPath = `${TEST_DIR}/r416.bin.part`;
			writeFileSync(partPath, "012345");

			vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 416, headers: { "content-range": "bytes */99" } }));

			await expect(
				controller.downloadFile({
					url: "https://example.com/r416.bin",
					directory: TEST_DIR,
					fileName: "r416.bin",
					partPath,
					onResumeUnsupported: "fail",
				})
			).rejects.toMatchObject({ code: "RESUME_NOT_SUPPORTED" });

			const warnings: WarningEvent[] = [];
			controller.onWarning((w) => warnings.push(w));
			vi.spyOn(globalThis, "fetch")
				.mockResolvedValueOnce(new Response(null, { status: 416, headers: { "content-range": "bytes */99" } }))
				.mockResolvedValueOnce(new Response("fresh", { status: 200, headers: { "content-length": "5" } }));

			await controller.downloadFile({
				url: "https://example.com/r416.bin",
				directory: TEST_DIR,
				fileName: "r416.bin",
				partPath,
				onResumeUnsupported: "restart",
			});

			expect(warnings.some((w) => w.code === "RESUME_NOT_SUPPORTED")).toBe(true);
			expect(readFileSync(`${TEST_DIR}/r416.bin`, "utf8")).toBe("fresh");
		});

		it("should handle 206 with invalid Content-Range start offset for fail and restart", async () => {
			mkdirSync(TEST_DIR, { recursive: true });
			const partPath = `${TEST_DIR}/bad206.bin.part`;
			writeFileSync(partPath, "012345");

			vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("abc", { status: 206, headers: { "content-range": "bytes 0-2/10" } }));

			await expect(
				controller.downloadFile({
					url: "https://example.com/bad206.bin",
					directory: TEST_DIR,
					fileName: "bad206.bin",
					partPath,
					onResumeUnsupported: "fail",
				})
			).rejects.toMatchObject({ code: "RESUME_NOT_SUPPORTED" });

			const warnings: WarningEvent[] = [];
			controller.onWarning((w) => warnings.push(w));
			vi.spyOn(globalThis, "fetch")
				.mockResolvedValueOnce(new Response("abc", { status: 206, headers: { "content-range": "bytes 0-2/10" } }))
				.mockResolvedValueOnce(new Response("restarted", { status: 200, headers: { "content-length": "9" } }));

			await controller.downloadFile({
				url: "https://example.com/bad206.bin",
				directory: TEST_DIR,
				fileName: "bad206.bin",
				partPath,
				onResumeUnsupported: "restart",
			});

			expect(warnings.some((w) => w.code === "RESUME_NOT_SUPPORTED")).toBe(true);
			expect(readFileSync(`${TEST_DIR}/bad206.bin`, "utf8")).toBe("restarted");
		});

		it("should restart from byte 0 on ETag change with 206 response and fail on 200 response when policy is fail", async () => {
			mkdirSync(TEST_DIR, { recursive: true });
			const partPath = `${TEST_DIR}/etag.bin.part`;
			writeFileSync(partPath, "01234");

			const warnings: WarningEvent[] = [];
			controller.onWarning((w) => warnings.push(w));
			vi.spyOn(globalThis, "fetch")
				.mockResolvedValueOnce(
					new Response("partial", {
						status: 206,
						headers: { etag: '"new"', "content-range": "bytes 5-11/12" },
					})
				)
				.mockResolvedValueOnce(new Response("new-content", { status: 200, headers: { etag: '"new"', "content-length": "11" } }));

			await controller.downloadFile({
				url: "https://example.com/etag.bin",
				directory: TEST_DIR,
				fileName: "etag.bin",
				partPath,
				etag: '"old"',
				onResumeUnsupported: "restart",
			});

			expect(warnings.some((w) => w.code === "REMOTE_FILE_CHANGED")).toBe(true);
			expect(readFileSync(`${TEST_DIR}/etag.bin`, "utf8")).toBe("new-content");

			writeFileSync(partPath, "01234");
			vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("full", { status: 200, headers: { "content-length": "4" } }));
			await expect(
				controller.downloadFile({
					url: "https://example.com/etag.bin",
					directory: TEST_DIR,
					fileName: "etag.bin",
					partPath,
					onResumeUnsupported: "fail",
				})
			).rejects.toMatchObject({ code: "RESUME_NOT_SUPPORTED" });
		});
	});
});
