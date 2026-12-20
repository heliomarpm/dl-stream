/** biome-ignore-all lint/suspicious/noConsole: web demo server */
import { createCipheriv, createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import DownloadManager, { DownloadStatus, inspectHls, JsonFileStore, type QueueSnapshot } from "../../src";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const DEMO_DIR = path.resolve(process.cwd(), "output_demo_web");
const FILES_DIR = path.join(DEMO_DIR, "files");
const STATE_PATH = path.join(DEMO_DIR, ".dl-state.json");
const DEMO_WEB_PORT = Number.parseInt(process.env.DEMO_WEB_PORT ?? "43125", 10);
const BASE_URL = `http://127.0.0.1:${DEMO_WEB_PORT}`;

const ARCHIVE_SIZE = 1_200_000;
const PHOTO_SIZE = 600_000;
const FLAKY_SIZE = 300_000;
const MISSING_SIZE = 120_000;
const HLS_SEGMENTS = 8;
const HLS_SEG_SIZE = 64_000;

const AES_KEY = Buffer.from("0123456789abcdef0123456789abcdef", "hex");
const AES_IV = Buffer.from("abcdef0123456789abcdef0123456789", "hex");

interface DemoConfig {
	concurrency: number;
	groupConcurrency: number;
	hlsQuality: 1080 | 480;
}

interface LogEntry {
	id: number;
	time: string;
	level: "info" | "warn" | "error" | "success" | "retry";
	text: string;
}

interface RestoreInfo {
	restoredFiles: number;
	restoredGroups: number;
	reconciledFiles: number;
	timestamp: string;
}

interface ActionPayload {
	action?: string;
	targetId?: string;
	concurrency?: number;
	groupConcurrency?: number;
	hlsQuality?: number;
	allowMissing?: boolean;
	enableMissing?: boolean;
}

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

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	const parsed = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(parsed)) {
		return fallback;
	}
	return Math.max(min, Math.min(max, Math.round(parsed)));
}

function nowTime(): string {
	return new Date().toLocaleTimeString("pt-BR", { hour12: false });
}

function getContentType(filePath: string): string {
	if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
	if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
	if (filePath.endsWith(".js")) return "application/javascript; charset=utf-8";
	if (filePath.endsWith(".json")) return "application/json; charset=utf-8";
	if (filePath.endsWith(".svg")) return "image/svg+xml";
	return "application/octet-stream";
}

function readJsonBody(req: http.IncomingMessage): Promise<ActionPayload> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let total = 0;
		req.on("data", (chunk: Buffer) => {
			total += chunk.length;
			if (total > 64_000) {
				reject(new Error("Payload too large"));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => {
			if (chunks.length === 0) {
				resolve({});
				return;
			}
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as ActionPayload);
			} catch {
				reject(new Error("Invalid JSON body"));
			}
		});
		req.on("error", reject);
	});
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
	const data = JSON.stringify(body);
	res.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
	});
	res.end(data);
}

// Embedded mock assets
const archiveBuffer = makeDeterministicBuffer(ARCHIVE_SIZE, 7);
const archiveSha256 = createHash("sha256").update(archiveBuffer).digest("hex");
const photoBuffer = makeDeterministicBuffer(PHOTO_SIZE, 19);
const flakyBuffer = makeDeterministicBuffer(FLAKY_SIZE, 43);
const missingBuffer = makeDeterministicBuffer(MISSING_SIZE, 99);
const hlsPlain = Array.from({ length: HLS_SEGMENTS }, (_, i) => makeDeterministicBuffer(HLS_SEG_SIZE, i + 10));
const hlsEncrypted = hlsPlain.map((seg) => encryptAes128(seg));

const masterPlaylist = [
	"#EXTM3U",
	"#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080",
	"1080p.m3u8",
	"#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480",
	"480p.m3u8",
].join("\n");

const mediaPlaylist = [
	"#EXTM3U",
	"#EXT-X-TARGETDURATION:4",
	`#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x${AES_IV.toString("hex")}`,
	...Array.from({ length: HLS_SEGMENTS }, (_, i) => `#EXTINF:4.0,\nseg-${i}.ts`),
	"#EXT-X-ENDLIST",
].join("\n");

let allowMissing = false;
let flakyAttempts = 0;
let config: DemoConfig = {
	concurrency: 2,
	groupConcurrency: 2,
	hlsQuality: 1080,
};
let hlsVariants: Array<{ height?: number; width?: number; bandwidth: number; uri: string }> = [];
let restoreCount = 0;
let lastRestore: RestoreInfo | null = null;
let logSeq = 1;
const logs: LogEntry[] = [];
const speeds = new Map<string, string>();
const sseClients = new Set<http.ServerResponse>();
let broadcastTimer: ReturnType<typeof setTimeout> | null = null;
let dm: DownloadManager;
let store: JsonFileStore;

function pushLog(level: LogEntry["level"], text: string): void {
	logs.push({ id: logSeq++, time: nowTime(), level, text });
	if (logs.length > 60) {
		logs.shift();
	}
}

function buildStatePayload(): {
	mode: "node-live";
	version: string;
	snapshot: QueueSnapshot;
	speeds: Record<string, string>;
	logs: LogEntry[];
	config: DemoConfig;
	allowMissing: boolean;
	hlsVariants: Array<{ height?: number; width?: number; bandwidth: number; uri: string }>;
	restoreCount: number;
	lastRestore: RestoreInfo | null;
} {
	return {
		mode: "node-live",
		version: "0.2.0",
		snapshot: dm.getSnapshot(),
		speeds: Object.fromEntries(speeds.entries()),
		logs,
		config,
		allowMissing,
		hlsVariants,
		restoreCount,
		lastRestore,
	};
}

function flushBroadcast(): void {
	broadcastTimer = null;
	if (sseClients.size === 0) {
		return;
	}
	const frame = `event: state\ndata: ${JSON.stringify(buildStatePayload())}\n\n`;
	for (const client of sseClients) {
		if (client.destroyed) {
			sseClients.delete(client);
			continue;
		}
		client.write(frame);
	}
}

function broadcast(immediate = false): void {
	if (immediate) {
		if (broadcastTimer) {
			clearTimeout(broadcastTimer);
			broadcastTimer = null;
		}
		flushBroadcast();
		return;
	}
	if (!broadcastTimer) {
		broadcastTimer = setTimeout(flushBroadcast, 120);
	}
}

function attachListeners(manager: DownloadManager): void {
	manager.onProgress((p) => {
		if (p.fileId) {
			speeds.set(p.fileId, `${p.speed.value} ${p.speed.unit}`.trim());
		}
		broadcast(false);
	});
	manager.onRetry((r) => {
		pushLog("retry", `[RETRY] ${r.fileId} tentativa ${r.attempt}/${r.maxAttempts} em ${r.delayMs}ms`);
		broadcast(true);
	});
	manager.onWarning((w) => {
		pushLog("warn", `[WARN] ${w.code}: ${w.fileId ?? "global"}`);
		broadcast(true);
	});
	manager.onError((e) => {
		pushLog("error", `[ERROR] ${e.fileId}: ${e.error.message}`);
		broadcast(true);
	});
	manager.onStatusChange((s) => {
		if (s.scope === "root") {
			const level: LogEntry["level"] = s.status === DownloadStatus.COMPLETED ? "success" : s.status === DownloadStatus.PARTIAL ? "warn" : "info";
			pushLog(level, `[ROOT] ${s.previousStatus} → ${s.status}`);
		} else if (s.scope === "file" && s.status === DownloadStatus.COMPLETED) {
			if (s.fileId) {
				speeds.delete(s.fileId);
			}
			pushLog("success", `[DONE] ${s.fileId ?? "arquivo"} concluído`);
		} else if (s.scope === "file" && s.status === DownloadStatus.PAUSED) {
			if (s.fileId) {
				speeds.delete(s.fileId);
			}
		}
		broadcast(true);
	});
	manager.onComplete(() => {
		pushLog("success", `[COMPLETE] Fila finalizada (${manager.getSnapshot().status})`);
		broadcast(true);
	});
}

function createManager(): DownloadManager {
	store = new JsonFileStore(STATE_PATH);
	const manager = new DownloadManager({
		concurrency: config.concurrency,
		persistence: {
			store,
			flushIntervalMs: 150,
			onResumeUnsupported: "restart",
		},
	});
	attachListeners(manager);
	return manager;
}

async function seedQueue(manager: DownloadManager): Promise<void> {
	try {
		const info = await inspectHls(`${BASE_URL}/mock/hls/master.m3u8`);
		hlsVariants = info.variants.map((v) => ({
			height: v.resolution?.height,
			width: v.resolution?.width,
			bandwidth: v.bandwidth,
			uri: v.uri,
		}));
		pushLog("info", `[HLS] Inspecionado: ${info.variants.length} qualidades (${info.variants.map((v) => `${v.resolution?.height}p`).join(", ")})`);
	} catch (error) {
		pushLog("warn", `[HLS] Falha ao inspecionar master.m3u8: ${(error as Error).message}`);
	}

	manager.addFile({
		id: "archive",
		url: `${BASE_URL}/mock/files/archive.bin`,
		directory: FILES_DIR,
		fileName: "archive.bin",
		checksum: { algorithm: "sha256", value: archiveSha256 },
		maxBytesPerSecond: 400_000,
	});

	manager.addGroup({
		id: "assets",
		name: "assets",
		concurrency: config.groupConcurrency,
		directory: path.join(FILES_DIR, "assets"),
		files: [
			{ id: "photo-1", url: `${BASE_URL}/mock/files/photo-1.bin`, fileName: "photo-1.bin" },
			{ id: "flaky", url: `${BASE_URL}/mock/files/flaky.bin`, fileName: "flaky.bin", retry: { maxAttempts: 3, baseDelayMs: 250 } },
			{ id: "missing", url: `${BASE_URL}/mock/files/missing.bin`, fileName: "missing.bin", retry: { maxAttempts: 1 } },
		],
	});

	manager.addFile({
		id: "hls-video",
		url: `${BASE_URL}/mock/hls/master.m3u8`,
		directory: path.join(FILES_DIR, "hls"),
		fileName: `demo-${config.hlsQuality}p.m3u8`,
		hls: {
			quality: { height: config.hlsQuality },
			segmentConcurrency: 2,
			remux: "never",
		},
	});

	pushLog("info", `[QUEUE] Fila inicializada (global=${config.concurrency}, grupo=${config.groupConcurrency}, HLS=${config.hlsQuality}p)`);
}

function serveFileWithRange(req: http.IncomingMessage, res: http.ServerResponse, data: Buffer, etag: string, chunkDelayMs: number): void {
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
}

function handleMockRoute(pathname: string, req: http.IncomingMessage, res: http.ServerResponse): boolean {
	if (pathname === "/mock/files/archive.bin") {
		serveFileWithRange(req, res, archiveBuffer, `"archive-${archiveSha256.slice(0, 8)}"`, 24);
		return true;
	}
	if (pathname === "/mock/files/photo-1.bin") {
		serveFileWithRange(req, res, photoBuffer, '"photo-v1"', 28);
		return true;
	}
	if (pathname === "/mock/files/flaky.bin") {
		flakyAttempts++;
		if (flakyAttempts <= 2) {
			res.writeHead(503, "Service Unavailable");
			res.end("Transient server error");
			return true;
		}
		serveFileWithRange(req, res, flakyBuffer, '"flaky-v1"', 20);
		return true;
	}
	if (pathname === "/mock/files/missing.bin") {
		if (!allowMissing) {
			res.writeHead(404, "Not Found");
			res.end("File temporarily unavailable");
			return true;
		}
		serveFileWithRange(req, res, missingBuffer, '"missing-v1"', 20);
		return true;
	}
	if (pathname === "/mock/hls/master.m3u8") {
		res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
		res.end(masterPlaylist);
		return true;
	}
	if (pathname === "/mock/hls/1080p.m3u8" || pathname === "/mock/hls/480p.m3u8") {
		res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
		res.end(mediaPlaylist);
		return true;
	}
	if (pathname === "/mock/hls/key.bin") {
		res.writeHead(200, { "Content-Type": "application/octet-stream" });
		res.end(AES_KEY);
		return true;
	}
	if (pathname.startsWith("/mock/hls/seg-") && pathname.endsWith(".ts")) {
		const idx = Number.parseInt(pathname.slice("/mock/hls/seg-".length, -".ts".length), 10);
		const seg = hlsEncrypted[idx];
		if (!seg) {
			res.writeHead(404);
			res.end();
			return true;
		}
		res.writeHead(200, { "Content-Type": "video/mp2t", "Content-Length": String(seg.length) });
		sendChunked(req, res, seg, 16_384, 35);
		return true;
	}
	return false;
}

async function handleAction(body: ActionPayload): Promise<void> {
	const action = body.action;
	const targetId = typeof body.targetId === "string" && body.targetId.length > 0 ? body.targetId : undefined;

	if (action === "start" || action === "resume") {
		if (targetId) {
			dm.start(targetId);
			pushLog("info", `[ACTION] Iniciado / retomado: ${targetId}`);
		} else {
			dm.start();
			pushLog("info", "[ACTION] Fila iniciada / retomada");
		}
		broadcast(true);
		return;
	}

	if (action === "pause") {
		dm.pause(targetId);
		pushLog("info", `[ACTION] Pausado: ${targetId ?? "tudo"}`);
		broadcast(true);
		return;
	}

	if (action === "cancel") {
		dm.cancel(targetId);
		pushLog("warn", `[ACTION] Cancelado: ${targetId ?? "tudo"}`);
		broadcast(true);
		return;
	}

	if (action === "retry") {
		if (body.enableMissing === true) {
			allowMissing = true;
			pushLog("info", "[MOCK] missing.bin habilitado (200 OK)");
		}
		dm.retry(targetId);
		pushLog("retry", `[ACTION] Retry solicitado: ${targetId ?? "falhas"}`);
		broadcast(true);
		return;
	}

	if (action === "toggleMissing") {
		allowMissing = typeof body.allowMissing === "boolean" ? body.allowMissing : !allowMissing;
		pushLog("info", `[MOCK] missing.bin → ${allowMissing ? "200 OK" : "404 Not Found"}`);
		broadcast(true);
		return;
	}

	if (action === "simulateRestart") {
		await dm.close();
		speeds.clear();
		dm = createManager();
		const res = await dm.restore();
		restoreCount++;
		lastRestore = {
			restoredFiles: res.restoredFiles,
			restoredGroups: res.restoredGroups,
			reconciledFiles: res.reconciledFiles,
			timestamp: nowTime(),
		};
		pushLog("info", `[RESTORE] files=${res.restoredFiles} groups=${res.restoredGroups} reconciled=${res.reconciledFiles}`);
		broadcast(true);
		return;
	}

	if (action === "configure") {
		config = {
			concurrency: clampInt(body.concurrency, 1, 4, config.concurrency),
			groupConcurrency: clampInt(body.groupConcurrency, 1, 3, config.groupConcurrency),
			hlsQuality: body.hlsQuality === 480 ? 480 : 1080,
		};
	}

	if (action === "reset" || action === "configure") {
		await dm.close();
		rmSync(DEMO_DIR, { recursive: true, force: true });
		flakyAttempts = 0;
		allowMissing = false;
		speeds.clear();
		lastRestore = null;
		dm = createManager();
		await seedQueue(dm);
		broadcast(true);
		return;
	}

	throw new Error(`Unknown action: ${String(action)}`);
}

const server = http.createServer(async (req, res) => {
	const pathname = (req.url ?? "/").split("?")[0] ?? "/";

	if (pathname.startsWith("/mock/") && handleMockRoute(pathname, req, res)) {
		return;
	}

	if (req.method === "GET" && pathname === "/api/health") {
		sendJson(res, 200, { mode: "node-live", version: "0.2.0" });
		return;
	}

	if (req.method === "GET" && pathname === "/api/state") {
		sendJson(res, 200, buildStatePayload());
		return;
	}

	if (req.method === "GET" && pathname === "/api/events") {
		res.writeHead(200, {
			"Content-Type": "text/event-stream; charset=utf-8",
			"Cache-Control": "no-cache",
			Connection: "keep-alive",
		});
		res.write(`event: state\ndata: ${JSON.stringify(buildStatePayload())}\n\n`);
		sseClients.add(res);
		req.on("close", () => {
			sseClients.delete(res);
		});
		return;
	}

	if (req.method === "POST" && pathname === "/api/action") {
		try {
			const body = await readJsonBody(req);
			await handleAction(body);
			sendJson(res, 200, buildStatePayload());
		} catch (error) {
			sendJson(res, 400, { error: (error as Error).message });
		}
		return;
	}

	if (req.method === "GET") {
		const targetName = pathname === "/" ? "index.html" : pathname.slice(1);
		if (targetName === "index.html" || targetName === "styles.css" || targetName === "app.js" || targetName === "logo.svg") {
			const fullPath = path.join(PUBLIC_DIR, targetName);
			if (existsSync(fullPath)) {
				const content = readFileSync(fullPath);
				res.writeHead(200, { "Content-Type": getContentType(fullPath), "Cache-Control": "no-store" });
				res.end(content);
				return;
			}
		}
	}

	res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
	res.end("Not Found");
});

async function main(): Promise<void> {
	await new Promise<void>((resolve, reject) => {
		server.on("error", reject);
		server.listen(DEMO_WEB_PORT, "127.0.0.1", () => resolve());
	});

	dm = createManager();
	const restored = await dm.restore();
	if (restored.restoredFiles > 0) {
		restoreCount = 1;
		lastRestore = {
			restoredFiles: restored.restoredFiles,
			restoredGroups: restored.restoredGroups,
			reconciledFiles: restored.reconciledFiles,
			timestamp: nowTime(),
		};
		pushLog("info", `[RESTORE] Estado restaurado do disco (files=${restored.restoredFiles}, groups=${restored.restoredGroups}, reconciled=${restored.reconciledFiles})`);
		try {
			const info = await inspectHls(`${BASE_URL}/mock/hls/master.m3u8`);
			hlsVariants = info.variants.map((v) => ({
				height: v.resolution?.height,
				width: v.resolution?.width,
				bandwidth: v.bandwidth,
				uri: v.uri,
			}));
		} catch {
			// Ignore HLS re-inspect failure on restore
		}
	} else {
		await seedQueue(dm);
	}

	console.log(`@heliomarpm/dl-stream v0.2.0 — Web Demo (Node.js Live)`);
	console.log(`Abra ${BASE_URL} no navegador (Ctrl+C para encerrar).`);

	let shuttingDown = false;
	const shutdown = async () => {
		if (shuttingDown) return;
		shuttingDown = true;
		console.log("\nEncerrando servidor e salvando estado...");
		if (broadcastTimer) clearTimeout(broadcastTimer);
		for (const client of sseClients) {
			client.end();
		}
		sseClients.clear();
		await dm.close();
		server.close(() => process.exit(0));
	};

	process.on("SIGINT", () => void shutdown());
	process.on("SIGTERM", () => void shutdown());
}

void main();
