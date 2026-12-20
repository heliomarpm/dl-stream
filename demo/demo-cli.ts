/** biome-ignore-all lint/suspicious/noConsole: interactive CLI demo */
import { createCipheriv, createHash } from "node:crypto";
import { rmSync } from "node:fs";
import http from "node:http";
import path from "node:path";

import DownloadManager, { DownloadStatus, inspectHls, JsonFileStore, type QueueSnapshot } from "../src";

const DEMO_DIR = "./output_demo";
const FILES_DIR = path.join(DEMO_DIR, "files");
const STATE_PATH = path.join(DEMO_DIR, ".dl-state.json");
const DEMO_PORT = Number.parseInt(process.env.DEMO_PORT ?? "43123", 10);
const AUTO_MODE = process.argv.includes("--auto");
const RESET_MODE = process.argv.includes("--reset");

const ARCHIVE_SIZE = 1_200_000;
const PHOTO_SIZE = 600_000;
const FLAKY_SIZE = 300_000;
const HLS_SEGMENTS = 8;
const HLS_SEG_SIZE = 64_000;

const AES_KEY = Buffer.from("0123456789abcdef0123456789abcdef", "hex");
const AES_IV = Buffer.from("abcdef0123456789abcdef0123456789", "hex");

function makeDeterministicBuffer(size: number, seed: number): Buffer {
	const buf = Buffer.allocUnsafe(size);
	for (let i = 0; i < size; i++) {
		buf[i] = (i * 31 + seed) & 0xff;
	}
	return buf;
}

function encryptAes128(data: Buffer): Buffer {
	const cipher = createCipheriv("aes-128-cbc", AES_KEY, AES_IV);
	return Buffer.concat([cipher.update(data), cipher.final()]);
}

function sendChunked(req: http.IncomingMessage, res: http.ServerResponse, payload: Buffer, chunkSize: number, delayMs: number): void {
	let offset = 0;
	let closed = false;
	req.on("close", () => {
		closed = true;
	});

	const writeNext = () => {
		if (closed || res.destroyed) {
			return;
		}
		if (offset >= payload.length) {
			res.end();
			return;
		}
		const slice = payload.subarray(offset, offset + chunkSize);
		offset += slice.length;
		res.write(slice);
		setTimeout(writeNext, delayMs);
	};

	writeNext();
}

interface DemoServer {
	url: string;
	allowMissing: boolean;
	close: () => Promise<void>;
}

async function startDemoServer(): Promise<DemoServer> {
	const archive = makeDeterministicBuffer(ARCHIVE_SIZE, 7);
	const archiveSha256 = createHash("sha256").update(archive).digest("hex");
	const photo = makeDeterministicBuffer(PHOTO_SIZE, 19);
	const flaky = makeDeterministicBuffer(FLAKY_SIZE, 43);
	const missing = makeDeterministicBuffer(120_000, 99);
	const hlsPlain = Array.from({ length: HLS_SEGMENTS }, (_, i) => makeDeterministicBuffer(HLS_SEG_SIZE, i + 10));
	const hlsEncrypted = hlsPlain.map((seg) => encryptAes128(seg));

	const masterPlaylist = [
		"#EXTM3U",
		"#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080",
		"1080p.m3u8",
		"#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480",
		"480p.m3u8",
	].join("\n");

	const makeMediaPlaylist = () =>
		[
			"#EXTM3U",
			"#EXT-X-TARGETDURATION:4",
			`#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x${AES_IV.toString("hex")}`,
			...Array.from({ length: HLS_SEGMENTS }, (_, i) => `#EXTINF:4.0,\nseg-${i}.ts`),
			"#EXT-X-ENDLIST",
		].join("\n");

	let flakyAttempts = 0;

	const state: DemoServer = {
		url: `http://127.0.0.1:${DEMO_PORT}`,
		allowMissing: false,
		close: async () => {},
	};

	const serveFileWithRange = (req: http.IncomingMessage, res: http.ServerResponse, data: Buffer, etag: string, chunkDelayMs: number) => {
		res.setHeader("ETag", etag);
		res.setHeader("Accept-Ranges", "bytes");
		const rangeHeader = req.headers.range;
		if (rangeHeader) {
			const match = rangeHeader.match(/bytes=(\d+)-/);
			const start = match?.[1] ? Number.parseInt(match[1], 10) : 0;
			if (start >= data.length) {
				res.writeHead(416, { "Content-Range": `bytes */${data.length}` });
				res.end();
				return;
			}
			const slice = data.subarray(start);
			res.writeHead(206, {
				"Content-Range": `bytes ${start}-${data.length - 1}/${data.length}`,
				"Content-Length": String(slice.length),
			});
			sendChunked(req, res, slice, 32_768, chunkDelayMs);
			return;
		}
		res.writeHead(200, { "Content-Length": String(data.length) });
		sendChunked(req, res, data, 32_768, chunkDelayMs);
	};

	const server = http.createServer((req, res) => {
		const pathname = (req.url ?? "/").split("?")[0];

		if (pathname === "/files/archive.bin") {
			serveFileWithRange(req, res, archive, `"archive-${archiveSha256.slice(0, 8)}"`, 18);
		} else if (pathname === "/files/photo-1.bin") {
			serveFileWithRange(req, res, photo, '"photo-v1"', 22);
		} else if (pathname === "/files/flaky.bin") {
			flakyAttempts++;
			if (flakyAttempts <= 2) {
				res.writeHead(503, "Service Unavailable");
				res.end("Transient server error");
				return;
			}
			serveFileWithRange(req, res, flaky, '"flaky-v1"', 15);
		} else if (pathname === "/files/missing.bin") {
			if (!state.allowMissing) {
				res.writeHead(404, "Not Found");
				res.end("File temporarily unavailable");
				return;
			}
			serveFileWithRange(req, res, missing, '"missing-v1"', 15);
		} else if (pathname === "/hls/master.m3u8") {
			res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
			res.end(masterPlaylist);
		} else if (pathname === "/hls/1080p.m3u8" || pathname === "/hls/480p.m3u8") {
			res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
			res.end(makeMediaPlaylist());
		} else if (pathname === "/hls/key.bin") {
			res.writeHead(200, { "Content-Type": "application/octet-stream" });
			res.end(AES_KEY);
		} else if (pathname?.startsWith("/hls/seg-") && pathname.endsWith(".ts")) {
			const idx = Number.parseInt(pathname.slice("/hls/seg-".length, -".ts".length), 10);
			const seg = hlsEncrypted[idx];
			if (!seg) {
				res.writeHead(404);
				res.end();
				return;
			}
			res.writeHead(200, { "Content-Type": "video/mp2t", "Content-Length": String(seg.length) });
			sendChunked(req, res, seg, 16_384, 30);
		} else if (pathname === "/meta") {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ archiveSha256 }));
		} else {
			res.writeHead(404);
			res.end();
		}
	});

	await new Promise<void>((resolve, reject) => {
		server.on("error", reject);
		server.listen(DEMO_PORT, "127.0.0.1", () => resolve());
	});

	state.close = () =>
		new Promise<void>((resolve, reject) => {
			server.close((err) => (err ? reject(err) : resolve()));
		});

	return state;
}

function renderBar(percentage: number, width = 22): string {
	const clamped = Math.max(0, Math.min(100, percentage));
	const filled = Math.round((clamped / 100) * width);
	return `${"█".repeat(filled)}${"░".repeat(width - filled)}`;
}

function formatStatus(status: DownloadStatus): string {
	const labels: Record<DownloadStatus, string> = {
		[DownloadStatus.QUEUED]: "QUEUED     ",
		[DownloadStatus.DOWNLOADING]: "DOWNLOADING",
		[DownloadStatus.PAUSED]: "PAUSED     ",
		[DownloadStatus.COMPLETED]: "COMPLETED  ",
		[DownloadStatus.PARTIAL]: "PARTIAL    ",
		[DownloadStatus.FAILED]: "FAILED     ",
		[DownloadStatus.CANCELED]: "CANCELED   ",
	};
	return labels[status] ?? status;
}

function formatBytes(bytes: number): string {
	if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(2)} MB`;
	if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${bytes} B`;
}

async function seedDemoQueue(dm: DownloadManager, serverUrl: string, logs: string[]): Promise<string> {
	const metaRes = await fetch(`${serverUrl}/meta`);
	const { archiveSha256 } = (await metaRes.json()) as { archiveSha256: string };

	const hlsInfo = await inspectHls(`${serverUrl}/hls/master.m3u8`);
	logs.push(`HLS inspected: ${hlsInfo.variants.length} variants (${hlsInfo.variants.map((v) => `${v.resolution?.height}p`).join(", ")})`);

	dm.addFile({
		id: "archive",
		url: `${serverUrl}/files/archive.bin`,
		directory: FILES_DIR,
		fileName: "archive.bin",
		checksum: { algorithm: "sha256", value: archiveSha256 },
		maxBytesPerSecond: 400_000,
	});

	const groupId = dm.addGroup({
		id: "assets",
		name: "assets",
		concurrency: 2,
		directory: path.join(FILES_DIR, "assets"),
		files: [
			{ id: "photo-1", url: `${serverUrl}/files/photo-1.bin`, fileName: "photo-1.bin" },
			{ id: "flaky", url: `${serverUrl}/files/flaky.bin`, fileName: "flaky.bin", retry: { maxAttempts: 3, baseDelayMs: 120 } },
			{ id: "missing", url: `${serverUrl}/files/missing.bin`, fileName: "missing.bin", retry: { maxAttempts: 1 } },
		],
	});

	dm.addFile({
		id: "hls-video",
		url: `${serverUrl}/hls/master.m3u8`,
		directory: path.join(FILES_DIR, "hls"),
		fileName: "demo-1080p.m3u8",
		hls: {
			quality: { height: 1080 },
			segmentConcurrency: 2,
			remux: "never",
		},
	});

	return groupId;
}

function attachLogListeners(dm: DownloadManager, logs: string[], speeds: Map<string, string>): void {
	const pushLog = (line: string) => {
		logs.push(line);
		if (logs.length > 6) {
			logs.shift();
		}
	};

	dm.onProgress((p) => {
		if (p.fileId) {
			speeds.set(p.fileId, `${p.speed.value} ${p.speed.unit}`.trim());
		}
	});
	dm.onRetry((r) => pushLog(`[RETRY] ${r.fileId} attempt ${r.attempt}/${r.maxAttempts} in ${r.delayMs}ms`));
	dm.onWarning((w) => pushLog(`[WARN]  ${w.code}: ${w.fileId ?? "global"}`));
	dm.onError((e) => pushLog(`[ERROR] ${e.fileId}: ${e.error.message}`));
	dm.onStatusChange((s) => {
		if (s.scope === "root") {
			pushLog(`[ROOT]  ${s.previousStatus} -> ${s.status}`);
		}
	});
}

let lastFrame = "";

function renderDashboard(snap: QueueSnapshot, speeds: Map<string, string>, logs: string[], banner: string): void {
	const maxWidth = Math.max(40, (process.stdout.columns ?? 80) - 1);
	const divider = "─".repeat(Math.min(78, maxWidth));
	const lines: string[] = [
		"@heliomarpm/dl-stream v0.2.0 — Interactive CLI Demo",
		banner,
		divider,
		`Root: ${formatStatus(snap.status)} | Overall: [${renderBar(snap.progress.percentage)}] ${snap.progress.percentage.toFixed(1)}% (${formatBytes(snap.progress.downloadedBytes)})`,
		`Summary: total=${snap.summary.total} queued=${snap.summary.queued} downloading=${snap.summary.downloading} paused=${snap.summary.paused} completed=${snap.summary.completed} failed=${snap.summary.failed} canceled=${snap.summary.canceled}`,
		divider,
	];

	for (const file of snap.files) {
		const pct = file.totalBytes > 0 ? (file.downloadedBytes / file.totalBytes) * 100 : file.status === DownloadStatus.COMPLETED ? 100 : 0;
		const speed = file.status === DownloadStatus.DOWNLOADING ? (speeds.get(file.id) ?? "") : "";
		const groupTag = file.groupId ? `[${file.groupId}] ` : "";
		lines.push(`${formatStatus(file.status)} ${renderBar(pct, 16)} ${pct.toFixed(0).padStart(3)}%  ${groupTag}${file.id}  ${speed}`);
	}

	lines.push(divider);
	lines.push("Events:");
	for (const entry of logs) {
		lines.push(`  ${entry}`);
	}
	lines.push(divider);
	lines.push("Keys: [p] Pause all  [r] Resume all  [g] Toggle group  [t] Retry failed  [c] Cancel  [x] Reset & quit  [q] Save & quit");

	const frame = `\x1b[H${lines.map((line) => `${line.slice(0, maxWidth)}\x1b[K`).join("\n")}\x1b[J`;
	if (frame === lastFrame) {
		return;
	}
	lastFrame = frame;
	process.stdout.write(frame);
}

async function runAutoDemo(server: DemoServer): Promise<void> {
	const store = new JsonFileStore(STATE_PATH);
	const logs: string[] = [];
	const speeds = new Map<string, string>();

	console.log("=== @heliomarpm/dl-stream v0.2.0 Automated CLI Demo ===");
	const dm1 = new DownloadManager({
		concurrency: 2,
		persistence: { store, flushIntervalMs: 150, onResumeUnsupported: "restart" },
	});
	attachLogListeners(dm1, logs, speeds);

	await seedDemoQueue(dm1, server.url, logs);
	console.log("1) Starting queue (archive + assets group + AES-128 HLS 1080p)...");
	dm1.start();

	await new Promise((r) => setTimeout(r, 450));
	console.log("2) Simulating abrupt pause & process shutdown (await dm.close())...");
	await dm1.close();
	const midSnap = dm1.getSnapshot();
	console.log(`   Saved state: ${formatBytes(midSnap.progress.downloadedBytes)} downloaded across ${midSnap.summary.total} items.`);

	// Fresh instance simulating restart
	const dm2 = new DownloadManager({
		concurrency: 2,
		persistence: { store, flushIntervalMs: 150, onResumeUnsupported: "restart" },
	});
	attachLogListeners(dm2, logs, speeds);
	const restoreResult = await dm2.restore();
	console.log(`3) Fresh instance restored: files=${restoreResult.restoredFiles}, groups=${restoreResult.restoredGroups}, reconciled=${restoreResult.reconciledFiles}`);

	const partialDone = new Promise<void>((resolve) => {
		const off = dm2.onComplete(() => {
			off();
			resolve();
		});
	});
	dm2.resume();
	await partialDone;

	const partialSnap = dm2.getSnapshot();
	console.log(`4) First pass finished with status=${partialSnap.status} (completed=${partialSnap.summary.completed}, failed=${partialSnap.summary.failed})`);

	// Flip server flag and retry failed item
	server.allowMissing = true;
	const finalDone = new Promise<void>((resolve) => {
		const off = dm2.onComplete(() => {
			off();
			resolve();
		});
	});
	console.log("5) Enabling /files/missing.bin and calling dm.retry()...");
	dm2.retry();
	await finalDone;

	const finalSnap = dm2.getSnapshot();
	console.log(`6) Final status=${finalSnap.status}, summary=${JSON.stringify(finalSnap.summary)}`);
	console.log("Events log:");
	for (const line of logs) {
		console.log(`   ${line}`);
	}
	await dm2.close();
}

async function runInteractiveDemo(server: DemoServer): Promise<void> {
	const store = new JsonFileStore(STATE_PATH);
	const logs: string[] = [];
	const speeds = new Map<string, string>();

	const dm = new DownloadManager({
		concurrency: 2,
		persistence: { store, flushIntervalMs: 200, onResumeUnsupported: "restart" },
	});
	attachLogListeners(dm, logs, speeds);

	const restored = await dm.restore();
	let banner: string;
	let groupId = "assets";

	if (restored.restoredFiles > 0) {
		banner = `Restored state from ${STATE_PATH} (files=${restored.restoredFiles}, groups=${restored.restoredGroups}, reconciled=${restored.reconciledFiles}). Press [r] to resume.`;
		logs.push(banner);
	} else {
		groupId = await seedDemoQueue(dm, server.url, logs);
		banner = "Fresh demo queue initialized. Press [r] to start downloading.";
	}

	lastFrame = "";
	process.stdout.write("\x1b[?1049h\x1b[?25l");

	const renderInterval = setInterval(() => {
		renderDashboard(dm.getSnapshot(), speeds, logs, banner);
	}, 150);

	renderDashboard(dm.getSnapshot(), speeds, logs, banner);

	let groupPaused = false;
	const cleanup = async (resetState: boolean) => {
		clearInterval(renderInterval);
		if (process.stdin.isTTY) {
			process.stdin.setRawMode(false);
		}
		process.stdin.pause();
		process.stdout.write("\x1b[?25h\x1b[?1049l");
		await dm.close();
		if (resetState) {
			rmSync(DEMO_DIR, { recursive: true, force: true });
			console.log("\nDemo state cleared.");
		} else {
			console.log(`\nState saved to ${STATE_PATH}. Run again to resume from disk!`);
		}
		await server.close();
		process.exit(0);
	};

	if (process.stdin.isTTY) {
		process.stdin.setRawMode(true);
	}
	process.stdin.resume();
	process.stdin.setEncoding("utf8");
	process.stdin.on("data", (key: string) => {
		if (key === "q" || key === "\u0003") {
			void cleanup(false);
		} else if (key === "x") {
			void cleanup(true);
		} else if (key === "p") {
			dm.pause();
			banner = "Paused all downloads.";
		} else if (key === "r") {
			dm.resume();
			banner = "Downloading / resumed all.";
		} else if (key === "g") {
			groupPaused = !groupPaused;
			if (groupPaused) {
				dm.pause(groupId);
				banner = `Paused group "${groupId}".`;
			} else {
				dm.resume(groupId);
				banner = `Resumed group "${groupId}".`;
			}
		} else if (key === "t") {
			server.allowMissing = true;
			dm.retry();
			banner = "Enabled missing.bin and retried failed items.";
		} else if (key === "c") {
			dm.cancel();
			banner = "Canceled all downloads.";
		}
	});
}

async function main(): Promise<void> {
	if (RESET_MODE) {
		rmSync(DEMO_DIR, { recursive: true, force: true });
	}
	const server = await startDemoServer();
	try {
		if (AUTO_MODE || !process.stdin.isTTY) {
			await runAutoDemo(server);
			await server.close();
		} else {
			await runInteractiveDemo(server);
		}
	} catch (error) {
		await server.close();
		throw error;
	}
}

void main();
