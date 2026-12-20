import { existsSync, promises as fsPromises, readFileSync, rmSync } from "node:fs";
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

	it("should pause and resume active groups and files inside groups", async () => {
		let startedCount = 0;
		let resolveStarted!: () => void;
		const bothStarted = new Promise<void>((resolve) => {
			resolveStarted = resolve;
		});
		let callIndex = 0;

		vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
			callIndex++;
			const current = callIndex;
			if (current <= 2) {
				startedCount++;
				if (startedCount === 2) {
					resolveStarted();
				}
				return new Promise((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () => {
						reject(new DOMException("Aborted", "AbortError"));
					});
				});
			}
			return Promise.resolve(new Response("ok", { status: 200, headers: { "content-length": "2" } }));
		});

		const dm = new DownloadManager({ concurrency: 2 });
		const groupId = dm.addGroup({
			id: "g-pr",
			concurrency: 1,
			directory: TEST_DIR,
			files: [
				{ id: "gp1", url: "https://example.com/gp1.txt" },
				{ id: "gp2", url: "https://example.com/gp2.txt" },
			],
		});
		const standaloneId = dm.addFile({ id: "sp1", url: "https://example.com/sp1.txt", directory: TEST_DIR });

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await bothStarted;

		dm.pause(groupId);
		expect(dm.getStatus(groupId)).toBe(DownloadStatus.PAUSED);

		dm.pause();
		expect(dm.getStatus()).toBe(DownloadStatus.PAUSED);
		expect(dm.getStatus(standaloneId)).toBe(DownloadStatus.PAUSED);

		dm.resume(groupId);
		dm.resume();
		await done;

		expect(dm.getStatus(groupId)).toBe(DownloadStatus.COMPLETED);
		expect(dm.getStatus(standaloneId)).toBe(DownloadStatus.COMPLETED);
		expect(dm.getStatus()).toBe(DownloadStatus.COMPLETED);
	});

	it("should cancel globally and cancel individual standalone and group files", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
			return new Promise((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					reject(new DOMException("Aborted", "AbortError"));
				});
			});
		});

		const dm = new DownloadManager({ concurrency: 2 });
		const gId = dm.addGroup({
			id: "g-c",
			files: [
				{ id: "gc1", url: "https://example.com/gc1.bin" },
				{ id: "gc2", url: "https://example.com/gc2.bin" },
			],
		});
		const fId = dm.addFile({ id: "fc1", url: "https://example.com/fc1.bin" });

		dm.cancel("gc2");
		expect(dm.getStatus("gc2")).toBe(DownloadStatus.CANCELED);
		dm.cancel("gc2"); // terminal no-op
		dm.pause("gc2"); // terminal no-op

		dm.cancel(fId);
		expect(dm.getStatus(fId)).toBe(DownloadStatus.CANCELED);

		dm.start();
		await new Promise((r) => setTimeout(r, 15));
		dm.cancel();
		expect(dm.getStatus()).toBe(DownloadStatus.CANCELED);
		expect(dm.getStatus(gId)).toBe(DownloadStatus.CANCELED);
	});

	it("should retry globally and by group, handle DUPLICATE_ID in addGroup, empty group, and addFileToGroup reopening", async () => {
		expect(() =>
			new DownloadManager().addGroup({
				id: "dup-g",
				files: [
					{ id: "dup-f", url: "https://example.com/1.txt" },
					{ id: "dup-f", url: "https://example.com/2.txt" },
				],
			})
		).toThrowError(/Duplicate ID/);

		let failMode = true;
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			if (failMode && String(input).includes("fail")) {
				return new Response(null, { status: 404, statusText: "Not Found" });
			}
			return new Response("ok", { status: 200, headers: { "content-length": "2" } });
		});

		const dm = new DownloadManager({ concurrency: 2, maxBytesPerSecond: 10000 });
		const emptyG = dm.addGroup({ id: "empty-g", directory: TEST_DIR });
		const retryG = dm.addGroup({
			id: "retry-g",
			directory: TEST_DIR,
			files: [{ id: "rf1", url: "https://example.com/fail-1.txt" }],
		});
		dm.addFile({ id: "rf2", url: "https://example.com/fail-2.txt", directory: TEST_DIR });

		const firstDone = new Promise<void>((resolve) => {
			const off = dm.onComplete(() => {
				off();
				resolve();
			});
		});
		dm.start();
		await firstDone;

		expect(dm.getStatus(emptyG)).toBe(DownloadStatus.COMPLETED);
		expect(dm.getStatus(retryG)).toBe(DownloadStatus.FAILED);
		expect(() => dm.retry("missing-retry")).toThrowError(/Target not found/);

		failMode = false;
		const secondDone = new Promise<void>((resolve) => {
			const off = dm.onComplete(() => {
				off();
				resolve();
			});
		});
		dm.retry(retryG);
		dm.retry();
		await secondDone;

		expect(dm.getStatus(retryG)).toBe(DownloadStatus.COMPLETED);
		expect(dm.getStatus("rf2")).toBe(DownloadStatus.COMPLETED);

		// Reopen completed group with addFileToGroup
		const addedId = dm.addFileToGroup(emptyG, { id: "reopen-1", url: "https://example.com/reopen.txt" });
		const thirdDone = new Promise<void>((resolve) => {
			const off = dm.onComplete(() => {
				off();
				resolve();
			});
		});
		dm.start();
		await thirdDone;
		expect(dm.getStatus(addedId)).toBe(DownloadStatus.COMPLETED);
		expect(dm.clearCompleted()).toBe(3);

		// remove active file inside group & remove standalone file
		const activeG = dm.addGroup({ id: "act-g", files: [{ id: "act-f", url: "https://example.com/a.txt" }] });
		dm.remove("act-f");
		dm.remove(activeG);
		const standRem = dm.addFile({ id: "st-rem", url: "https://example.com/s.txt" });
		dm.remove(standRem);
		expect(dm.getSnapshot().files).toHaveLength(0);
	});

	it("should cover FileExecutor retry forwarding, user AbortSignal, and non-ENOENT cleanup warning", async () => {
		const warnings: string[] = [];
		const dm = new DownloadManager({ concurrency: 1 });
		dm.onWarning((w) => warnings.push(w.code));

		const retries: number[] = [];
		dm.onRetry((r) => retries.push(r.attempt));

		vi.spyOn(globalThis, "fetch")
			.mockResolvedValueOnce(new Response(null, { status: 503, statusText: "Busy" }))
			.mockResolvedValueOnce(new Response("ok", { status: 200, headers: { "content-length": "2" } }));

		const userAc = new AbortController();
		dm.addFile({
			id: "user-sig",
			url: "https://example.com/user-sig.txt",
			directory: TEST_DIR,
			retry: { maxAttempts: 2, baseDelayMs: 5 },
			options: { signal: userAc.signal },
		});

		const done = new Promise<void>((resolve) => {
			const off = dm.onComplete(() => {
				off();
				resolve();
			});
		});
		dm.start();
		await done;
		expect(retries).toEqual([1]);

		// PART_CLEANUP_FAILED warning on non-ENOENT unlink error
		const eacces = Object.assign(new Error("Access denied"), { code: "EACCES" });
		vi.spyOn(fsPromises, "unlink").mockRejectedValueOnce(eacces);
		const fileId = dm.addFile({ id: "cleanup-warn", url: "https://example.com/cw.txt", directory: TEST_DIR });
		const internalFiles = (dm as unknown as { files: Map<string, { partPath?: string }> }).files;
		const entry = internalFiles.get(fileId);
		if (entry) {
			entry.partPath = `${TEST_DIR}/cw.part`;
		}
		dm.cancel(fileId);
		await new Promise((r) => setTimeout(r, 20));
		expect(warnings).toContain("PART_CLEANUP_FAILED");

		// removeHlsTempDirSafely error suppression path
		const rmSpy = vi.spyOn(fsPromises, "rm").mockRejectedValueOnce(new Error("rm failed"));
		const hlsId = dm.addFile({ id: "hls-rm-fail", url: "https://example.com/h.m3u8", directory: TEST_DIR });
		const hlsEntry = (dm as unknown as { files: Map<string, { metadata?: Record<string, unknown> }> }).files.get(hlsId);
		if (hlsEntry) {
			hlsEntry.metadata = { hls: { tempDir: `${TEST_DIR}/.hls-tmp` } };
		}
		dm.cancel(hlsId);
		await new Promise((r) => setTimeout(r, 20));
		expect(rmSpy).toHaveBeenCalled();
	});

	it("should cover LifecycleCoordinator start/pause/cancel edge cases and partial clearCompleted", async () => {
		let failOnce = true;
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			if (failOnce && String(input).includes("fail")) {
				return new Response(null, { status: 404, statusText: "Not Found" });
			}
			return new Response("ok", { status: 200, headers: { "content-length": "2" } });
		});

		const dm = new DownloadManager({ concurrency: 2 });
		expect(() => dm.start("unknown-id")).toThrowError(/Target not found/);

		const groupId = dm.addGroup({
			id: "lc-g",
			concurrency: 1,
			directory: TEST_DIR,
			files: [
				{ id: "lc-ok", url: "https://example.com/ok.txt", fileName: "ok.txt" },
				{ id: "lc-fail", url: "https://example.com/fail.txt", fileName: "fail.txt" },
			],
		});

		// pause and start single file inside group before running
		dm.pause("lc-ok");
		expect(dm.getStatus("lc-ok")).toBe(DownloadStatus.PAUSED);
		dm.start("lc-ok");
		expect(dm.getStatus("lc-ok")).toBe(DownloadStatus.DOWNLOADING);

		const done = new Promise<void>((resolve) => {
			const off = dm.onComplete(() => {
				off();
				resolve();
			});
		});
		dm.start();
		await done;

		expect(dm.getStatus(groupId)).toBe(DownloadStatus.PARTIAL);
		// clearCompleted removes completed file while keeping PARTIAL group and failed file
		expect(dm.clearCompleted()).toBe(1);
		expect(dm.getSnapshot().groups.some((g) => g.id === groupId)).toBe(true);
		expect(dm.getSnapshot().files.some((f) => f.id === "lc-fail")).toBe(true);

		// Retry failed file inside group, then add another file to paused group
		failOnce = false;
		const g2 = dm.addGroup({ id: "lc-g2", directory: TEST_DIR, files: [{ id: "lc-g2-f1", url: "https://example.com/g2.txt" }] });
		dm.pause(g2);
		dm.start("lc-g2-f1");
		const done2 = new Promise<void>((resolve) => {
			const off = dm.onComplete(() => {
				off();
				resolve();
			});
		});
		dm.start();
		await done2;
		expect(dm.getStatus("lc-g2-f1")).toBe(DownloadStatus.COMPLETED);
	});

	it("should isolate start(targetId) to only the targeted file or group", async () => {
		const started: string[] = [];
		let releaseAll!: () => void;
		const gate = new Promise<void>((resolve) => {
			releaseAll = resolve;
		});

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			started.push(url);
			await gate;
			return new Response("ok", { status: 200, headers: { "content-length": "2" } });
		});

		const dm = new DownloadManager({ concurrency: 2 });
		dm.addFile({ id: "iso-a", url: "https://example.com/iso-a.txt", directory: TEST_DIR });
		dm.addFile({ id: "iso-b", url: "https://example.com/iso-b.txt", directory: TEST_DIR });
		dm.addGroup({
			id: "iso-g",
			concurrency: 1,
			directory: TEST_DIR,
			files: [
				{ id: "iso-g1", url: "https://example.com/iso-g1.txt" },
				{ id: "iso-g2", url: "https://example.com/iso-g2.txt" },
			],
		});

		// 1) Starting a single standalone file must not start siblings or groups
		dm.start("iso-a");
		await vi.waitFor(() => {
			expect(dm.getStatus("iso-a")).toBe(DownloadStatus.DOWNLOADING);
		});
		expect(dm.getStatus("iso-b")).toBe(DownloadStatus.QUEUED);
		expect(dm.getStatus("iso-g1")).toBe(DownloadStatus.QUEUED);
		expect(dm.getStatus("iso-g2")).toBe(DownloadStatus.QUEUED);

		// 2) Starting a single file inside a group must not start its sibling or standalone iso-b
		dm.start("iso-g2");
		await vi.waitFor(() => {
			expect(dm.getStatus("iso-g2")).toBe(DownloadStatus.DOWNLOADING);
		});
		expect(dm.getStatus("iso-g1")).toBe(DownloadStatus.QUEUED);
		expect(dm.getStatus("iso-b")).toBe(DownloadStatus.QUEUED);

		// 3) Starting a group starts remaining queued files inside the group (respecting group concurrency) without starting iso-b
		dm.start("iso-g");
		await vi.waitFor(() => {
			expect(dm.getStatus("iso-g")).toBe(DownloadStatus.DOWNLOADING);
		});
		expect(dm.getStatus("iso-b")).toBe(DownloadStatus.QUEUED);

		releaseAll();
		await vi.waitFor(() => {
			expect(dm.getStatus("iso-a")).toBe(DownloadStatus.COMPLETED);
			expect(dm.getStatus("iso-g2")).toBe(DownloadStatus.COMPLETED);
		});
		expect(dm.getStatus("iso-b")).toBe(DownloadStatus.QUEUED);

		dm.start();
		await vi.waitFor(() => {
			expect(dm.getStatus()).toBe(DownloadStatus.COMPLETED);
		});
		expect(started.length).toBeGreaterThanOrEqual(4);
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
