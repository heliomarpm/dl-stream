import fs from "node:fs";
import path from "node:path";
import util from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleLog, FileHelper, SpeedFormatter } from "../src/core/utils";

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
});
