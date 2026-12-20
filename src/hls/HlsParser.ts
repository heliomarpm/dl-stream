import { DownloadError } from "../core/errors";
import type { DownloadRequestOptions } from "../core/interfaces";
import type {
	HlsAudioTrack,
	HlsByteRange,
	HlsInspectionResult,
	HlsKeyInfo,
	HlsMapInfo,
	HlsMasterPlaylist,
	HlsMediaPlaylist,
	HlsQualitySelector,
	HlsSegment,
	HlsVariant,
} from "./types";

const HLS_CONTENT_TYPES = ["application/vnd.apple.mpegurl", "application/x-mpegurl"];

/** Returns true if the URL pathname ends with `.m3u8` (ignoring query string and hash). */
export function isHlsUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		return parsed.pathname.toLowerCase().endsWith(".m3u8");
	} catch {
		const withoutQuery = url.split("?")[0]?.split("#")[0] ?? "";
		return withoutQuery.toLowerCase().endsWith(".m3u8");
	}
}

/** Returns true if the Content-Type header identifies an HLS playlist. */
export function isHlsContentType(contentType?: string | null): boolean {
	if (!contentType) {
		return false;
	}
	const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
	return HLS_CONTENT_TYPES.includes(mime);
}

function resolveUri(uri: string, baseUrl: string): string {
	return new URL(uri, baseUrl).toString();
}

function parseAttributes(raw: string): Record<string, string> {
	const attrs: Record<string, string> = {};
	const regex = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/gi;
	let match: RegExpExecArray | null = regex.exec(raw);
	while (match !== null) {
		const key = match[1]?.toUpperCase();
		const value = match[3] ?? match[2] ?? "";
		if (key) {
			attrs[key] = value.trim();
		}
		match = regex.exec(raw);
	}
	return attrs;
}

function parseByteRange(raw: string, previousEnd: number): HlsByteRange {
	const [lengthStr, offsetStr] = raw.split("@");
	const length = Number.parseInt(lengthStr ?? "0", 10);
	const offset = offsetStr !== undefined ? Number.parseInt(offsetStr, 10) : previousEnd;
	return { length, offset };
}

function ensureValidHeader(content: string): string[] {
	const lines = content
		.replace(/^\uFEFF/, "")
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);

	if (!lines[0]?.startsWith("#EXTM3U")) {
		throw new DownloadError("HLS_INVALID_PLAYLIST", "Playlist does not start with #EXTM3U");
	}
	return lines;
}

function isMasterPlaylistContent(lines: string[]): boolean {
	return lines.some((line) => line.startsWith("#EXT-X-STREAM-INF:"));
}

export const HlsParser = {
	parseMasterPlaylist(content: string, baseUrl: string): HlsMasterPlaylist {
		const lines = ensureValidHeader(content);
		const variants: HlsVariant[] = [];
		const audioTracks: HlsAudioTrack[] = [];

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i] ?? "";

			if (line.startsWith("#EXT-X-MEDIA:")) {
				const attrs = parseAttributes(line.slice("#EXT-X-MEDIA:".length));
				if (attrs.TYPE?.toUpperCase() === "AUDIO") {
					audioTracks.push({
						groupId: attrs["GROUP-ID"] ?? "default",
						name: attrs.NAME ?? "default",
						language: attrs.LANGUAGE,
						isDefault: attrs.DEFAULT?.toUpperCase() === "YES",
						url: attrs.URI ? resolveUri(attrs.URI, baseUrl) : undefined,
					});
				}
				continue;
			}

			if (line.startsWith("#EXT-X-STREAM-INF:")) {
				const attrs = parseAttributes(line.slice("#EXT-X-STREAM-INF:".length));
				const nextLine = lines[i + 1];
				if (!nextLine || nextLine.startsWith("#")) {
					continue;
				}
				i++;

				const bandwidth = Number.parseInt(attrs.BANDWIDTH ?? "0", 10);
				const averageBandwidth = attrs["AVERAGE-BANDWIDTH"] ? Number.parseInt(attrs["AVERAGE-BANDWIDTH"], 10) : undefined;
				let resolution: { width: number; height: number } | undefined;
				if (attrs.RESOLUTION) {
					const [w, h] = attrs.RESOLUTION.toLowerCase().split("x");
					const width = Number.parseInt(w ?? "0", 10);
					const height = Number.parseInt(h ?? "0", 10);
					if (width > 0 && height > 0) {
						resolution = { width, height };
					}
				}
				const frameRate = attrs["FRAME-RATE"] ? Number.parseFloat(attrs["FRAME-RATE"]) : undefined;

				variants.push({
					id: `v${variants.length + 1}`,
					url: resolveUri(nextLine, baseUrl),
					bandwidth,
					averageBandwidth,
					resolution,
					codecs: attrs.CODECS,
					frameRate,
					audioGroupId: attrs.AUDIO,
				});
			}
		}

		variants.sort((a, b) => b.bandwidth - a.bandwidth);
		return { url: baseUrl, variants, audioTracks };
	},

	parseMediaPlaylist(content: string, baseUrl: string): HlsMediaPlaylist {
		const lines = ensureValidHeader(content);
		const isVod = lines.some((line) => line === "#EXT-X-ENDLIST");
		if (!isVod) {
			throw new DownloadError("HLS_LIVE_NOT_SUPPORTED", "Live HLS playlists without #EXT-X-ENDLIST are not supported");
		}

		let mediaSequence = 0;
		let targetDuration: number | undefined;
		let currentKey: HlsKeyInfo | undefined;
		let currentMap: HlsMapInfo | undefined;
		let pendingDuration: number | undefined;
		let pendingByteRange: HlsByteRange | undefined;
		let previousByteRangeEnd = 0;
		let totalDuration = 0;
		const segments: HlsSegment[] = [];

		for (const line of lines) {
			if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) {
				mediaSequence = Number.parseInt(line.slice("#EXT-X-MEDIA-SEQUENCE:".length), 10) || 0;
				continue;
			}

			if (line.startsWith("#EXT-X-TARGETDURATION:")) {
				targetDuration = Number.parseFloat(line.slice("#EXT-X-TARGETDURATION:".length));
				continue;
			}

			if (line.startsWith("#EXT-X-KEY:")) {
				const attrs = parseAttributes(line.slice("#EXT-X-KEY:".length));
				const method = (attrs.METHOD ?? "NONE").toUpperCase();
				if (method === "NONE") {
					currentKey = undefined;
				} else if (method === "AES-128") {
					if (!attrs.URI) {
						throw new DownloadError("HLS_INVALID_PLAYLIST", "AES-128 key missing URI attribute");
					}
					currentKey = {
						method: "AES-128",
						uri: resolveUri(attrs.URI, baseUrl),
						iv: attrs.IV,
					};
				} else {
					throw new DownloadError("HLS_DRM_NOT_SUPPORTED", `Unsupported HLS encryption method: ${method}`);
				}
				continue;
			}

			if (line.startsWith("#EXT-X-MAP:")) {
				const attrs = parseAttributes(line.slice("#EXT-X-MAP:".length));
				if (!attrs.URI) {
					throw new DownloadError("HLS_INVALID_PLAYLIST", "#EXT-X-MAP missing URI attribute");
				}
				const byteRange = attrs.BYTERANGE ? parseByteRange(attrs.BYTERANGE, 0) : undefined;
				currentMap = {
					url: resolveUri(attrs.URI, baseUrl),
					byteRange,
				};
				continue;
			}

			if (line.startsWith("#EXT-X-BYTERANGE:")) {
				pendingByteRange = parseByteRange(line.slice("#EXT-X-BYTERANGE:".length), previousByteRangeEnd);
				previousByteRangeEnd = pendingByteRange.offset + pendingByteRange.length;
				continue;
			}

			if (line.startsWith("#EXTINF:")) {
				const durationRaw = line.slice("#EXTINF:".length).split(",")[0] ?? "0";
				pendingDuration = Number.parseFloat(durationRaw) || 0;
				continue;
			}

			if (line.startsWith("#")) {
				continue;
			}

			const index = segments.length;
			const duration = pendingDuration ?? 0;
			totalDuration += duration;
			segments.push({
				index,
				sequence: mediaSequence + index,
				url: resolveUri(line, baseUrl),
				duration,
				key: currentKey ? { ...currentKey } : undefined,
				byteRange: pendingByteRange,
			});
			pendingDuration = undefined;
			pendingByteRange = undefined;
		}

		return {
			url: baseUrl,
			isVod,
			mediaSequence,
			targetDuration,
			map: currentMap,
			segments,
			durationSeconds: totalDuration,
		};
	},

	selectVariant(variants: HlsVariant[], selector: HlsQualitySelector = "highest"): HlsVariant {
		if (variants.length === 0) {
			throw new DownloadError("HLS_QUALITY_NOT_FOUND", "No variants available in HLS playlist");
		}

		const sorted = [...variants].sort((a, b) => b.bandwidth - a.bandwidth);

		if (selector === "highest") {
			const best = sorted[0];
			if (!best) {
				throw new DownloadError("HLS_QUALITY_NOT_FOUND", "No variants available");
			}
			return best;
		}

		if (selector === "lowest") {
			const lowest = sorted.at(-1);
			if (!lowest) {
				throw new DownloadError("HLS_QUALITY_NOT_FOUND", "No variants available");
			}
			return lowest;
		}

		if (typeof selector === "function") {
			const chosen = selector(sorted);
			if (!chosen) {
				throw new DownloadError("HLS_QUALITY_NOT_FOUND", "Custom quality selector returned undefined");
			}
			return chosen;
		}

		let candidates = sorted;
		if (selector.height !== undefined) {
			candidates = candidates.filter((v) => v.resolution?.height === selector.height);
		}
		if (selector.maxBandwidth !== undefined) {
			candidates = candidates.filter((v) => v.bandwidth <= (selector.maxBandwidth ?? Number.POSITIVE_INFINITY));
		}

		if (candidates.length === 0) {
			throw new DownloadError("HLS_QUALITY_NOT_FOUND", `No variant matched selector: ${JSON.stringify(selector)}`);
		}

		// For explicit height, prefer lowest bandwidth matching that height; otherwise highest bandwidth <= maxBandwidth
		const chosen = selector.height !== undefined ? candidates.at(-1) : candidates[0];
		if (!chosen) {
			throw new DownloadError("HLS_QUALITY_NOT_FOUND", "No matching variant found");
		}
		return chosen;
	},

	selectAudioTrack(audioTracks: HlsAudioTrack[], audioGroupId?: string, audioLanguage?: string): HlsAudioTrack | undefined {
		const groupTracks = audioGroupId ? audioTracks.filter((t) => t.groupId === audioGroupId) : audioTracks;
		if (groupTracks.length === 0) {
			return undefined;
		}
		if (audioLanguage) {
			const lang = audioLanguage.toLowerCase();
			const match = groupTracks.find((t) => t.language?.toLowerCase() === lang || t.language?.toLowerCase().startsWith(`${lang}-`));
			if (match) {
				return match;
			}
		}
		return groupTracks.find((t) => t.isDefault) ?? groupTracks[0];
	},
};

function buildInspectSignal(options?: DownloadRequestOptions): AbortSignal | undefined {
	const timeout = options?.timeout ?? 10000;
	const timeoutSignal = timeout > 0 ? AbortSignal.timeout(timeout) : undefined;
	if (options?.signal && timeoutSignal) {
		return AbortSignal.any([options.signal, timeoutSignal]);
	}
	return options?.signal ?? timeoutSignal;
}

/** Fetches and inspects an HLS playlist, returning available variants and audio tracks. */
export async function inspectHls(url: string, options?: DownloadRequestOptions): Promise<HlsInspectionResult> {
	const { timeout: _timeout, signal: _signal, ...fetchInit } = options ?? {};
	const signal = buildInspectSignal(options);
	const response = await fetch(url, { ...fetchInit, signal });

	if (!response.ok) {
		throw new DownloadError(`HTTP_${response.status}` as `HTTP_${number}`, `HTTP_${response.status}: ${response.statusText || "Request failed"}`, {
			statusCode: response.status,
		});
	}

	const content = await response.text();
	const lines = ensureValidHeader(content);

	if (isMasterPlaylistContent(lines)) {
		const master = HlsParser.parseMasterPlaylist(content, response.url || url);
		return {
			url: master.url,
			isMaster: true,
			isVod: true,
			variants: master.variants,
			audioTracks: master.audioTracks,
		};
	}

	const media = HlsParser.parseMediaPlaylist(content, response.url || url);
	return {
		url: media.url,
		isMaster: false,
		isVod: media.isVod,
		variants: [
			{
				id: "v1",
				url: media.url,
				bandwidth: 0,
			},
		],
		audioTracks: [],
		durationSeconds: media.durationSeconds,
	};
}
