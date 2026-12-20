import { randomUUID } from "node:crypto";
import { promises as fsPromises } from "node:fs";
import path from "node:path";

import { DownloadError } from "../errors";
import { FileHelper } from "../utils";
import type { PersistedQueueState, StateStore } from "./StateStore";

function isErrnoCode(error: unknown, code: string): boolean {
	return Boolean(error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === code);
}

function isValidPersistedState(value: unknown): value is PersistedQueueState {
	if (!value || typeof value !== "object") {
		return false;
	}
	const candidate = value as Partial<PersistedQueueState>;
	return (
		candidate.version === 1 &&
		typeof candidate.updatedAt === "string" &&
		typeof candidate.rootConcurrency === "number" &&
		Array.isArray(candidate.groups) &&
		Array.isArray(candidate.files)
	);
}

/**
 * File-based `StateStore` using atomic writes (`tmp` + `rename`) and serialized `save()` calls.
 */
export class JsonFileStore implements StateStore {
	private readonly filePath: string;
	private writeChain: Promise<void> = Promise.resolve();

	constructor(filePath: string) {
		this.filePath = filePath;
	}

	async load(): Promise<PersistedQueueState | null> {
		let raw: string;
		try {
			raw = await fsPromises.readFile(this.filePath, "utf8");
		} catch (error: unknown) {
			if (isErrnoCode(error, "ENOENT")) {
				return null;
			}
			throw error;
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch (error: unknown) {
			throw new DownloadError("STATE_STORE_CORRUPTED", `Invalid JSON in state store: ${this.filePath}`, { cause: error });
		}

		if (!isValidPersistedState(parsed)) {
			throw new DownloadError("STATE_STORE_CORRUPTED", `Invalid state store format or unsupported version in: ${this.filePath}`);
		}

		return parsed;
	}

	save(state: PersistedQueueState): Promise<void> {
		const serialized = JSON.stringify(state, null, 2);
		const run = this.writeChain.then(async () => {
			const dir = path.dirname(this.filePath);
			await FileHelper.ensureDir(dir);
			const tmpPath = path.join(dir, `${path.basename(this.filePath)}.${randomUUID()}.tmp`);
			try {
				await fsPromises.writeFile(tmpPath, serialized, "utf8");
				await fsPromises.rename(tmpPath, this.filePath);
			} catch (error: unknown) {
				await fsPromises.unlink(tmpPath).catch(() => {});
				throw error;
			}
		});

		this.writeChain = run.catch(() => {});
		return run;
	}

	async clear(): Promise<void> {
		try {
			await fsPromises.unlink(this.filePath);
		} catch (error: unknown) {
			if (!isErrnoCode(error, "ENOENT")) {
				throw error;
			}
		}
	}
}
