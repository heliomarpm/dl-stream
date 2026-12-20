import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import DownloadManager, { DownloadError, DownloadStatus, JsonFileStore, type PersistedQueueState, type WarningEvent } from "../src";

const TEST_DIR = "./output_tests/persistence";

interface TestServer {
	url: string;
	lastHeaders: http.IncomingHttpHeaders[];
	close: () => Promise<void>;
}

function startTestServer(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<TestServer> {
	const lastHeaders: http.IncomingHttpHeaders[] = [];
	const server = http.createServer((req, res) => {
		lastHeaders.push({ ...req.headers });
		handler(req, res);
	});
	return new Promise((resolve, reject) => {
		server.on("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			if (!address || typeof address === "string") {
				reject(new Error("Unexpected server address"));
				return;
			}
			resolve({
				url: `http://127.0.0.1:${address.port}`,
				lastHeaders,
				close: () =>
					new Promise<void>((resClose, rejClose) => {
						server.close((err) => (err ? rejClose(err) : resClose()));
					}),
			});
		});
	});
}

describe("Spec 002 - Persistence & Range Resume", () => {
	const serversToClose: TestServer[] = [];

	afterEach(async () => {
		vi.restoreAllMocks();
		for (const server of serversToClose.splice(0)) {
			await server.close();
		}
		if (existsSync(TEST_DIR)) {
			rmSync(TEST_DIR, { recursive: true, force: true });
		}
	});

	it("should save and load state atomically without leaving .tmp files (CA-01)", async () => {
		const statePath = path.join(TEST_DIR, ".dl-state.json");
		const store = new JsonFileStore(statePath);

		const state: PersistedQueueState = {
			version: 1,
			updatedAt: new Date().toISOString(),
			rootConcurrency: 2,
			groups: [{ id: "g1", name: "docs", concurrency: 1, status: DownloadStatus.PAUSED }],
			files: [
				{
					id: "f1",
					groupId: "g1",
					url: "https://example.com/a.bin",
					directory: TEST_DIR,
					fileName: "a.bin",
					status: DownloadStatus.PAUSED,
					downloadedBytes: 100,
					totalBytes: 200,
				},
			],
		};

		await store.save(state);
		const loaded = await store.load();
		expect(loaded).toEqual(state);

		const files = readdirSync(TEST_DIR);
		expect(files.some((f) => f.endsWith(".tmp"))).toBe(false);

		await store.clear();
		expect(await store.load()).toBeNull();
	});

	it("should resume a paused download via HTTP Range 206 and If-Range and rename .part on completion (CA-02)", async () => {
		const fullContent = Buffer.alloc(204800, 0x41);
		for (let i = 0; i < 204800; i++) {
			fullContent[i] = i % 251;
		}
		const partialSize = 102400;

		const server = await startTestServer((req, res) => {
			const range = req.headers.range;
			res.setHeader("ETag", '"abc"');
			if (range) {
				const match = range.match(/bytes=(\d+)-/);
				const start = match?.[1] ? Number.parseInt(match[1], 10) : 0;
				const slice = fullContent.subarray(start);
				res.writeHead(206, {
					"Content-Range": `bytes ${start}-${fullContent.length - 1}/${fullContent.length}`,
					"Content-Length": String(slice.length),
				});
				res.end(slice);
				return;
			}
			res.writeHead(200, { "Content-Length": String(fullContent.length) });
			res.end(fullContent);
		});
		serversToClose.push(server);

		mkdirSync(TEST_DIR, { recursive: true });
		const finalPath = path.join(TEST_DIR, "video.mp4");
		const partPath = `${finalPath}.part`;
		writeFileSync(partPath, fullContent.subarray(0, partialSize));

		const statePath = path.join(TEST_DIR, "state.json");
		const store = new JsonFileStore(statePath);
		await store.save({
			version: 1,
			updatedAt: new Date().toISOString(),
			rootConcurrency: 1,
			groups: [],
			files: [
				{
					id: "vid1",
					url: `${server.url}/video.mp4`,
					directory: TEST_DIR,
					fileName: "video.mp4",
					partPath,
					status: DownloadStatus.PAUSED,
					downloadedBytes: partialSize,
					totalBytes: fullContent.length,
					etag: '"abc"',
				},
			],
		});

		const dm = new DownloadManager({
			concurrency: 1,
			persistence: { store, flushIntervalMs: 5000 },
		});
		await dm.restore();

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.resume("vid1");
		dm.start();
		await done;

		expect(server.lastHeaders[0]?.range).toBe(`bytes=${partialSize}-`);
		expect(server.lastHeaders[0]?.["if-range"]).toBe('"abc"');
		expect(existsSync(partPath)).toBe(false);
		expect(existsSync(finalPath)).toBe(true);
		expect(readFileSync(finalPath).equals(fullContent)).toBe(true);
		await dm.close();
	});

	it("should remove .part file and persist canceled status on cancel() (CA-03)", async () => {
		mkdirSync(TEST_DIR, { recursive: true });
		const partPath = path.join(TEST_DIR, "video.mp4.part");
		writeFileSync(partPath, Buffer.alloc(1024, 1));

		const statePath = path.join(TEST_DIR, "state.json");
		const store = new JsonFileStore(statePath);
		await store.save({
			version: 1,
			updatedAt: new Date().toISOString(),
			rootConcurrency: 1,
			groups: [],
			files: [
				{
					id: "vid-cancel",
					url: "http://127.0.0.1:9/video.mp4",
					directory: TEST_DIR,
					fileName: "video.mp4",
					partPath,
					status: DownloadStatus.PAUSED,
					downloadedBytes: 1024,
					totalBytes: 4096,
				},
			],
		});

		const dm = new DownloadManager({ persistence: { store } });
		await dm.restore();
		dm.cancel("vid-cancel");
		await dm.flush();
		await new Promise((r) => setTimeout(r, 30));

		expect(existsSync(partPath)).toBe(false);
		const saved = await store.load();
		expect(saved?.files[0]?.status).toBe(DownloadStatus.CANCELED);
		await dm.close();
	});

	it("should restart from byte 0 with warning when server returns 200 OK and onResumeUnsupported is restart (CA-04)", async () => {
		const payload = Buffer.from("fresh-full-payload-content");
		const server = await startTestServer((_req, res) => {
			res.writeHead(200, { "Content-Length": String(payload.length) });
			res.end(payload);
		});
		serversToClose.push(server);

		mkdirSync(TEST_DIR, { recursive: true });
		const finalPath = path.join(TEST_DIR, "no-range.bin");
		const partPath = `${finalPath}.part`;
		writeFileSync(partPath, Buffer.alloc(50, 0x7f));

		const store = new JsonFileStore(path.join(TEST_DIR, "state.json"));
		await store.save({
			version: 1,
			updatedAt: new Date().toISOString(),
			rootConcurrency: 1,
			groups: [],
			files: [
				{
					id: "nr1",
					url: `${server.url}/no-range.bin`,
					directory: TEST_DIR,
					fileName: "no-range.bin",
					partPath,
					status: DownloadStatus.PAUSED,
					downloadedBytes: 50,
					totalBytes: payload.length,
				},
			],
		});

		const warnings: WarningEvent[] = [];
		const dm = new DownloadManager({
			persistence: { store, onResumeUnsupported: "restart" },
		});
		dm.onWarning((w) => warnings.push(w));
		await dm.restore();

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await done;

		expect(warnings.some((w) => w.code === "RESUME_NOT_SUPPORTED")).toBe(true);
		expect(readFileSync(finalPath).equals(payload)).toBe(true);
		await dm.close();
	});

	it("should fail with REMOTE_FILE_CHANGED and preserve .part when validator changes and policy is fail (CA-05)", async () => {
		const server = await startTestServer((_req, res) => {
			res.writeHead(200, {
				ETag: '"new-etag"',
				"Content-Length": "10",
			});
			res.end("0123456789");
		});
		serversToClose.push(server);

		mkdirSync(TEST_DIR, { recursive: true });
		const partPath = path.join(TEST_DIR, "changed.bin.part");
		writeFileSync(partPath, Buffer.alloc(50, 0x55));

		const store = new JsonFileStore(path.join(TEST_DIR, "state.json"));
		await store.save({
			version: 1,
			updatedAt: new Date().toISOString(),
			rootConcurrency: 1,
			groups: [],
			files: [
				{
					id: "ch1",
					url: `${server.url}/changed.bin`,
					directory: TEST_DIR,
					fileName: "changed.bin",
					partPath,
					status: DownloadStatus.PAUSED,
					downloadedBytes: 50,
					totalBytes: 100,
					etag: '"old-etag"',
				},
			],
		});

		let caughtError: Error | undefined;
		const dm = new DownloadManager({
			persistence: { store, onResumeUnsupported: "fail" },
		});
		dm.onError((event) => {
			caughtError = event.error;
		});
		await dm.restore();

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await done;

		expect(caughtError).toBeInstanceOf(DownloadError);
		expect((caughtError as DownloadError).code).toBe("REMOTE_FILE_CHANGED");
		expect(existsSync(partPath)).toBe(true);
		await dm.close();
	});

	it("should flush immediately on status transitions and close() without waiting for debounce (CA-06)", async () => {
		const statePath = path.join(TEST_DIR, "debounce.json");
		const store = new JsonFileStore(statePath);
		const saveSpy = vi.spyOn(store, "save");

		const dm = new DownloadManager({
			concurrency: 1,
			persistence: { store, flushIntervalMs: 5000 },
		});
		dm.addFile({ id: "d1", url: "http://127.0.0.1:9/file.bin", directory: TEST_DIR, fileName: "file.bin" });

		const t0 = Date.now();
		dm.pause();
		await dm.close();
		const elapsed = Date.now() - t0;

		expect(elapsed).toBeLessThan(1000);
		expect(saveSpy).toHaveBeenCalled();
		const loaded = await store.load();
		expect(loaded?.files[0]?.id).toBe("d1");
	});

	it("should reconcile downloading status to paused and sync downloadedBytes from disk .part size (CA-07)", async () => {
		mkdirSync(TEST_DIR, { recursive: true });
		const partPath = path.join(TEST_DIR, "crash.bin.part");
		writeFileSync(partPath, Buffer.alloc(2048, 0x33));

		const store = new JsonFileStore(path.join(TEST_DIR, "crash.json"));
		await store.save({
			version: 1,
			updatedAt: new Date().toISOString(),
			rootConcurrency: 2,
			groups: [],
			files: [
				{
					id: "crash1",
					url: "http://127.0.0.1:9/crash.bin",
					directory: TEST_DIR,
					fileName: "crash.bin",
					partPath,
					status: DownloadStatus.DOWNLOADING,
					downloadedBytes: 1000,
					totalBytes: 4096,
				},
			],
		});

		const dm = new DownloadManager({ persistence: { store } });
		const result = await dm.restore();

		expect(result).toEqual({
			restoredFiles: 1,
			restoredGroups: 0,
			reconciledFiles: 1,
		});
		expect(dm.getStatus("crash1")).toBe(DownloadStatus.PAUSED);
		expect(dm.getSnapshot().files[0]?.downloadedBytes).toBe(2048);
		await dm.close();
	});

	it("should throw STATE_STORE_CORRUPTED for invalid JSON (CA-08)", async () => {
		mkdirSync(TEST_DIR, { recursive: true });
		const statePath = path.join(TEST_DIR, "corrupt.json");
		writeFileSync(statePath, "{not-valid-json", "utf8");

		const store = new JsonFileStore(statePath);
		await expect(store.load()).rejects.toMatchObject({
			name: "DownloadError",
			code: "STATE_STORE_CORRUPTED",
		});
	});

	it("should omit sensitive headers when persistHeaders is false (CA-09)", async () => {
		const statePath = path.join(TEST_DIR, "secrets.json");
		const store = new JsonFileStore(statePath);

		const dm = new DownloadManager({
			persistence: { store, persistHeaders: false },
		});
		dm.addFile({
			id: "sec1",
			url: "http://127.0.0.1:9/private.bin",
			directory: TEST_DIR,
			fileName: "private.bin",
			options: {
				headers: {
					Authorization: "Bearer secret",
					Cookie: "session=xyz",
					"Proxy-Authorization": "Basic abc",
					"X-Custom": "keep-me",
				},
			},
		});
		dm.pause();
		await dm.flush();

		const raw = readFileSync(statePath, "utf8");
		expect(raw).not.toContain("Authorization");
		expect(raw).not.toContain("secret");
		expect(raw).not.toContain("session=xyz");
		expect(raw).not.toContain("Proxy-Authorization");
		expect(raw).toContain("X-Custom");
		await dm.close();
	});
});
