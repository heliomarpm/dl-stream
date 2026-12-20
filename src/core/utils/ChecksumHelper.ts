import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

import { DownloadError } from "../errors";
import type { ChecksumOptions } from "../interfaces";

/**
 * Computes the hex digest of a file using streaming I/O and compares it against `checksum.value`.
 * Throws `DownloadError("CHECKSUM_MISMATCH")` on mismatch.
 */
export async function verifyFileChecksum(filePath: string, checksum: ChecksumOptions): Promise<void> {
	const hash = createHash(checksum.algorithm);

	await new Promise<void>((resolve, reject) => {
		const stream = createReadStream(filePath);
		stream.on("data", (chunk: string | Buffer) => {
			hash.update(chunk);
		});
		stream.on("error", reject);
		stream.on("end", resolve);
	});

	const actual = hash.digest("hex").toLowerCase();
	const expected = checksum.value.trim().toLowerCase();

	if (actual !== expected) {
		throw new DownloadError("CHECKSUM_MISMATCH", `Checksum mismatch (${checksum.algorithm}): expected ${expected}, got ${actual}`);
	}
}
