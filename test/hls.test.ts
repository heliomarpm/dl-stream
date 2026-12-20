import childProcess from "node:child_process";
import { createCipheriv, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import DownloadManager, { DownloadError, DownloadStatus, FfmpegRemuxer, HlsParser, inspectHls, isHlsContentType, isHlsUrl, JsonFileStore, type WarningEvent } from "../src";

const TEST_DIR = "./output_tests/hls";

interface TestServer {
	url: string;
	requests: string[];
	close: () => Promise<void>;
}

function startHlsServer(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<TestServer> {
	const requests: string[] = [];
	const server = http.createServer((req, res) => {
		requests.push(req.url ?? "/");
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
				requests,
				close: () =>
					new Promise<void>((resClose, rejClose) => {
						server.close((err) => (err ? rejClose(err) : resClose()));
					}),
			});
		});
	});
}

function encryptAes128(data: Buffer, key: Buffer, iv: Buffer): Buffer {
	const cipher = createCipheriv("aes-128-cbc", key, iv);
	return Buffer.concat([cipher.update(data), cipher.final()]);
}

describe("Spec 003 - HLS (.m3u8) Support", () => {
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

	it("should detect HLS URLs and Content-Types and inspect Master Playlist VOD (CA-01)", async () => {
		expect(isHlsUrl("https://cdn.example.com/stream/master.m3u8?token=abc")).toBe(true);
		expect(isHlsUrl("https://cdn.example.com/video.mp4")).toBe(false);
		expect(isHlsContentType("application/vnd.apple.mpegurl; charset=utf-8")).toBe(true);
		expect(isHlsContentType("application/x-mpegURL")).toBe(true);
		expect(isHlsContentType("video/mp4")).toBe(false);

		const master = [
			"#EXTM3U",
			'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Português",LANGUAGE="pt",DEFAULT=YES,URI="audio/pt.m3u8"',
			'#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,AUDIO="audio"',
			"720p/index.m3u8",
			'#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="audio"',
			"1080p/index.m3u8",
		].join("\n");

		const server = await startHlsServer((req, res) => {
			if (req.url === "/master.m3u8") {
				res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
				res.end(master);
				return;
			}
			res.writeHead(404);
			res.end();
		});
		serversToClose.push(server);

		const result = await inspectHls(`${server.url}/master.m3u8`);
		expect(result.isMaster).toBe(true);
		expect(result.isVod).toBe(true);
		expect(result.variants).toHaveLength(2);
		expect(result.variants[0]?.bandwidth).toBe(5000000);
		expect(result.variants[0]?.resolution).toEqual({ width: 1920, height: 1080 });
		expect(result.variants[1]?.bandwidth).toBe(2500000);
		expect(result.audioTracks).toHaveLength(1);
		expect(result.audioTracks[0]?.language).toBe("pt");
	});

	it("should reject live playlists and unsupported DRM methods (CA-02)", () => {
		const livePlaylist = ["#EXTM3U", "#EXTINF:6.0,", "seg0.ts"].join("\n");
		expect(() => HlsParser.parseMediaPlaylist(livePlaylist, "https://example.com/live.m3u8")).toThrowError(expect.objectContaining({ code: "HLS_LIVE_NOT_SUPPORTED" }));

		const drmPlaylist = ["#EXTM3U", '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="https://example.com/key"', "#EXTINF:6.0,", "seg0.ts", "#EXT-X-ENDLIST"].join("\n");
		expect(() => HlsParser.parseMediaPlaylist(drmPlaylist, "https://example.com/drm.m3u8")).toThrowError(expect.objectContaining({ code: "HLS_DRM_NOT_SUPPORTED" }));

		expect(() => HlsParser.parseMediaPlaylist("not a playlist", "https://example.com/bad.m3u8")).toThrowError(expect.objectContaining({ code: "HLS_INVALID_PLAYLIST" }));
	});

	it("should select variants by maxBandwidth, lowest, and throw HLS_QUALITY_NOT_FOUND when unmatched (CA-03)", () => {
		const variants = [
			{ id: "v1", url: "https://example.com/1080.m3u8", bandwidth: 5000000, resolution: { width: 1920, height: 1080 } },
			{ id: "v2", url: "https://example.com/480.m3u8", bandwidth: 1000000, resolution: { width: 854, height: 480 } },
		];

		expect(HlsParser.selectVariant(variants, { maxBandwidth: 2000000 }).id).toBe("v2");
		expect(HlsParser.selectVariant(variants, "lowest").id).toBe("v2");
		expect(HlsParser.selectVariant(variants, "highest").id).toBe("v1");
		expect(() => HlsParser.selectVariant(variants, { height: 2160 })).toThrowError(expect.objectContaining({ code: "HLS_QUALITY_NOT_FOUND" }));
	});

	it("should download muxed .ts segments concurrently, emit progress to 100%, and concatenate in order (CA-04)", async () => {
		const segments = [0, 1, 2, 3, 4].map((i) => Buffer.from(`SEG-${i}-PAYLOAD|`));
		const playlist = [
			"#EXTM3U",
			"#EXTINF:2.0,",
			"seg0.ts",
			"#EXTINF:2.0,",
			"seg1.ts",
			"#EXTINF:2.0,",
			"seg2.ts",
			"#EXTINF:2.0,",
			"seg3.ts",
			"#EXTINF:2.0,",
			"seg4.ts",
			"#EXT-X-ENDLIST",
		].join("\n");

		let active = 0;
		let maxActive = 0;

		const server = await startHlsServer((req, res) => {
			if (req.url === "/video.m3u8") {
				res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
				res.end(playlist);
				return;
			}
			const match = req.url?.match(/^\/seg(\d+)\.ts$/);
			if (match?.[1]) {
				const idx = Number.parseInt(match[1], 10);
				active++;
				maxActive = Math.max(maxActive, active);
				setTimeout(() => {
					active--;
					res.writeHead(200, { "Content-Type": "video/mp2t" });
					res.end(segments[idx]);
				}, 20);
				return;
			}
			res.writeHead(404);
			res.end();
		});
		serversToClose.push(server);

		const dm = new DownloadManager({ concurrency: 1 });
		const percentages: number[] = [];
		dm.onProgress((p) => percentages.push(p.percentage));

		const fileId = dm.addFile({
			id: "hls1",
			url: `${server.url}/video.m3u8`,
			directory: TEST_DIR,
			fileName: "video.m3u8",
			hls: { segmentConcurrency: 2, remux: "never" },
		});

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await done;

		expect(dm.getStatus(fileId)).toBe(DownloadStatus.COMPLETED);
		expect(maxActive).toBeLessThanOrEqual(2);
		expect(percentages.at(-1)).toBe(100);
		expect(readFileSync(path.join(TEST_DIR, "video.ts"), "utf8")).toBe("SEG-0-PAYLOAD|SEG-1-PAYLOAD|SEG-2-PAYLOAD|SEG-3-PAYLOAD|SEG-4-PAYLOAD|");
	});

	it("should resume HLS download across restart fetching only remaining segments (CA-05)", async () => {
		const segments = [0, 1, 2, 3, 4].map((i) => Buffer.from(`PART-${i}|`));
		const playlist = [
			"#EXTM3U",
			"#EXTINF:2.0,",
			"seg0.ts",
			"#EXTINF:2.0,",
			"seg1.ts",
			"#EXTINF:2.0,",
			"seg2.ts",
			"#EXTINF:2.0,",
			"seg3.ts",
			"#EXTINF:2.0,",
			"seg4.ts",
			"#EXT-X-ENDLIST",
		].join("\n");

		const server = await startHlsServer((req, res) => {
			if (req.url === "/resume.m3u8") {
				res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
				res.end(playlist);
				return;
			}
			const match = req.url?.match(/^\/seg(\d+)\.ts$/);
			if (match?.[1]) {
				const idx = Number.parseInt(match[1], 10);
				res.writeHead(200, { "Content-Type": "video/mp2t" });
				res.end(segments[idx]);
				return;
			}
			res.writeHead(404);
			res.end();
		});
		serversToClose.push(server);

		const tempDir = path.join(TEST_DIR, ".hls-resume-1");
		mkdirSync(tempDir, { recursive: true });
		for (const i of [0, 1, 2]) {
			writeFileSync(path.join(tempDir, `video_seg_${String(i).padStart(6, "0")}.bin`), segments[i] ?? Buffer.alloc(0));
		}

		const store = new JsonFileStore(path.join(TEST_DIR, "hls-state.json"));
		await store.save({
			version: 1,
			updatedAt: new Date().toISOString(),
			rootConcurrency: 1,
			groups: [],
			files: [
				{
					id: "hls-resume",
					url: `${server.url}/resume.m3u8`,
					directory: TEST_DIR,
					fileName: "resume.m3u8",
					status: DownloadStatus.PAUSED,
					downloadedBytes: 0,
					totalBytes: 0,
					metadata: {
						hls: {
							variantUrl: `${server.url}/resume.m3u8`,
							tempDir,
							completedSegments: [0, 1, 2],
							totalSegments: 5,
						},
					},
				},
			],
		});

		const dm = new DownloadManager({ persistence: { store } });
		await dm.restore();

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.resume("hls-resume");
		dm.start();
		await done;

		const requestedSegments = server.requests.filter((u) => u.startsWith("/seg"));
		expect(requestedSegments.sort()).toEqual(["/seg3.ts", "/seg4.ts"]);
		expect(readFileSync(path.join(TEST_DIR, "resume.ts"), "utf8")).toBe("PART-0|PART-1|PART-2|PART-3|PART-4|");
		expect(existsSync(tempDir)).toBe(false);
		await dm.close();
	});

	it("should decrypt AES-128 segments without persisting raw key bytes (CA-06)", async () => {
		const key = randomBytes(16);
		const iv = randomBytes(16);
		const ivHex = `0x${iv.toString("hex")}`;
		const plain0 = Buffer.from("SECRET-SEGMENT-ZERO-DATA");
		const plain1 = Buffer.from("SECRET-SEGMENT-ONE-DATA!");
		const enc0 = encryptAes128(plain0, key, iv);
		const enc1 = encryptAes128(plain1, key, iv);

		const playlist = ["#EXTM3U", `#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=${ivHex}`, "#EXTINF:2.0,", "s0.ts", "#EXTINF:2.0,", "s1.ts", "#EXT-X-ENDLIST"].join("\n");

		const server = await startHlsServer((req, res) => {
			if (req.url === "/enc.m3u8") {
				res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
				res.end(playlist);
			} else if (req.url === "/key.bin") {
				res.writeHead(200, { "Content-Type": "application/octet-stream" });
				res.end(key);
			} else if (req.url === "/s0.ts") {
				res.writeHead(200);
				res.end(enc0);
			} else if (req.url === "/s1.ts") {
				res.writeHead(200);
				res.end(enc1);
			} else {
				res.writeHead(404);
				res.end();
			}
		});
		serversToClose.push(server);

		const statePath = path.join(TEST_DIR, "enc-state.json");
		const store = new JsonFileStore(statePath);
		const dm = new DownloadManager({ persistence: { store } });
		dm.addFile({
			id: "enc1",
			url: `${server.url}/enc.m3u8`,
			directory: TEST_DIR,
			fileName: "enc.m3u8",
			hls: { remux: "never" },
		});

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await done;
		await dm.flush();

		expect(readFileSync(path.join(TEST_DIR, "enc.ts"), "utf8")).toBe("SECRET-SEGMENT-ZERO-DATASECRET-SEGMENT-ONE-DATA!");
		const rawState = readFileSync(statePath, "utf8");
		expect(rawState).not.toContain(key.toString("hex"));
		expect(rawState).not.toContain(key.toString("base64"));
		await dm.close();
	});

	it("should handle demuxed streams without ffmpeg according to demuxedWithoutFfmpeg (CA-07)", async () => {
		const master = [
			"#EXTM3U",
			'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",NAME="PT",LANGUAGE="pt",DEFAULT=YES,URI="audio.m3u8"',
			'#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360,AUDIO="a1"',
			"video.m3u8",
		].join("\n");
		const videoPl = ["#EXTM3U", "#EXTINF:2.0,", "v0.ts", "#EXT-X-ENDLIST"].join("\n");
		const audioPl = ["#EXTM3U", "#EXTINF:2.0,", "a0.aac", "#EXT-X-ENDLIST"].join("\n");

		const server = await startHlsServer((req, res) => {
			if (req.url === "/master.m3u8") {
				res.writeHead(200);
				res.end(master);
			} else if (req.url === "/video.m3u8") {
				res.writeHead(200);
				res.end(videoPl);
			} else if (req.url === "/audio.m3u8") {
				res.writeHead(200);
				res.end(audioPl);
			} else if (req.url === "/v0.ts") {
				res.writeHead(200);
				res.end(Buffer.from("VIDEO"));
			} else if (req.url === "/a0.aac") {
				res.writeHead(200);
				res.end(Buffer.from("AUDIO"));
			} else {
				res.writeHead(404);
				res.end();
			}
		});
		serversToClose.push(server);

		vi.spyOn(FfmpegRemuxer, "isFfmpegAvailable").mockResolvedValue(false);

		// fail policy
		let caughtError: Error | undefined;
		const dmFail = new DownloadManager();
		dmFail.onError((e) => {
			caughtError = e.error;
		});
		dmFail.addFile({
			id: "demux-fail",
			url: `${server.url}/master.m3u8`,
			directory: TEST_DIR,
			fileName: "movie.m3u8",
			hls: { demuxedWithoutFfmpeg: "fail" },
		});
		const failDone = new Promise<void>((resolve) => dmFail.onComplete(() => resolve()));
		dmFail.start();
		await failDone;

		expect(caughtError).toBeInstanceOf(DownloadError);
		expect((caughtError as DownloadError).code).toBe("FFMPEG_REQUIRED_FOR_DEMUXED");

		// separate policy
		const warnings: WarningEvent[] = [];
		const dmSep = new DownloadManager();
		dmSep.onWarning((w) => warnings.push(w));
		dmSep.addFile({
			id: "demux-sep",
			url: `${server.url}/master.m3u8`,
			directory: TEST_DIR,
			fileName: "movie.m3u8",
			hls: { demuxedWithoutFfmpeg: "separate" },
		});
		const sepDone = new Promise<void>((resolve) => dmSep.onComplete(() => resolve()));
		dmSep.start();
		await sepDone;

		expect(readFileSync(path.join(TEST_DIR, "movie.video.ts"), "utf8")).toBe("VIDEO");
		expect(readFileSync(path.join(TEST_DIR, "movie.audio.aac"), "utf8")).toBe("AUDIO");
		expect(warnings.some((w) => w.code === "FFMPEG_UNAVAILABLE_SEPARATE_OUTPUT")).toBe(true);
	});

	it("should invoke ffmpeg via spawn with shell: false and -c copy and clean up temp dir (CA-08)", async () => {
		const master = [
			"#EXTM3U",
			'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",NAME="PT",LANGUAGE="pt",DEFAULT=YES,URI="audio.m3u8"',
			'#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360,AUDIO="a1"',
			"video.m3u8",
		].join("\n");
		const videoPl = ["#EXTM3U", "#EXTINF:2.0,", "v0.ts", "#EXT-X-ENDLIST"].join("\n");
		const audioPl = ["#EXTM3U", "#EXTINF:2.0,", "a0.aac", "#EXT-X-ENDLIST"].join("\n");

		const server = await startHlsServer((req, res) => {
			if (req.url === "/master.m3u8") {
				res.writeHead(200);
				res.end(master);
			} else if (req.url === "/video.m3u8") {
				res.writeHead(200);
				res.end(videoPl);
			} else if (req.url === "/audio.m3u8") {
				res.writeHead(200);
				res.end(audioPl);
			} else if (req.url === "/v0.ts") {
				res.writeHead(200);
				res.end(Buffer.from("VIDEO"));
			} else if (req.url === "/a0.aac") {
				res.writeHead(200);
				res.end(Buffer.from("AUDIO"));
			} else {
				res.writeHead(404);
				res.end();
			}
		});
		serversToClose.push(server);

		const spawnSpy = vi.spyOn(childProcess, "spawn").mockImplementation((_cmd, args) => {
			const child = new EventEmitter() as childProcess.ChildProcess;
			(child as unknown as { stderr: EventEmitter }).stderr = new EventEmitter();
			child.kill = vi.fn(() => true);
			const argsList = (args ?? []) as string[];
			if (argsList.includes("-c") && argsList.includes("copy")) {
				const outPath = argsList.at(-1);
				if (outPath) {
					writeFileSync(outPath, "REMUXED-MP4");
				}
			}
			queueMicrotask(() => child.emit("close", 0));
			return child;
		});

		const dm = new DownloadManager();
		dm.addFile({
			id: "demux-remux",
			url: `${server.url}/master.m3u8`,
			directory: TEST_DIR,
			fileName: "final.m3u8",
			hls: { remux: "auto" },
		});

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await done;

		const remuxCall = spawnSpy.mock.calls.find((call) => Array.isArray(call[1]) && call[1].includes("-c"));
		expect(remuxCall).toBeDefined();
		expect(remuxCall?.[2]).toMatchObject({ shell: false });
		expect(remuxCall?.[1]).toContain("copy");
		expect(readFileSync(path.join(TEST_DIR, "final.mp4"), "utf8")).toBe("REMUXED-MP4");
		expect(existsSync(path.join(TEST_DIR, ".hls-demux-remux"))).toBe(false);
	});

	it("should detect HLS at runtime via Content-Type for URLs without .m3u8 extension (T-031)", async () => {
		const playlist = ["#EXTM3U", "#EXTINF:2.0,", "chunk0.ts", "#EXT-X-ENDLIST"].join("\n");
		const server = await startHlsServer((req, res) => {
			if (req.url === "/stream?id=123") {
				res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
				res.end(playlist);
			} else if (req.url === "/chunk0.ts") {
				res.writeHead(200, { "Content-Type": "video/mp2t" });
				res.end(Buffer.from("DYNAMIC-HLS"));
			} else {
				res.writeHead(404);
				res.end();
			}
		});
		serversToClose.push(server);

		const dm = new DownloadManager();
		dm.addFile({
			id: "dynamic-hls",
			url: `${server.url}/stream?id=123`,
			directory: TEST_DIR,
			fileName: "dynamic.ts",
		});

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await done;

		expect(dm.getStatus("dynamic-hls")).toBe(DownloadStatus.COMPLETED);
		expect(readFileSync(path.join(TEST_DIR, "dynamic.ts"), "utf8")).toBe("DYNAMIC-HLS");
	});

	it("should retry transient 503 segment errors with exponential backoff (T-032)", async () => {
		let seg0Attempts = 0;
		const playlist = ["#EXTM3U", "#EXTINF:2.0,", "flaky.ts", "#EXT-X-ENDLIST"].join("\n");
		const server = await startHlsServer((req, res) => {
			if (req.url === "/flaky.m3u8") {
				res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
				res.end(playlist);
			} else if (req.url === "/flaky.ts") {
				seg0Attempts++;
				if (seg0Attempts <= 2) {
					res.writeHead(503, { "Content-Type": "text/plain" });
					res.end("temporary error");
				} else {
					res.writeHead(200, { "Content-Type": "video/mp2t" });
					res.end(Buffer.from("RECOVERED"));
				}
			} else {
				res.writeHead(404);
				res.end();
			}
		});
		serversToClose.push(server);

		const retries: number[] = [];
		const dm = new DownloadManager();
		dm.onRetry((event) => retries.push(event.attempt));
		dm.addFile({
			id: "flaky-hls",
			url: `${server.url}/flaky.m3u8`,
			directory: TEST_DIR,
			fileName: "flaky.ts",
			retry: { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 40 },
			hls: { remux: "never" },
		});

		const done = new Promise<void>((resolve) => dm.onComplete(() => resolve()));
		dm.start();
		await done;

		expect(seg0Attempts).toBe(3);
		expect(retries).toEqual([1, 2]);
		expect(dm.getStatus("flaky-hls")).toBe(DownloadStatus.COMPLETED);
		expect(readFileSync(path.join(TEST_DIR, "flaky.ts"), "utf8")).toBe("RECOVERED");
	});
});
