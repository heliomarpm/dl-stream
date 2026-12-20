const STORAGE_KEY = "dl-stream-demo-state-v1";
const ARCHIVE_SIZE = 1_200_000;
const PHOTO_SIZE = 600_000;
const FLAKY_SIZE = 300_000;
const MISSING_SIZE = 120_000;
const HLS_SEGMENTS = 8;
const HLS_SEG_SIZE = 64_000;

const ITEM_META = {
	archive: {
		label: "archive.bin",
		badges: ["SHA-256", "400 KB/s"],
	},
	"hls-video": {
		label: "demo-hls.m3u8",
		badges: ["HLS AES-128", "8 segs"],
	},
	"photo-1": {
		label: "photo-1.bin",
		badges: ["Range 206"],
	},
	flaky: {
		label: "flaky.bin",
		badges: ["Auto-Retry 503"],
	},
	missing: {
		label: "missing.bin",
		badges: ["404 → Partial"],
	},
};

const els = {
	engineBadge: document.getElementById("engine-badge"),
	btnStart: document.getElementById("btn-start"),
	btnPause: document.getElementById("btn-pause"),
	btnCancel: document.getElementById("btn-cancel"),
	btnRetry: document.getElementById("btn-retry"),
	btnRestart: document.getElementById("btn-restart"),
	btnReset: document.getElementById("btn-reset"),
	cfgConcurrency: document.getElementById("cfg-concurrency"),
	cfgGroupConcurrency: document.getElementById("cfg-group-concurrency"),
	cfgHlsQuality: document.getElementById("cfg-hls-quality"),
	chkSimulate404: document.getElementById("chk-simulate-404"),
	kpiRootStatus: document.getElementById("kpi-root-status"),
	kpiProgressPct: document.getElementById("kpi-progress-pct"),
	kpiProgressBar: document.getElementById("kpi-progress-bar"),
	kpiBytes: document.getElementById("kpi-bytes"),
	kpiSummaryMain: document.getElementById("kpi-summary-main"),
	kpiSummaryDetail: document.getElementById("kpi-summary-detail"),
	kpiStoreName: document.getElementById("kpi-store-name"),
	kpiRestoreInfo: document.getElementById("kpi-restore-info"),
	standaloneList: document.getElementById("standalone-list"),
	groupList: document.getElementById("group-list"),
	groupMeta: document.getElementById("group-meta"),
	logFeed: document.getElementById("log-feed"),
	snapshotJson: document.getElementById("snapshot-json"),
	codeSnippet: document.getElementById("code-snippet"),
	btnCopySnapshot: document.getElementById("btn-copy-snapshot"),
	btnCopyCode: document.getElementById("btn-copy-code"),
	installCmd: document.getElementById("install-cmd"),
	btnCopyInstall: document.getElementById("btn-copy-install"),
};

let activeState = null;
let engineAdapter = null;
let lastCodeKey = "";

function nowTime() {
	return new Date().toLocaleTimeString("pt-BR", { hour12: false });
}

function formatBytes(bytes) {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
	if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(2)} MB`;
	if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${Math.round(bytes)} B`;
}

function escapeHtml(text) {
	return String(text)
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}

function buildCodeSnippet(config) {
	return `import DownloadManager, { JsonFileStore, inspectHls } from "@heliomarpm/dl-stream";

const store = new JsonFileStore("./output/.dl-state.json");
const dm = new DownloadManager({
	concurrency: ${config.concurrency},
	persistence: { store, flushIntervalMs: 150, onResumeUnsupported: "restart" },
});

const hlsInfo = await inspectHls("https://example.com/hls/master.m3u8");
console.log("Variantes HLS:", hlsInfo.variants.length);

dm.addFile({
	id: "archive",
	url: "https://example.com/files/archive.bin",
	directory: "./output",
	checksum: { algorithm: "sha256", value: "<sha256>" },
	maxBytesPerSecond: 400_000,
});

dm.addGroup({
	id: "assets",
	name: "assets",
	concurrency: ${config.groupConcurrency},
	directory: "./output/assets",
	files: [
		{ id: "photo-1", url: "https://example.com/files/photo-1.bin" },
		{ id: "flaky", url: "https://example.com/files/flaky.bin", retry: { maxAttempts: 3, baseDelayMs: 250 } },
		{ id: "missing", url: "https://example.com/files/missing.bin", retry: { maxAttempts: 1 } },
	],
});

dm.addFile({
	id: "hls-video",
	url: "https://example.com/hls/master.m3u8",
	directory: "./output/hls",
	hls: {
		quality: { height: ${config.hlsQuality} },
		segmentConcurrency: 2,
		remux: "never",
	},
});

dm.start();`;
}

const itemCards = new Map();

function createItemCard(file) {
	const meta = ITEM_META[file.id] ?? { label: file.id, badges: [] };
	const article = document.createElement("article");
	article.className = "item-card";
	article.dataset.fileId = file.id;

	const top = document.createElement("div");
	top.className = "item-top";

	const titleGroup = document.createElement("div");
	titleGroup.className = "item-title-group";

	const nameEl = document.createElement("span");
	nameEl.className = "item-name";
	nameEl.textContent = meta.label;

	const badgesEl = document.createElement("span");
	badgesEl.className = "item-badges";
	badgesEl.style.display = "inline-flex";
	badgesEl.style.alignItems = "center";
	badgesEl.style.gap = "6px";
	badgesEl.style.flexWrap = "wrap";

	titleGroup.append(nameEl, badgesEl);

	const statusEl = document.createElement("span");
	statusEl.className = "status-pill";
	top.append(titleGroup, statusEl);

	const track = document.createElement("div");
	track.className = "progress-track";

	const progressBarEl = document.createElement("div");
	progressBarEl.className = "progress-fill";
	progressBarEl.style.width = "0%";
	track.append(progressBarEl);

	const bottom = document.createElement("div");
	bottom.className = "item-bottom";

	const metricsEl = document.createElement("span");
	metricsEl.className = "mono item-metrics";

	const actions = document.createElement("div");
	actions.className = "mini-actions";

	const makeBtn = (action, label, extraClass = "") => {
		const btn = document.createElement("button");
		btn.type = "button";
		btn.className = `btn btn-sm${extraClass ? ` ${extraClass}` : ""}`;
		btn.textContent = label;
		btn.addEventListener("click", () => {
			void runAction({ action, targetId: file.id });
		});
		return btn;
	};

	const btnResume = makeBtn("resume", "Iniciar");
	const btnPause = makeBtn("pause", "Pausar");
	const btnRetry = makeBtn("retry", "Retry");
	const btnCancel = makeBtn("cancel", "Cancelar", "btn-danger");
	actions.append(btnResume, btnPause, btnRetry, btnCancel);
	bottom.append(metricsEl, actions);

	const errorEl = document.createElement("div");
	errorEl.className = "item-error mono";
	errorEl.hidden = true;

	article.append(top, track, bottom, errorEl);

	return {
		el: article,
		badgesEl,
		badgesKey: "",
		statusEl,
		progressBarEl,
		metricsEl,
		errorEl,
		btnResume,
		btnPause,
		btnRetry,
		btnCancel,
	};
}

function updateItemCard(card, file, speeds, hlsQuality) {
	const meta = ITEM_META[file.id] ?? { label: file.id, badges: [] };
	const pct = file.totalBytes > 0 ? Math.min(100, (file.downloadedBytes / file.totalBytes) * 100) : file.status === "completed" ? 100 : 0;
	const speed = file.status === "downloading" ? (speeds[file.id] ?? "") : "";
	const badges = file.id === "hls-video" ? [`${hlsQuality}p`, ...meta.badges] : meta.badges;
	const nextBadgesKey = badges.join("|");

	if (card.badgesKey !== nextBadgesKey) {
		card.badgesKey = nextBadgesKey;
		card.badgesEl.replaceChildren(
			...badges.map((b) => {
				const span = document.createElement("span");
				span.className = "feat-badge";
				span.textContent = b;
				return span;
			})
		);
	}

	const statusText = file.status.toUpperCase();
	if (card.statusEl.textContent !== statusText) {
		card.statusEl.textContent = statusText;
	}
	const statusClass = `status-pill status-${file.status}`;
	if (card.statusEl.className !== statusClass) {
		card.statusEl.className = statusClass;
	}

	const barClass = `progress-fill ${file.status}`;
	if (card.progressBarEl.className !== barClass) {
		card.progressBarEl.className = barClass;
	}
	card.progressBarEl.style.width = `${pct.toFixed(1)}%`;

	const metricsText = `${pct.toFixed(0)}% · ${formatBytes(file.downloadedBytes)} / ${formatBytes(file.totalBytes)}${speed ? ` · ${speed}` : ""}`;
	if (card.metricsEl.textContent !== metricsText) {
		card.metricsEl.textContent = metricsText;
	}

	card.btnResume.hidden = !(file.status === "queued" || file.status === "paused");
	card.btnPause.hidden = !(file.status === "downloading" || file.status === "queued");
	card.btnRetry.hidden = !(file.status === "failed" || file.status === "canceled");
	card.btnCancel.hidden = !(file.status === "downloading" || file.status === "queued" || file.status === "paused");

	const errMsg = file.error?.message ?? "";
	if (errMsg) {
		card.errorEl.hidden = false;
		if (card.errorEl.textContent !== errMsg) {
			card.errorEl.textContent = errMsg;
		}
	} else {
		card.errorEl.hidden = true;
	}
}

function syncItemList(container, files, speeds, hlsQuality) {
	const presentIds = new Set();
	for (const file of files) {
		presentIds.add(file.id);
		let card = itemCards.get(file.id);
		if (!card) {
			card = createItemCard(file);
			itemCards.set(file.id, card);
		}
		updateItemCard(card, file, speeds, hlsQuality);
		if (card.el.parentElement !== container) {
			container.append(card.el);
		}
	}

	for (const child of Array.from(container.children)) {
		const id = child instanceof HTMLElement ? child.dataset.fileId : undefined;
		if (!id || !presentIds.has(id)) {
			child.remove();
			if (id) {
				itemCards.delete(id);
			}
		}
	}
}

function render(state) {
	activeState = state;
	const { mode, snapshot, speeds, logs, config, allowMissing, restoreCount, lastRestore } = state;

	// Engine badge
	if (mode === "node-live") {
		els.engineBadge.textContent = "Motor: Node.js Live (SSE)";
		els.engineBadge.className = "engine-badge live";
		els.kpiStoreName.textContent = "JsonFileStore";
	} else {
		els.engineBadge.textContent = "Motor: Browser Sandbox (Vercel)";
		els.engineBadge.className = "engine-badge sandbox";
		els.kpiStoreName.textContent = "localStorage";
	}

	// Sync selects and checkbox only if unfocused
	if (document.activeElement !== els.cfgConcurrency) {
		els.cfgConcurrency.value = String(config.concurrency);
	}
	if (document.activeElement !== els.cfgGroupConcurrency) {
		els.cfgGroupConcurrency.value = String(config.groupConcurrency);
	}
	if (document.activeElement !== els.cfgHlsQuality) {
		els.cfgHlsQuality.value = String(config.hlsQuality);
	}
	if (document.activeElement !== els.chkSimulate404) {
		els.chkSimulate404.checked = !allowMissing;
	}

	// KPI cards
	const rootStatus = snapshot.status ?? "queued";
	els.kpiRootStatus.textContent = rootStatus.toUpperCase();
	els.kpiRootStatus.className = `status-pill status-${rootStatus}`;

	const pct = snapshot.progress?.percentage ?? 0;
	els.kpiProgressPct.textContent = `${pct.toFixed(1)}%`;
	els.kpiProgressBar.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
	els.kpiProgressBar.className = `progress-fill ${rootStatus}`;
	els.kpiBytes.textContent = `${formatBytes(snapshot.progress?.downloadedBytes ?? 0)} / ${formatBytes(snapshot.progress?.totalBytes ?? 0)}`;

	const s = snapshot.summary ?? { total: 0, completed: 0, failed: 0, paused: 0, downloading: 0, queued: 0, canceled: 0 };
	els.kpiSummaryMain.textContent = `${s.completed} / ${s.total} concluídos`;
	els.kpiSummaryDetail.textContent = `${s.downloading} baixando · ${s.paused} pausados · ${s.failed} falhas`;

	if (lastRestore) {
		els.kpiRestoreInfo.textContent = `${restoreCount} restore(s) · últ: ${lastRestore.reconciledFiles} reconc. às ${lastRestore.timestamp}`;
	} else {
		els.kpiRestoreInfo.textContent = `${restoreCount} restore(s) executado(s)`;
	}

	// Lists
	const files = snapshot.files ?? [];
	const standalone = files.filter((f) => !f.groupId);
	const grouped = files.filter((f) => f.groupId === "assets");
	const assetsGroup = (snapshot.groups ?? []).find((g) => g.id === "assets");

	syncItemList(els.standaloneList, standalone, speeds ?? {}, config.hlsQuality);
	syncItemList(els.groupList, grouped, speeds ?? {}, config.hlsQuality);
	els.groupMeta.textContent = `Concorrência interna: ${config.groupConcurrency} · status: ${assetsGroup?.status ?? "queued"}`;

	// Logs
	els.logFeed.innerHTML = (logs ?? [])
		.slice()
		.reverse()
		.map(
			(entry) => `
			<div class="log-row log-${escapeHtml(entry.level)}">
				<span class="log-time mono">${escapeHtml(entry.time)}</span>
				<span class="log-msg mono">${escapeHtml(entry.text)}</span>
			</div>
		`
		)
		.join("");

	// Snapshot JSON
	els.snapshotJson.textContent = JSON.stringify(snapshot, null, 2);

	// Code snippet (update only when config changes)
	const codeKey = `${config.concurrency}:${config.groupConcurrency}:${config.hlsQuality}`;
	if (codeKey !== lastCodeKey) {
		lastCodeKey = codeKey;
		els.codeSnippet.textContent = buildCodeSnippet(config);
	}
}

// Adapter 1: Node.js Live (SSE + REST)
function createNodeLiveAdapter() {
	let es = null;
	const send = async (payload) => {
		const res = await fetch("/api/action", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
		});
		if (!res.ok) {
			throw new Error(`HTTP ${res.status}`);
		}
		const state = await res.json();
		render(state);
	};

	return {
		start() {
			es = new EventSource("/api/events");
			es.addEventListener("state", (event) => {
				try {
					render(JSON.parse(event.data));
				} catch {
					// ignore malformed frame
				}
			});
			return () => {
				if (es) es.close();
			};
		},
		action: send,
	};
}

// Adapter 2: Browser Sandbox (Vercel static fallback with localStorage persistence)
function createBrowserSandboxAdapter() {
	let config = { concurrency: 2, groupConcurrency: 2, hlsQuality: 1080 };
	let allowMissing = false;
	let restoreCount = 0;
	let lastRestore = null;
	let logSeq = 1;
	let logs = [];
	let files = [];
	let speeds = {};
	let rootStatus = "queued";
	let rootRunning = false;
	const runningGroups = new Set();
	const runningFiles = new Set();
	let tickHandle = null;
	let flakyAttempts = 0;
	let retryTimers = new Map();

	const pushLog = (level, text) => {
		logs.push({ id: logSeq++, time: nowTime(), level, text });
		if (logs.length > 60) logs.shift();
	};

	const clearRetryTimers = () => {
		for (const t of retryTimers.values()) clearTimeout(t);
		retryTimers.clear();
	};

	const createInitialFiles = () => [
		{
			id: "archive",
			url: "https://sandbox.local/files/archive.bin",
			status: "queued",
			downloadedBytes: 0,
			totalBytes: ARCHIVE_SIZE,
			groupId: undefined,
			error: undefined,
			speedBps: 400_000,
		},
		{
			id: "photo-1",
			url: "https://sandbox.local/files/photo-1.bin",
			status: "queued",
			downloadedBytes: 0,
			totalBytes: PHOTO_SIZE,
			groupId: "assets",
			error: undefined,
			speedBps: 480_000,
		},
		{
			id: "flaky",
			url: "https://sandbox.local/files/flaky.bin",
			status: "queued",
			downloadedBytes: 0,
			totalBytes: FLAKY_SIZE,
			groupId: "assets",
			error: undefined,
			speedBps: 420_000,
		},
		{
			id: "missing",
			url: "https://sandbox.local/files/missing.bin",
			status: "queued",
			downloadedBytes: 0,
			totalBytes: MISSING_SIZE,
			groupId: "assets",
			error: undefined,
			speedBps: 360_000,
		},
		{
			id: "hls-video",
			url: "https://sandbox.local/hls/master.m3u8",
			status: "queued",
			downloadedBytes: 0,
			totalBytes: HLS_SEGMENTS * HLS_SEG_SIZE,
			groupId: undefined,
			error: undefined,
			speedBps: config.hlsQuality === 1080 ? 340_000 : 520_000,
		},
	];

	const computeSummary = () => {
		const summary = { total: files.length, queued: 0, downloading: 0, paused: 0, completed: 0, failed: 0, canceled: 0 };
		for (const f of files) {
			if (f.status in summary) summary[f.status]++;
		}
		return summary;
	};

	const computeGroupStatus = (groupId) => {
		const gFiles = files.filter((f) => f.groupId === groupId);
		if (gFiles.length === 0) return "queued";
		if (gFiles.some((f) => f.status === "downloading")) return "downloading";
		if (gFiles.some((f) => f.status === "paused")) return "paused";
		if (gFiles.some((f) => f.status === "queued")) return "queued";
		if (gFiles.every((f) => f.status === "completed")) return "completed";
		if (gFiles.some((f) => f.status === "completed") && gFiles.some((f) => f.status === "failed" || f.status === "canceled")) return "partial";
		if (gFiles.some((f) => f.status === "failed")) return "failed";
		if (gFiles.every((f) => f.status === "canceled")) return "canceled";
		return "queued";
	};

	const recomputeRootStatus = () => {
		const prev = rootStatus;
		const s = computeSummary();
		if (s.downloading > 0 || retryTimers.size > 0) {
			rootStatus = "downloading";
		} else if (s.paused > 0) {
			rootStatus = "paused";
		} else if (s.queued > 0) {
			rootStatus = "queued";
		} else if (s.completed === s.total && s.total > 0) {
			rootStatus = "completed";
		} else if (s.completed > 0 && (s.failed > 0 || s.canceled > 0)) {
			rootStatus = "partial";
		} else if (s.failed > 0) {
			rootStatus = "failed";
		} else if (s.canceled === s.total && s.total > 0) {
			rootStatus = "canceled";
		}
		if (prev !== rootStatus) {
			const level = rootStatus === "completed" ? "success" : rootStatus === "partial" ? "warn" : "info";
			pushLog(level, `[ROOT] ${prev} → ${rootStatus}`);
		}
	};

	const saveToStorage = () => {
		try {
			localStorage.setItem(
				STORAGE_KEY,
				JSON.stringify({
					config,
					allowMissing,
					flakyAttempts,
					files,
					restoreCount,
					lastRestore,
				})
			);
		} catch {
			// ignore storage quota errors
		}
	};

	const buildSnapshot = () => {
		const summary = computeSummary();
		const totalBytes = files.reduce((acc, f) => acc + f.totalBytes, 0);
		const downloadedBytes = files.reduce((acc, f) => acc + f.downloadedBytes, 0);
		const percentage = totalBytes > 0 ? (downloadedBytes / totalBytes) * 100 : 0;
		const groupFiles = files.filter((f) => f.groupId === "assets");
		const groupTotal = groupFiles.reduce((acc, f) => acc + f.totalBytes, 0);
		const groupDone = groupFiles.reduce((acc, f) => acc + f.downloadedBytes, 0);

		return {
			status: rootStatus,
			progress: {
				percentage,
				downloadedBytes,
				totalBytes,
			},
			summary,
			groups: [
				{
					id: "assets",
					name: "assets",
					status: computeGroupStatus("assets"),
					concurrency: config.groupConcurrency,
					progress: {
						percentage: groupTotal > 0 ? (groupDone / groupTotal) * 100 : 0,
						downloadedBytes: groupDone,
						totalBytes: groupTotal,
					},
				},
			],
			files: files.map((f) => ({
				id: f.id,
				url: f.url,
				status: f.status,
				downloadedBytes: f.downloadedBytes,
				totalBytes: f.totalBytes,
				groupId: f.groupId,
				error: f.error,
			})),
		};
	};

	const emit = () => {
		recomputeRootStatus();
		saveToStorage();
		render({
			mode: "browser-sandbox",
			version: "0.2.0",
			snapshot: buildSnapshot(),
			speeds,
			logs,
			config,
			allowMissing,
			hlsVariants: [
				{ height: 1080, width: 1920, bandwidth: 5_000_000, uri: "1080p.m3u8" },
				{ height: 480, width: 854, bandwidth: 1_200_000, uri: "480p.m3u8" },
			],
			restoreCount,
			lastRestore,
		});
	};

	const scheduleNext = (priorityTargetId) => {
		const isDownloading = (f) => f.status === "downloading";
		const activeTop = new Set();
		for (const f of files) {
			if (isDownloading(f)) activeTop.add(f.groupId ?? f.id);
		}
		let activeGroupCount = files.filter((f) => f.groupId === "assets" && isDownloading(f)).length;
		const ordered = priorityTargetId
			? [...files.filter((f) => targetMatches(f, priorityTargetId)), ...files.filter((f) => !targetMatches(f, priorityTargetId))]
			: files;

		for (const f of ordered) {
			if (f.status !== "queued" || retryTimers.has(f.id)) continue;
			const isDirectFile = runningFiles.has(f.id);
			const isGroupActive = Boolean(f.groupId && runningGroups.has(f.groupId));
			if (!isDirectFile && !isGroupActive && !rootRunning) continue;

			const topKey = f.groupId ?? f.id;
			if (!isDirectFile) {
				if (rootRunning && !isGroupActive && !activeTop.has(topKey) && activeTop.size >= config.concurrency) continue;
				if (f.groupId === "assets" && activeGroupCount >= config.groupConcurrency) continue;
			}

			if (f.id === "flaky" && flakyAttempts < 2) {
				flakyAttempts++;
				f.status = "downloading";
				const delayMs = 250 * 2 ** (flakyAttempts - 1);
				pushLog("retry", `[RETRY] flaky HTTP 503 — tentativa ${flakyAttempts}/3 em ${delayMs}ms`);
				const timer = setTimeout(() => {
					retryTimers.delete("flaky");
					if (f.status === "downloading") {
						f.status = "queued";
						scheduleNext();
						emit();
					}
				}, delayMs);
				retryTimers.set("flaky", timer);
				activeTop.add(topKey);
				activeGroupCount++;
				continue;
			}

			if (f.id === "missing" && !allowMissing) {
				f.status = "failed";
				f.error = { message: "HTTP_404: Not Found" };
				runningFiles.delete(f.id);
				pushLog("error", "[ERROR] missing: HTTP_404: Not Found");
				continue;
			}

			f.status = "downloading";
			activeTop.add(topKey);
			if (f.groupId === "assets") activeGroupCount++;
		}
	};

	const tick = () => {
		let changed = false;
		const dt = 0.1;

		for (const f of files) {
			if (f.status !== "downloading" || retryTimers.has(f.id)) continue;
			const delta = Math.round(f.speedBps * dt);
			f.downloadedBytes = Math.min(f.totalBytes, f.downloadedBytes + delta);
			speeds[f.id] = `${formatBytes(f.speedBps)}/s`;
			changed = true;

			if (f.downloadedBytes >= f.totalBytes) {
				f.status = "completed";
				runningFiles.delete(f.id);
				delete speeds[f.id];
				pushLog("success", `[DONE] ${f.id} concluído`);
				if (f.id === "archive") {
					pushLog("success", "[CHECKSUM] archive.bin SHA-256 verificado");
				}
			}
		}

		if (changed) {
			scheduleNext();
			emit();
			const stillBusy = files.some((f) => f.status === "downloading" || f.status === "queued") || retryTimers.size > 0;
			if (!stillBusy) {
				pushLog("success", `[COMPLETE] Fila finalizada (${rootStatus})`);
				stopLoop();
				emit();
			}
		}
	};

	const startLoop = () => {
		if (!tickHandle) {
			tickHandle = setInterval(tick, 100);
		}
	};

	const stopLoop = () => {
		if (tickHandle) {
			clearInterval(tickHandle);
			tickHandle = null;
		}
	};

	const targetMatches = (f, targetId) => !targetId || f.id === targetId || f.groupId === targetId;

	const restoreFromStorage = (announce) => {
		try {
			const raw = localStorage.getItem(STORAGE_KEY);
			if (!raw) return false;
			const parsed = JSON.parse(raw);
			if (!Array.isArray(parsed.files) || parsed.files.length === 0) return false;
			config = parsed.config ?? config;
			allowMissing = Boolean(parsed.allowMissing);
			flakyAttempts = Number(parsed.flakyAttempts ?? 0);
			let reconciled = 0;
			files = parsed.files.map((f) => {
				if (f.status === "downloading") {
					reconciled++;
					return { ...f, status: "paused" };
				}
				return { ...f };
			});
			restoreCount = Number(parsed.restoreCount ?? 0) + (announce ? 1 : 0);
			lastRestore = {
				restoredFiles: files.length,
				restoredGroups: 1,
				reconciledFiles: reconciled,
				timestamp: nowTime(),
			};
			if (announce) {
				pushLog("info", `[RESTORE] files=${files.length} groups=1 reconciled=${reconciled}`);
			}
			return true;
		} catch {
			return false;
		}
	};

	const resetQueue = () => {
		stopLoop();
		clearRetryTimers();
		rootRunning = false;
		runningGroups.clear();
		runningFiles.clear();
		speeds = {};
		flakyAttempts = 0;
		allowMissing = false;
		lastRestore = null;
		files = createInitialFiles();
		rootStatus = "queued";
		pushLog("info", `[HLS] Inspecionado: 2 qualidades (1080p, 480p)`);
		pushLog("info", `[QUEUE] Fila inicializada (global=${config.concurrency}, grupo=${config.groupConcurrency}, HLS=${config.hlsQuality}p)`);
	};

	return {
		start() {
			if (!restoreFromStorage(false)) {
				resetQueue();
			} else {
				pushLog("info", `[RESTORE] Estado recuperado do localStorage (files=${files.length})`);
			}
			emit();
			return () => {
				stopLoop();
				clearRetryTimers();
			};
		},
		async action(payload) {
			const { action, targetId } = payload;

			if (action === "start" || action === "resume") {
				if (!targetId) {
					rootRunning = true;
				} else if (targetId === "assets") {
					runningGroups.add("assets");
				} else {
					runningFiles.add(targetId);
				}
				for (const f of files) {
					if (targetMatches(f, targetId) && f.status === "paused") {
						f.status = "queued";
					}
				}
				pushLog("info", `[ACTION] ${targetId ? `Iniciado / retomado: ${targetId}` : "Fila iniciada / retomada"}`);
				scheduleNext(targetId);
				startLoop();
				emit();
				return;
			}

			if (action === "pause") {
				if (!targetId) {
					rootRunning = false;
					runningGroups.clear();
					runningFiles.clear();
				} else if (targetId === "assets") {
					runningGroups.delete("assets");
					for (const f of files) {
						if (f.groupId === "assets") runningFiles.delete(f.id);
					}
				} else {
					runningFiles.delete(targetId);
				}
				for (const f of files) {
					if (targetMatches(f, targetId) && (f.status === "downloading" || f.status === "queued")) {
						f.status = "paused";
						delete speeds[f.id];
						const t = retryTimers.get(f.id);
						if (t) {
							clearTimeout(t);
							retryTimers.delete(f.id);
						}
					}
				}
				if (targetId && (rootRunning || runningGroups.size > 0 || runningFiles.size > 0)) {
					scheduleNext();
				}
				if (!files.some((f) => f.status === "downloading") && retryTimers.size === 0) {
					stopLoop();
				}
				pushLog("info", `[ACTION] Pausado: ${targetId ?? "tudo"}`);
				emit();
				return;
			}

			if (action === "cancel") {
				if (!targetId) {
					rootRunning = false;
					runningGroups.clear();
					runningFiles.clear();
				} else if (targetId === "assets") {
					runningGroups.delete("assets");
					for (const f of files) {
						if (f.groupId === "assets") runningFiles.delete(f.id);
					}
				} else {
					runningFiles.delete(targetId);
				}
				for (const f of files) {
					if (targetMatches(f, targetId) && (f.status === "downloading" || f.status === "queued" || f.status === "paused")) {
						f.status = "canceled";
						delete speeds[f.id];
						const t = retryTimers.get(f.id);
						if (t) {
							clearTimeout(t);
							retryTimers.delete(f.id);
						}
					}
				}
				if (targetId && (rootRunning || runningGroups.size > 0 || runningFiles.size > 0)) {
					scheduleNext();
				}
				if (!files.some((f) => f.status === "downloading") && retryTimers.size === 0) {
					stopLoop();
				}
				pushLog("warn", `[ACTION] Cancelado: ${targetId ?? "tudo"}`);
				emit();
				return;
			}

			if (action === "retry") {
				if (payload.enableMissing === true) {
					allowMissing = true;
					pushLog("info", "[MOCK] missing.bin habilitado (200 OK)");
				}
				for (const f of files) {
					if (targetMatches(f, targetId) && (f.status === "failed" || f.status === "canceled")) {
						f.status = "queued";
						f.error = undefined;
					}
				}
				pushLog("retry", `[ACTION] Retry solicitado: ${targetId ?? "falhas"}`);
				scheduleNext();
				startLoop();
				emit();
				return;
			}

			if (action === "toggleMissing") {
				allowMissing = typeof payload.allowMissing === "boolean" ? payload.allowMissing : !allowMissing;
				pushLog("info", `[MOCK] missing.bin → ${allowMissing ? "200 OK" : "404 Not Found"}`);
				emit();
				return;
			}

			if (action === "simulateRestart") {
				saveToStorage();
				stopLoop();
				clearRetryTimers();
				rootRunning = false;
				runningGroups.clear();
				runningFiles.clear();
				speeds = {};
				restoreFromStorage(true);
				emit();
				return;
			}

			if (action === "configure") {
				config = {
					concurrency: Math.max(1, Math.min(4, Number(payload.concurrency ?? config.concurrency))),
					groupConcurrency: Math.max(1, Math.min(3, Number(payload.groupConcurrency ?? config.groupConcurrency))),
					hlsQuality: payload.hlsQuality === 480 ? 480 : 1080,
				};
				resetQueue();
				emit();
				return;
			}

			if (action === "reset") {
				localStorage.removeItem(STORAGE_KEY);
				resetQueue();
				emit();
			}
		},
	};
}

async function runAction(payload) {
	if (!engineAdapter) return;
	try {
		await engineAdapter.action(payload);
	} catch (err) {
		console.error("Action failed:", err);
	}
}

function wireUiEvents() {
	els.btnStart.addEventListener("click", () => void runAction({ action: "resume" }));
	els.btnPause.addEventListener("click", () => void runAction({ action: "pause" }));
	els.btnCancel.addEventListener("click", () => void runAction({ action: "cancel" }));
	els.btnRetry.addEventListener("click", () => void runAction({ action: "retry", enableMissing: false }));
	els.btnRestart.addEventListener("click", () => void runAction({ action: "simulateRestart" }));
	els.btnReset.addEventListener("click", () => void runAction({ action: "reset" }));

	const sendConfig = () =>
		void runAction({
			action: "configure",
			concurrency: Number(els.cfgConcurrency.value),
			groupConcurrency: Number(els.cfgGroupConcurrency.value),
			hlsQuality: Number(els.cfgHlsQuality.value),
		});

	els.cfgConcurrency.addEventListener("change", sendConfig);
	els.cfgGroupConcurrency.addEventListener("change", sendConfig);
	els.cfgHlsQuality.addEventListener("change", sendConfig);

	els.chkSimulate404.addEventListener("change", () => {
		void runAction({ action: "toggleMissing", allowMissing: !els.chkSimulate404.checked });
	});

	// Direct listeners for static group action buttons
	for (const btn of document.querySelectorAll(".section-header button[data-action]")) {
		btn.addEventListener("click", () => {
			const action = btn.dataset.action;
			const targetId = btn.dataset.target;
			if (action) {
				void runAction({ action, targetId });
			}
		});
	}

	// Tabs
	const tabButtons = document.querySelectorAll(".tab-btn");
	const tabPanels = document.querySelectorAll(".tab-panel");
	for (const btn of tabButtons) {
		btn.addEventListener("click", () => {
			const name = btn.dataset.tab;
			for (const b of tabButtons) {
				const isActive = b === btn;
				b.classList.toggle("active", isActive);
				b.setAttribute("aria-selected", String(isActive));
			}
			for (const p of tabPanels) {
				p.classList.toggle("active", p.id === `tab-${name}`);
			}
		});
	}

	// Copy buttons
	const attachCopy = (btn, getText, defaultLabel) => {
		btn.addEventListener("click", async () => {
			try {
				await navigator.clipboard.writeText(getText());
				btn.textContent = "Copiado!";
				setTimeout(() => {
					btn.textContent = defaultLabel;
				}, 1200);
			} catch {
				btn.textContent = "Erro";
			}
		});
	};

	attachCopy(els.btnCopySnapshot, () => (activeState ? JSON.stringify(activeState.snapshot, null, 2) : ""), "Copiar JSON");
	attachCopy(els.btnCopyCode, () => els.codeSnippet.textContent ?? "", "Copiar TS");
	attachCopy(els.btnCopyInstall, () => els.installCmd.textContent ?? "npm i @heliomarpm/dl-stream", "Copiar");
}

async function boot() {
	wireUiEvents();
	let isNodeLive = false;
	try {
		const res = await fetch("/api/health", { cache: "no-store" });
		if (res.ok) {
			const data = await res.json();
			isNodeLive = data?.mode === "node-live";
		}
	} catch {
		isNodeLive = false;
	}

	engineAdapter = isNodeLive ? createNodeLiveAdapter() : createBrowserSandboxAdapter();
	engineAdapter.start();
}

void boot();
