/** biome-ignore-all lint/suspicious/noConsole: console methods are intentionally spied on in unit tests */
import fs from "node:fs";
import path from "node:path";
import util from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeAggregateProgress, computeQueueSummary, isTerminalStatus, resolveAggregateStatus, validateConcurrency } from "../src/core/DownloadMetrics";
import { DownloadError } from "../src/core/errors";
import { sanitizePersistedOptions } from "../src/core/persistence";
import { DownloadStatus } from "../src/core/types";
import { ConsoleLog, createThrottleStream, FileHelper, SpeedFormatter, TokenBucket } from "../src/core/utils";
import { abortableDelay, cancelBodySafely, createHttpError, resolveRetryOptions, toHeaderRecord } from "../src/core/utils/HttpUtils";

const CONFLICT_DIR = "./output_tests/utils-conflict";

describe("Utils", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		if (fs.existsSync(CONFLICT_DIR)) {
			fs.rmSync(CONFLICT_DIR, { recursive: true, force: true });
		}
	});

	describe("SpeedFormatter", () => {
		it('should return { value: 0, unit: "B/s" } when formatting 0 bytes', () => {
			expect(SpeedFormatter.formatUnit(0)).toEqual({ value: 0, unit: "B/s" });
		});

		it('should return { value: 1023, unit: "B/s" } when formatting 1023 bytes', () => {
			expect(SpeedFormatter.formatUnit(1023)).toEqual({ value: 1023, unit: "B/s" });
		});

		it('should return { value: 1, unit: "KB/s" } when formatting 1 kilobyte', () => {
			expect(SpeedFormatter.formatUnit(1024)).toEqual({ value: 1, unit: "KB/s" });
		});

		it("should format Number.MAX_SAFE_INTEGER bytes as GB/s", () => {
			const speed = Math.floor(Number.MAX_SAFE_INTEGER) / 1024 ** 3;
			expect(SpeedFormatter.formatUnit(Number.MAX_SAFE_INTEGER)).toEqual({
				value: Number(speed.toFixed(2)),
				unit: "GB/s",
			});
		});

		it('should return { value: Number.MIN_SAFE_INTEGER, unit: "B/s" } when formatting Number.MIN_SAFE_INTEGER bytes', () => {
			expect(SpeedFormatter.formatUnit(Number.MIN_SAFE_INTEGER)).toEqual({ value: Number.MIN_SAFE_INTEGER, unit: "B/s" });
		});
	});

	describe("FileHelper", () => {
		const statPromisify = util.promisify(fs.stat);

		describe("ensureDir", () => {
			it("should resolve when directory already exists", async () => {
				const directory = "output_tests/path/to/directory";
				vi.spyOn(fs, "stat").mockImplementation(((_path, callback) => {
					(callback as (err: NodeJS.ErrnoException | null, stats: fs.Stats) => void)(null, {} as fs.Stats);
				}) as typeof fs.stat);

				await expect(FileHelper.ensureDir(directory)).resolves.toBeUndefined();
			});

			it("should ensure that a directory exists", async () => {
				const directory = "./output_tests/ensure_directory";
				if (fs.existsSync(directory)) {
					fs.rmSync(directory, { recursive: true });
				}

				await FileHelper.ensureDir(directory);
				expect(fs.existsSync(directory)).toBe(true);
			});

			it("should create missing directory and verify with stat", async () => {
				const directory = "output_tests/test-directory";
				try {
					await statPromisify(directory);
					await fs.promises.rmdir(directory);
				} catch {
					// Directory doesn't exist, continue
				}

				await FileHelper.ensureDir(directory);
				const stats = await statPromisify(directory);
				expect(stats.isDirectory()).toBe(true);
			});

			it("should throw an error if unable to ensure directory", async () => {
				const directory = "/invalid_directory";
				const permissionError = Object.assign(new Error("Permission denied"), { code: "EACCES" });
				vi.spyOn(fs, "stat").mockImplementation(((_path, callback) => {
					(callback as (err: NodeJS.ErrnoException | null, stats: fs.Stats) => void)(permissionError, {} as fs.Stats);
				}) as typeof fs.stat);

				await expect(FileHelper.ensureDir(directory)).rejects.toThrow("Permission denied");
			});
		});

		describe("getFileName", () => {
			it("should extract the file name from a URL", () => {
				expect(FileHelper.getFileName("https://example.com/path/to/file.txt")).toBe("file.txt");
			});

			it("should return undefined when URL does not contain file name", () => {
				expect(FileHelper.getFileName("https://example.com/path/to/")).toBeUndefined();
			});

			it("should handle URLs with query parameters", () => {
				expect(FileHelper.getFileName("https://example.com/path/to/file.txt?version=1")).toBe("file.txt");
			});
		});

		describe("sanitizeFileName & getFileNameFromContentDisposition (CA-09)", () => {
			it("should sanitize path traversal sequences and control characters", () => {
				expect(FileHelper.sanitizeFileName("../../etc/passwd")).toBe("passwd");
				expect(FileHelper.sanitizeFileName("..\\folder\\report.pdf\u0000")).toBe("report.pdf");
				expect(FileHelper.sanitizeFileName("..")).toBeUndefined();
				expect(FileHelper.sanitizeFileName("")).toBeUndefined();
			});

			it("should parse filename* (UTF-8) with priority over filename", () => {
				const header = `attachment; filename="fallback.pdf"; filename*=UTF-8''relat%C3%B3rio%20final.pdf`;
				expect(FileHelper.getFileNameFromContentDisposition(header)).toBe("relatório final.pdf");
			});

			it("should parse quoted filename and prevent path traversal", () => {
				const header = 'attachment; filename="../relatorio.pdf"';
				expect(FileHelper.getFileNameFromContentDisposition(header)).toBe("relatorio.pdf");
			});

			it("should return undefined when header is empty or missing filename", () => {
				expect(FileHelper.getFileNameFromContentDisposition(null)).toBeUndefined();
				expect(FileHelper.getFileNameFromContentDisposition("inline")).toBeUndefined();
			});
		});

		describe("resolveConflictPath (CA-10)", () => {
			it("should handle overwrite, skip and rename policies", async () => {
				fs.mkdirSync(CONFLICT_DIR, { recursive: true });
				const existing = path.join(CONFLICT_DIR, "foto.jpg");
				fs.writeFileSync(existing, "old");

				const overwrite = await FileHelper.resolveConflictPath(CONFLICT_DIR, "foto.jpg", "overwrite");
				expect(overwrite).toEqual({ fullPath: existing, fileName: "foto.jpg", skipped: false });

				const skip = await FileHelper.resolveConflictPath(CONFLICT_DIR, "foto.jpg", "skip");
				expect(skip).toEqual({ fullPath: existing, fileName: "foto.jpg", skipped: true });

				const rename1 = await FileHelper.resolveConflictPath(CONFLICT_DIR, "foto.jpg", "rename");
				expect(rename1).toEqual({ fullPath: path.join(CONFLICT_DIR, "foto (1).jpg"), fileName: "foto (1).jpg", skipped: false });

				fs.writeFileSync(rename1.fullPath, "second");
				const rename2 = await FileHelper.resolveConflictPath(CONFLICT_DIR, "foto.jpg", "rename");
				expect(rename2).toEqual({ fullPath: path.join(CONFLICT_DIR, "foto (2).jpg"), fileName: "foto (2).jpg", skipped: false });
			});
		});
	});

	describe("ConsoleLog", () => {
		describe("show", () => {
			let consoleLog: ConsoleLog;

			beforeEach(() => {
				consoleLog = new ConsoleLog(true);
				vi.spyOn(console, "log").mockImplementation(() => {});
				vi.spyOn(console, "error").mockImplementation(() => {});
			});

			afterEach(() => {
				vi.restoreAllMocks();
			});

			it("should log a message to console if logging is enabled", () => {
				consoleLog.show("Test message");
				expect(console.log).toHaveBeenCalledWith("Test message");
			});

			it("should log an error message to console if isError is true", () => {
				consoleLog.show("Error message", true);
				expect(console.error).toHaveBeenCalledWith("Error message");
			});

			it("should not log if logging is disabled", () => {
				const disabledConsoleLog = new ConsoleLog(false);
				disabledConsoleLog.show("Test message");
				disabledConsoleLog.show("Error message", true);
				expect(console.log).not.toHaveBeenCalled();
				expect(console.error).not.toHaveBeenCalled();
			});

			it("should log with optional parameters", () => {
				consoleLog.show("Test message", false, "param1", "param2");
				expect(console.log).toHaveBeenCalledWith("Test message", "param1", "param2");
			});

			it("should log an error with optional parameters", () => {
				consoleLog.show("Error message", true, "param1", "param2");
				expect(console.error).toHaveBeenCalledWith("Error message", "param1", "param2");
			});
		});
	});

	describe("TokenBucket & createThrottleStream", () => {
		it("should resolve immediately for zero or negative byte consumption", async () => {
			const bucket = new TokenBucket(100);
			await expect(bucket.consume(0)).resolves.toBeUndefined();
			await expect(bucket.consume(-10)).resolves.toBeUndefined();
		});

		it("should reject immediately when AbortSignal is already aborted", async () => {
			const bucket = new TokenBucket(100);
			const controller = new AbortController();
			controller.abort(new Error("pre-aborted"));
			await expect(bucket.consume(50, controller.signal)).rejects.toThrow("pre-aborted");
		});

		it("should throttle consumption exceeding bucket capacity and support mid-wait abort", async () => {
			const bucket = new TokenBucket(500);
			await bucket.consume(500);

			const controller = new AbortController();
			const pending = bucket.consume(500, controller.signal);
			setTimeout(() => controller.abort(new Error("aborted-mid-wait")), 15);
			await expect(pending).rejects.toThrow("aborted-mid-wait");
		});

		it("should forward chunks through createThrottleStream and propagate errors", async () => {
			const bucket = new TokenBucket(10000);
			const stream = createThrottleStream(bucket);
			const chunks: Buffer[] = [];
			stream.on("data", (chunk: Buffer) => chunks.push(chunk));

			await new Promise<void>((resolve, reject) => {
				stream.on("end", resolve);
				stream.on("error", reject);
				stream.write(Buffer.from("abc"));
				stream.end(Buffer.from("def"));
			});

			expect(Buffer.concat(chunks).toString("utf8")).toBe("abcdef");

			const abortController = new AbortController();
			abortController.abort(new Error("stream-abort"));
			const abortedStream = createThrottleStream(bucket, abortController.signal);
			await expect(
				new Promise<void>((resolve, reject) => {
					abortedStream.on("error", reject);
					abortedStream.on("end", resolve);
					abortedStream.end(Buffer.from("x"));
				})
			).rejects.toThrow("stream-abort");
		});
	});

	describe("HttpUtils", () => {
		it("should resolve immediately for delay <= 0 and reject when pre-aborted or aborted mid-delay", async () => {
			await expect(abortableDelay(0)).resolves.toBeUndefined();

			const preAborted = new AbortController();
			preAborted.abort(new Error("already-aborted"));
			await expect(abortableDelay(100, preAborted.signal)).rejects.toThrow("already-aborted");

			const midAbort = new AbortController();
			const promise = abortableDelay(200, midAbort.signal);
			setTimeout(() => midAbort.abort(new Error("cancelled-delay")), 10);
			await expect(promise).rejects.toThrow("cancelled-delay");
		});

		it("should convert Headers, tuple arrays, plain objects, and undefined via toHeaderRecord", () => {
			expect(toHeaderRecord(undefined)).toEqual({});
			expect(toHeaderRecord(new Headers({ "X-A": "1" }))).toEqual({ "x-a": "1" });
			expect(toHeaderRecord([["X-B", "2"]])).toEqual({ "X-B": "2" });
			expect(toHeaderRecord({ "X-C": "3" })).toEqual({ "X-C": "3" });
		});

		it("should safely ignore null bodies and cancel errors in cancelBodySafely", async () => {
			await expect(cancelBodySafely(null)).resolves.toBeUndefined();
			const fakeBody = {
				cancel: vi.fn().mockRejectedValue(new Error("cancel failed")),
			} as unknown as ReadableStream<Uint8Array>;
			await expect(cancelBodySafely(fakeBody)).resolves.toBeUndefined();
			expect(fakeBody.cancel).toHaveBeenCalledOnce();
		});

		it("should build DownloadError with createHttpError and default RetryOptions", () => {
			const err = createHttpError(new Response(null, { status: 502, statusText: "" }));
			expect(err.code).toBe("HTTP_502");
			expect(err.statusCode).toBe(502);
			expect(err.message).toBe("HTTP_502: Request failed");

			const defaults = resolveRetryOptions();
			expect(defaults.maxAttempts).toBe(3);
			expect(defaults.baseDelayMs).toBe(500);
		});
	});

	describe("DownloadMetrics", () => {
		it("should resolve aggregate status for paused, partial, failed, canceled, and completed", () => {
			expect(resolveAggregateStatus([{ status: DownloadStatus.PAUSED }, { status: DownloadStatus.COMPLETED }])).toBe(DownloadStatus.PAUSED);
			expect(resolveAggregateStatus([{ status: DownloadStatus.COMPLETED }, { status: DownloadStatus.FAILED }])).toBe(DownloadStatus.PARTIAL);
			expect(resolveAggregateStatus([{ status: DownloadStatus.COMPLETED }, { status: DownloadStatus.CANCELED }])).toBe(DownloadStatus.PARTIAL);
			expect(resolveAggregateStatus([{ status: DownloadStatus.FAILED }])).toBe(DownloadStatus.FAILED);
			expect(resolveAggregateStatus([{ status: DownloadStatus.CANCELED }])).toBe(DownloadStatus.CANCELED);
			expect(resolveAggregateStatus([{ status: DownloadStatus.COMPLETED }])).toBe(DownloadStatus.COMPLETED);
		});

		it("should compute queue summary counts and aggregate progress without totalBytes", () => {
			const files = [
				{ status: DownloadStatus.QUEUED, downloadedBytes: 0, totalBytes: 0 },
				{ status: DownloadStatus.DOWNLOADING, downloadedBytes: 10, totalBytes: 0 },
				{ status: DownloadStatus.PAUSED, downloadedBytes: 5, totalBytes: 0 },
				{ status: DownloadStatus.COMPLETED, downloadedBytes: 20, totalBytes: 0 },
				{ status: DownloadStatus.FAILED, downloadedBytes: 0, totalBytes: 0 },
				{ status: DownloadStatus.CANCELED, downloadedBytes: 0, totalBytes: 0 },
			];
			expect(computeQueueSummary(files)).toEqual({
				total: 6,
				queued: 1,
				downloading: 1,
				paused: 1,
				completed: 1,
				failed: 1,
				canceled: 1,
			});
			expect(computeAggregateProgress(files)).toEqual({
				downloadedBytes: 35,
				totalBytes: 0,
				percentage: (1 / 6) * 100,
			});
			expect(computeAggregateProgress([])).toEqual({
				downloadedBytes: 0,
				totalBytes: 0,
				percentage: 0,
			});
			expect(isTerminalStatus(DownloadStatus.PARTIAL)).toBe(true);
			expect(isTerminalStatus(DownloadStatus.DOWNLOADING)).toBe(false);
			expect(() => validateConcurrency(0)).toThrowError(/Invalid concurrency/);
		});
	});

	describe("DownloadError & sanitizePersistedOptions", () => {
		it("should default message to code and preserve cause in DownloadError", () => {
			const rootCause = new Error("root");
			const err = new DownloadError("FILE_NOT_FOUND", undefined, { cause: rootCause });
			expect(err.code).toBe("FILE_NOT_FOUND");
			expect(err.message).toBe("FILE_NOT_FOUND");
			expect(err.cause).toBe(rootCause);
		});

		it("should sanitize options across undefined, empty headers, Headers, tuples, and persistHeaders=true", () => {
			expect(sanitizePersistedOptions(undefined)).toBeUndefined();
			expect(sanitizePersistedOptions({ headers: {} })).toBeUndefined();
			expect(sanitizePersistedOptions({ headers: new Headers({ Authorization: "Bearer x", "X-Keep": "1" }) }, false)).toEqual({
				headers: { "x-keep": "1" },
			});
			expect(
				sanitizePersistedOptions(
					{
						headers: [
							["Authorization", "Bearer x"],
							["X-Tuple", "2"],
						],
					},
					true
				)
			).toEqual({
				headers: { Authorization: "Bearer x", "X-Tuple": "2" },
			});
		});
	});
});
