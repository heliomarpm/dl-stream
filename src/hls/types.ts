export interface HlsVariant {
	id: string;
	url: string;
	bandwidth: number;
	averageBandwidth?: number;
	resolution?: { width: number; height: number };
	codecs?: string;
	frameRate?: number;
	audioGroupId?: string;
}

export interface HlsAudioTrack {
	groupId: string;
	name: string;
	language?: string;
	isDefault: boolean;
	url?: string;
}

export interface HlsInspectionResult {
	url: string;
	isMaster: boolean;
	isVod: boolean;
	variants: HlsVariant[];
	audioTracks: HlsAudioTrack[];
	durationSeconds?: number;
}

export type HlsQualitySelector = "highest" | "lowest" | { height?: number; maxBandwidth?: number } | ((variants: HlsVariant[]) => HlsVariant | undefined);

export interface HlsOptions {
	/** Desired quality variant selector. Defaults to "highest". */
	quality?: HlsQualitySelector;
	/** Preferred audio track language (e.g. "pt", "en"). */
	audioLanguage?: string;
	/** Number of segments downloaded concurrently. Defaults to 4. */
	segmentConcurrency?: number;
	/** Whether to remux segments via ffmpeg. Defaults to "auto". */
	remux?: "auto" | "never" | "always";
	/** Path to the ffmpeg binary. Defaults to "ffmpeg" in PATH. */
	ffmpegPath?: string;
	/** Behavior for demuxed streams (separate video/audio) when ffmpeg is unavailable. Defaults to "fail". */
	demuxedWithoutFfmpeg?: "fail" | "separate";
}

export interface HlsKeyInfo {
	method: "NONE" | "AES-128";
	uri?: string;
	iv?: string;
}

export interface HlsByteRange {
	length: number;
	offset: number;
}

export interface HlsMapInfo {
	url: string;
	byteRange?: HlsByteRange;
}

export interface HlsSegment {
	index: number;
	sequence: number;
	url: string;
	duration: number;
	key?: HlsKeyInfo;
	byteRange?: HlsByteRange;
}

export interface HlsMediaPlaylist {
	url: string;
	isVod: boolean;
	mediaSequence: number;
	targetDuration?: number;
	map?: HlsMapInfo;
	segments: HlsSegment[];
	durationSeconds: number;
}

export interface HlsMasterPlaylist {
	url: string;
	variants: HlsVariant[];
	audioTracks: HlsAudioTrack[];
}

export interface HlsPersistedMetadata {
	variantUrl: string;
	audioUrl?: string;
	tempDir: string;
	completedSegments: number[];
	completedAudioSegments?: number[];
	totalSegments: number;
	totalAudioSegments?: number;
	keyUri?: string;
	hasMap?: boolean;
}
