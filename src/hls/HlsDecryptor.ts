import { createDecipheriv } from "node:crypto";

import { DownloadError } from "../core/errors";
import type { DownloadRequestOptions } from "../core/interfaces";

/**
 * Handles in-memory AES-128 key caching and segment decryption using `node:crypto`.
 * Raw key bytes are never persisted to disk or `StateStore`.
 */
export class HlsDecryptor {
	private readonly keyCache = new Map<string, Buffer>();

	async fetchKey(uri: string, options?: DownloadRequestOptions, signal?: AbortSignal): Promise<Buffer> {
		const cached = this.keyCache.get(uri);
		if (cached) {
			return cached;
		}

		const { timeout: _timeout, signal: _optSignal, ...fetchInit } = options ?? {};
		let response: Response;
		try {
			response = await fetch(uri, { ...fetchInit, signal });
		} catch (error: unknown) {
			throw new DownloadError("HLS_KEY_FETCH_FAILED", `Failed to fetch AES-128 key from ${uri}`, { cause: error });
		}

		if (!response.ok) {
			throw new DownloadError("HLS_KEY_FETCH_FAILED", `AES-128 key request failed with HTTP ${response.status} for ${uri}`, {
				statusCode: response.status,
			});
		}

		const keyBuffer = Buffer.from(await response.arrayBuffer());
		if (keyBuffer.length !== 16) {
			throw new DownloadError("HLS_KEY_FETCH_FAILED", `Invalid AES-128 key length (${keyBuffer.length} bytes) from ${uri}`);
		}

		this.keyCache.set(uri, keyBuffer);
		return keyBuffer;
	}

	deriveIv(sequence: number, explicitIvHex?: string): Buffer {
		if (explicitIvHex) {
			const cleanHex = explicitIvHex.toLowerCase().startsWith("0x") ? explicitIvHex.slice(2) : explicitIvHex;
			const padded = cleanHex.padStart(32, "0").slice(-32);
			return Buffer.from(padded, "hex");
		}
		const iv = Buffer.alloc(16, 0);
		iv.writeBigUInt64BE(BigInt(sequence), 8);
		return iv;
	}

	decryptSegment(data: Buffer, key: Buffer, iv: Buffer): Buffer {
		const decipher = createDecipheriv("aes-128-cbc", key, iv);
		return Buffer.concat([decipher.update(data), decipher.final()]);
	}

	clearCache(): void {
		this.keyCache.clear();
	}
}
