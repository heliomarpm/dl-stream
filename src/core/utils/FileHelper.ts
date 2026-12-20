import fs, { promises as fsPromises } from "node:fs";
import path from "node:path";

import type { ConflictPolicy } from "../types";

export interface ResolvedConflictPath {
	fullPath: string;
	fileName: string;
	skipped: boolean;
}

const FILENAME_STAR_REGEX = /filename\*\s*=\s*(?:[^']*'[^']*')?([^;]+)/i;
const FILENAME_REGEX = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i;

function stripControlChars(value: string): string {
	let result = "";
	for (const char of value) {
		const code = char.charCodeAt(0);
		if (code >= 0x20 && code !== 0x7f) {
			result += char;
		}
	}
	return result;
}

async function pathExists(targetPath: string): Promise<boolean> {
	try {
		await fsPromises.access(targetPath, fs.constants.F_OK);
		return true;
	} catch {
		return false;
	}
}

export const FileHelper = {
	/**
	 * Ensures that a directory exists. If the directory does not exist, it will be created recursively.
	 *
	 * @param {string} directory - The path of the directory to ensure.
	 * @return {Promise<void>} A promise that resolves when the directory is ensured.
	 */
	async ensureDir(directory: string): Promise<void> {
		return new Promise((resolve, reject) => {
			fs.stat(directory, (error) => {
				if (error) {
					if (error.code === "ENOENT") {
						fs.mkdir(directory, { recursive: true }, (err) => {
							err ? reject(err) : resolve();
						});
					} else {
						reject(error);
					}
				} else {
					resolve();
				}
			});
		});
	},

	/**
	 * Returns the file name from a given URL.
	 *
	 * @param {string} url - The URL from which to extract the file name.
	 * @return {string | undefined} The extracted file name, or undefined if the URL does not contain a file name.
	 */
	getFileName(url: string): string | undefined {
		const fileName = url.split("/").pop()?.split("?").shift();
		return fileName === "" ? undefined : fileName;
	},

	/**
	 * Sanitizes a candidate file name to prevent path traversal and strip control characters.
	 */
	sanitizeFileName(name: string | undefined): string | undefined {
		if (!name) {
			return undefined;
		}
		const normalized = name.replace(/\\/g, "/");
		const base = stripControlChars(path.posix.basename(normalized)).trim();
		if (base === "" || base === "." || base === "..") {
			return undefined;
		}
		return base;
	},

	/**
	 * Extracts and sanitizes a file name from a `Content-Disposition` header value.
	 * Prefers RFC 5987 `filename*` over `filename`.
	 */
	getFileNameFromContentDisposition(header: string | null | undefined): string | undefined {
		if (!header) {
			return undefined;
		}

		const starMatch = header.match(FILENAME_STAR_REGEX);
		if (starMatch?.[1]) {
			const rawValue = starMatch[1].trim().replace(/^"(.*)"$/, "$1");
			let decoded = rawValue;
			try {
				decoded = decodeURIComponent(rawValue);
			} catch {
				decoded = rawValue;
			}
			const sanitized = FileHelper.sanitizeFileName(decoded);
			if (sanitized) {
				return sanitized;
			}
		}

		const nameMatch = header.match(FILENAME_REGEX);
		const rawName = (nameMatch?.[1] ?? nameMatch?.[2])?.trim();
		return FileHelper.sanitizeFileName(rawName);
	},

	/**
	 * Resolves the destination path according to the configured conflict policy.
	 */
	async resolveConflictPath(directory: string, fileName: string, policy: ConflictPolicy = "overwrite"): Promise<ResolvedConflictPath> {
		const initialPath = path.join(directory, fileName);
		const exists = await pathExists(initialPath);

		if (!exists || policy === "overwrite") {
			return { fullPath: initialPath, fileName, skipped: false };
		}

		if (policy === "skip") {
			return { fullPath: initialPath, fileName, skipped: true };
		}

		const ext = path.extname(fileName);
		const base = fileName.slice(0, fileName.length - ext.length);
		let counter = 1;
		while (true) {
			const candidateName = `${base} (${counter})${ext}`;
			const candidatePath = path.join(directory, candidateName);
			if (!(await pathExists(candidatePath))) {
				return { fullPath: candidatePath, fileName: candidateName, skipped: false };
			}
			counter++;
		}
	},
};
