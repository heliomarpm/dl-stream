import { promises as fsPromises } from "node:fs";

import type { WarningEvent } from "../interfaces";
import type { PersistedQueueState, PersistenceOptions } from "./StateStore";

export interface ReconciledPartState {
	downloadedBytes: number;
	etag?: string;
	lastModified?: string;
	reconciled: boolean;
}

export interface PersistenceCoordinatorCallbacks {
	persistence?: PersistenceOptions;
	buildState: () => PersistedQueueState;
	onWarning: (event: WarningEvent) => void;
}

/**
 * Coordinates debounced/immediate persistence writes and `.part` disk reconciliation
 * so `DownloadManager` stays focused on queue orchestration.
 */
export class PersistenceCoordinator {
	private readonly persistence?: PersistenceOptions;
	private readonly buildState: () => PersistedQueueState;
	private readonly onWarning: (event: WarningEvent) => void;
	private flushTimer?: ReturnType<typeof setTimeout>;
	private dirty = false;
	private suppressPersist = false;
	private saveInFlight: Promise<void> = Promise.resolve();

	constructor(callbacks: PersistenceCoordinatorCallbacks) {
		this.persistence = callbacks.persistence;
		this.buildState = callbacks.buildState;
		this.onWarning = callbacks.onWarning;
	}

	private isAutoSaveEnabled(): boolean {
		return Boolean(this.persistence && this.persistence.autoSave !== false && !this.suppressPersist);
	}

	get options(): PersistenceOptions | undefined {
		return this.persistence;
	}

	setSuppressed(suppressed: boolean): void {
		this.suppressPersist = suppressed;
	}

	schedulePersist(): void {
		if (!this.isAutoSaveEnabled()) {
			return;
		}
		this.dirty = true;
		if (this.flushTimer) {
			return;
		}
		const intervalMs = this.persistence?.flushIntervalMs ?? 1000;
		this.flushTimer = setTimeout(() => {
			this.flushTimer = undefined;
			void this.flush();
		}, intervalMs);
	}

	persistImmediately(): void {
		if (!this.isAutoSaveEnabled()) {
			return;
		}
		this.dirty = true;
		if (this.flushTimer) {
			clearTimeout(this.flushTimer);
			this.flushTimer = undefined;
		}
		void this.flush();
	}

	clearTimer(): void {
		if (this.flushTimer) {
			clearTimeout(this.flushTimer);
			this.flushTimer = undefined;
		}
	}

	async flush(): Promise<void> {
		if (!this.persistence) {
			return;
		}
		this.clearTimer();
		if (!this.dirty) {
			await this.saveInFlight;
			return;
		}
		this.dirty = false;
		const snapshot = this.buildState();
		const savePromise = this.persistence.store.save(snapshot).catch((error: unknown) => {
			this.onWarning({
				code: "STATE_STORE_SAVE_FAILED",
				message: error instanceof Error ? error.message : String(error),
			});
		});
		this.saveInFlight = this.saveInFlight.then(() => savePromise);
		await this.saveInFlight;
	}

	async load(): Promise<PersistedQueueState | null> {
		if (!this.persistence) {
			return null;
		}
		return this.persistence.store.load();
	}

	static async reconcilePartFileSize(partPath: string | undefined, persistedBytes: number, etag?: string, lastModified?: string): Promise<ReconciledPartState> {
		if (partPath) {
			try {
				const stats = await fsPromises.stat(partPath);
				if (stats.isFile() && stats.size !== persistedBytes) {
					return { downloadedBytes: stats.size, etag, lastModified, reconciled: true };
				}
				return { downloadedBytes: persistedBytes, etag, lastModified, reconciled: false };
			} catch {
				if (persistedBytes > 0) {
					return { downloadedBytes: 0, etag: undefined, lastModified: undefined, reconciled: true };
				}
				return { downloadedBytes: persistedBytes, etag, lastModified, reconciled: false };
			}
		}

		if (persistedBytes > 0) {
			return { downloadedBytes: 0, etag: undefined, lastModified: undefined, reconciled: true };
		}
		return { downloadedBytes: persistedBytes, etag, lastModified, reconciled: false };
	}
}
