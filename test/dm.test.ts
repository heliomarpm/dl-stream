import { existsSync, readFileSync, rmSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import DownloadManager, { DownloadError, DownloadStatus, type StatusChangeEvent } from "../src";

const TEST_DIR = "./output_tests/dm";

describe("DownloadManager", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		if (existsSync(TEST_DIR)) {
			rmSync(TEST_DIR, { recursive: true, force: true });
		}
	});

	it("should accept standalone files and groups in the same root queue with unique IDs (CA-01)", () => {
		const dm = new DownloadManager({ concurrency: 2 });

		const fileId = dm.addFile({
			url: "https://example.com/standalone.txt",
			directory: TEST_DIR,
			fileName: "standalone.txt",
		});
		const groupId = dm.addGroup({
			name: "bundle",
			concurrency: 2,
			directory: TEST_DIR,
			files: [{ url: "https://example.com/a.txt" }, { url: "https://example.com/b.txt" }],
		});

		const snapshot = dm.getSnapshot();
		expect(fileId).toBeTruthy();
		expect(groupId).toBeTruthy();
		expect(fileId).not.toBe(groupId);
		expect(snapshot.status).toBe(DownloadStatus.QUEUED);
		expect(snapshot.concurrency).toBe(2);
		expect(snapshot.summary).toEqual({
			total: 3,
			queued: 3,
			downloading: 0,
			paused: 0,
			completed: 0,
			failed: 0,
			canceled: 0,
		});
		expect(snapshot.files).toHaveLength(3);
		expect(snapshot.groups).toHaveLength(1);
		expect(snapshot.groups[0]?.fileIds).toHaveLength(2);
	});

	it("should throw DUPLICATE_ID and ITEM_NOT_FOUND appropriately (CA-02)", () => {
		const dm = new DownloadManager();
		dm.addFile({ id: "f1", url: "https://example.com/f1.txt" });

		expect(() => dm.addFile({ id: "f1", url: "https://example.com/other.txt" })).toThrowError(DownloadError);
		expect(() => dm.addFile({ id: "f1", url: "https://example.com/other.txt" })).toThrowError(/Duplicate ID/);
		expect(() => dm.addFileToGroup("inexistente", { url: "https://example.com/x.txt" })).toThrowError(/Group not found/);
		expect(() => dm.getStatus("inexistente")).toThrowError(/Target not found/);
		expect(() => dm.pause("inexistente")).toThrowError(/Target not found/);
		expect(() => dm.cancel("inexistente")).toThrowError(/Target not found/);
	});

	it("should validate concurrency and allow dynamic setConcurrency (CA-03, CA-04)", async () => {
		expect(() => new DownloadManager({ concurrency: 0 })).toThrowError(/Invalid concurrency/);

		const dm = new DownloadManager({ concurrency: 1 });
		const groupId = dm.addGroup({
			concurrency: 1,
			directory: TEST_DIR,
			files: [
				{ id: "g-f1", url: "https://example.com/1.txt" },
				{ id: "g-f2", url: "https://example.com/2.txt" },
				{ id: "g-f3", url: "https://example.com/3.txt" },
			],
		});

		expect(() => dm.setConcurrency(0)).toThrowError(/Invalid concurrency/);
		expect(() => dm.setConcurrency(-1, groupId)).toThrowError(/Invalid concurrency/);

		let active = 0;
		let maxActive = 0;
		vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
			active++;
			maxActive = Math.max(maxActive, active);
			await new Promise((r) => setTimeout(r, 25));
			active--;
			return new Response("ok", { status: 200, headers: { "content-length": "2" } });
		});

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		dm.setConcurrency(2);
		dm.setConcurrency(3, groupId);
		await done;

		expect(maxActive).toBe(3);
		expect(dm.getStatus(groupId)).toBe(DownloadStatus.COMPLETED);
	});

	it("should pause and resume a single active file with immediate abort (CA-05)", async () => {
		let callCount = 0;
		let firstSignal: AbortSignal | undefined;
		let firstStarted!: () => void;
		const startedPromise = new Promise<void>((resolve) => {
			firstStarted = resolve;
		});

		vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
			callCount++;
			if (callCount === 1) {
				firstSignal = init?.signal ?? undefined;
				firstStarted();
				return new Promise((_resolve, reject) => {
					firstSignal?.addEventListener("abort", () => {
						reject(new DOMException("Aborted", "AbortError"));
					});
				});
			}
			return Promise.resolve(new Response("resumed-data", { status: 200, headers: { "content-length": "12" } }));
		});

		const dm = new DownloadManager({ concurrency: 1 });
		const fileId = dm.addFile({ id: "f1", url: "https://example.com/file.txt", directory: TEST_DIR, fileName: "file.txt" });
		const errorSpy = vi.fn();
		dm.onError(errorSpy);

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await startedPromise;

		const t0 = Date.now();
		dm.pause(fileId);
		const abortElapsedMs = Date.now() - t0;

		expect(firstSignal?.aborted).toBe(true);
		expect(abortElapsedMs).toBeLessThanOrEqual(50);
		expect(dm.getStatus(fileId)).toBe(DownloadStatus.PAUSED);

		dm.resume(fileId);
		await done;

		expect(errorSpy).not.toHaveBeenCalled();
		expect(dm.getStatus(fileId)).toBe(DownloadStatus.COMPLETED);
		expect(readFileSync(`${TEST_DIR}/file.txt`, "utf8")).toBe("resumed-data");
	});

	it("should cancel an active group and all its pending files (CA-06)", async () => {
		let receivedSignal: AbortSignal | undefined;
		let started!: () => void;
		const startedPromise = new Promise<void>((resolve) => {
			started = resolve;
		});

		vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
			receivedSignal = init?.signal ?? undefined;
			started();
			return new Promise((_resolve, reject) => {
				receivedSignal?.addEventListener("abort", () => {
					reject(new DOMException("Aborted", "AbortError"));
				});
			});
		});

		const dm = new DownloadManager({ concurrency: 2 });
		const groupId = dm.addGroup({
			id: "g-cancel",
			concurrency: 1,
			directory: TEST_DIR,
			files: [
				{ id: "c1", url: "https://example.com/c1.bin" },
				{ id: "c2", url: "https://example.com/c2.bin" },
				{ id: "c3", url: "https://example.com/c3.bin" },
			],
		});

		const errorSpy = vi.fn();
		dm.onError(errorSpy);
		dm.start();
		await startedPromise;

		dm.cancel(groupId);
		await new Promise((r) => setTimeout(r, 10));

		expect(receivedSignal?.aborted).toBe(true);
		expect(dm.getStatus(groupId)).toBe(DownloadStatus.CANCELED);
		expect(dm.getStatus("c1")).toBe(DownloadStatus.CANCELED);
		expect(dm.getStatus("c2")).toBe(DownloadStatus.CANCELED);
		expect(dm.getStatus("c3")).toBe(DownloadStatus.CANCELED);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it("should emit progress and statusChange events carrying fileId and groupId (CA-07)", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("abc", { status: 200, headers: { "content-length": "3" } }));

		const dm = new DownloadManager({ concurrency: 1 });
		const groupId = dm.addGroup({ id: "g1", directory: TEST_DIR });
		const fileId = dm.addFileToGroup(groupId, { id: "fg1", url: "https://example.com/item.txt" });

		const progressEvents: Array<{ fileId?: string; groupId?: string }> = [];
		const statusEvents: StatusChangeEvent[] = [];

		dm.onProgress((p) => progressEvents.push({ fileId: p.fileId, groupId: p.groupId }));
		dm.onStatusChange((e) => statusEvents.push(e));

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await done;

		expect(progressEvents.length).toBeGreaterThanOrEqual(1);
		expect(progressEvents[0]).toEqual({ fileId, groupId });
		expect(statusEvents.some((e) => e.scope === "file" && e.fileId === fileId && e.groupId === groupId && e.status === DownloadStatus.COMPLETED)).toBe(true);
	});

	it("should resolve root and group status to PARTIAL when completed and failed files coexist", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("missing")) {
				return new Response(null, { status: 404, statusText: "Not Found" });
			}
			return new Response("ok", { status: 200, headers: { "content-length": "2" } });
		});

		const dm = new DownloadManager({ concurrency: 2 });
		const groupId = dm.addGroup({
			id: "g-partial",
			concurrency: 2,
			directory: TEST_DIR,
			files: [
				{ id: "g-ok", url: "https://example.com/g-ok.txt", fileName: "g-ok.txt" },
				{ id: "g-fail", url: "https://example.com/g-missing.txt", fileName: "g-missing.txt" },
			],
		});
		const okId = dm.addFile({ id: "ok", url: "https://example.com/ok.txt", directory: TEST_DIR, fileName: "ok.txt" });
		const failId = dm.addFile({ id: "missing", url: "https://example.com/missing.txt", directory: TEST_DIR, fileName: "missing.txt" });

		const errorSpy = vi.fn();
		const completeSpy = vi.fn();
		dm.onError(errorSpy);

		const done = new Promise<void>((resolve) => {
			dm.onComplete(() => {
				completeSpy();
				resolve();
			});
		});
		dm.start();
		await done;

		expect(errorSpy).toHaveBeenCalledTimes(2);
		expect(dm.getStatus(okId)).toBe(DownloadStatus.COMPLETED);
		expect(dm.getStatus(failId)).toBe(DownloadStatus.FAILED);
		expect(dm.getStatus(groupId)).toBe(DownloadStatus.PARTIAL);
		expect(dm.getStatus()).toBe(DownloadStatus.PARTIAL);
		expect(dm.getSnapshot().summary).toEqual({
			total: 4,
			queued: 0,
			downloading: 0,
			paused: 0,
			completed: 2,
			failed: 2,
			canceled: 0,
		});

		dm.pause();
		dm.resume();
		expect(dm.getStatus()).toBe(DownloadStatus.PARTIAL);
		expect(completeSpy).toHaveBeenCalledOnce();
	});

	it("should treat global pause() and resume() after completion as no-ops", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("done", { status: 200, headers: { "content-length": "4" } }));

		const dm = new DownloadManager({ concurrency: 1 });
		dm.addFile({ id: "single", url: "https://example.com/single.txt", directory: TEST_DIR, fileName: "single.txt" });

		const completeSpy = vi.fn();
		const done = new Promise<void>((resolve) => {
			dm.onComplete(() => {
				completeSpy();
				resolve();
			});
		});

		dm.start();
		await done;

		expect(dm.getStatus()).toBe(DownloadStatus.COMPLETED);
		expect(completeSpy).toHaveBeenCalledOnce();

		dm.pause();
		expect(dm.getStatus()).toBe(DownloadStatus.COMPLETED);

		dm.resume();
		expect(dm.getStatus()).toBe(DownloadStatus.COMPLETED);
		expect(completeSpy).toHaveBeenCalledOnce();
	});

	it("should return unsubscribe functions from all event registration methods (T-033)", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("hello", { status: 200, headers: { "content-length": "5" } }));

		const dm = new DownloadManager();
		const progressSpy = vi.fn();
		const statusSpy = vi.fn();
		const completeSpy = vi.fn();

		const offProgress = dm.onProgress(progressSpy);
		const offStatus = dm.onStatusChange(statusSpy);
		const offComplete = dm.onComplete(completeSpy);

		offProgress();
		offStatus();
		offComplete();

		dm.addFile({ id: "u1", url: "https://example.com/u1.txt", directory: TEST_DIR, fileName: "u1.txt" });
		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await done;

		expect(progressSpy).not.toHaveBeenCalled();
		expect(statusSpy).not.toHaveBeenCalled();
		expect(completeSpy).not.toHaveBeenCalled();
	});

	it("should support retry(), remove() and clearCompleted() lifecycle operations (T-034)", async () => {
		let shouldFail = true;
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			if (String(input).includes("fail") && shouldFail) {
				return new Response(null, { status: 404, statusText: "Not Found" });
			}
			return new Response("ok", { status: 200, headers: { "content-length": "2" } });
		});

		const dm = new DownloadManager({ concurrency: 2 });
		const okId = dm.addFile({ id: "ok-clear", url: "https://example.com/ok.txt", directory: TEST_DIR, fileName: "ok.txt" });
		const failId = dm.addFile({ id: "fail-retry", url: "https://example.com/fail.txt", directory: TEST_DIR, fileName: "fail.txt" });

		const firstDone = new Promise<void>((resolve) => {
			const off = dm.onComplete(() => {
				off();
				resolve();
			});
		});
		dm.start();
		await firstDone;

		expect(dm.getStatus(okId)).toBe(DownloadStatus.COMPLETED);
		expect(dm.getStatus(failId)).toBe(DownloadStatus.FAILED);
		expect(dm.getStatus()).toBe(DownloadStatus.PARTIAL);

		// Retry failed file keeping the same ID
		shouldFail = false;
		const secondDone = new Promise<void>((resolve) => {
			const off = dm.onComplete(() => {
				off();
				resolve();
			});
		});
		dm.retry(failId);
		await secondDone;

		expect(dm.getStatus(failId)).toBe(DownloadStatus.COMPLETED);
		expect(dm.getStatus()).toBe(DownloadStatus.COMPLETED);

		// Remove completed files
		const removedCount = dm.clearCompleted();
		expect(removedCount).toBe(2);
		expect(dm.getSnapshot().files).toHaveLength(0);

		// remove() on group & unknown ID
		const groupId = dm.addGroup({ id: "g-rem", files: [{ id: "g-rem-f1", url: "https://example.com/a.txt" }] });
		dm.remove(groupId);
		expect(dm.getSnapshot().groups).toHaveLength(0);
		expect(dm.getSnapshot().files).toHaveLength(0);
		expect(() => dm.remove("missing-id")).toThrowError(/Target not found/);
	});

	it("should compute aggregated progress for groups and root snapshot (T-037)", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			if (String(input).includes("big")) {
				return new Response("12345678", { status: 200, headers: { "content-length": "8" } });
			}
			return new Response("ab", { status: 200, headers: { "content-length": "2" } });
		});

		const dm = new DownloadManager({ concurrency: 2 });
		const groupId = dm.addGroup({
			id: "g-agg",
			directory: TEST_DIR,
			files: [
				{ id: "a1", url: "https://example.com/small.txt", fileName: "small.txt" },
				{ id: "a2", url: "https://example.com/big.txt", fileName: "big.txt" },
			],
		});

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await done;

		const snapshot = dm.getSnapshot();
		expect(snapshot.progress).toEqual({
			downloadedBytes: 10,
			totalBytes: 10,
			percentage: 100,
		});
		const groupSnap = snapshot.groups.find((g) => g.id === groupId);
		expect(groupSnap?.progress).toEqual({
			downloadedBytes: 10,
			totalBytes: 10,
			percentage: 100,
		});
	});

	it("should declare engines.node >=22.18.0 and zero runtime dependencies (CA-11)", () => {
		const pkg = JSON.parse(readFileSync("./package.json", "utf8")) as {
			engines?: { node?: string };
			dependencies?: Record<string, string>;
		};

		expect(pkg.engines?.node).toBe(">=22.18.0");
		expect(pkg.dependencies).toBeUndefined();
	});
});
