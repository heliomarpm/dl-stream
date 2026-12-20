import { isTerminalStatus } from "./DownloadMetrics";
import type { InternalFileEntry, InternalGroupEntry, ManagerRuntimeContext } from "./DownloadTypes";
import { DownloadError } from "./errors";
import { DownloadStatus } from "./types";

/**
 * Coordinates target-based lifecycle operations (`start`, `pause`, `cancel`, `retry`, `remove`, `clearCompleted`)
 * across root, group, and file scopes.
 */
export class LifecycleCoordinator {
	private readonly ctx: ManagerRuntimeContext;

	constructor(ctx: ManagerRuntimeContext) {
		this.ctx = ctx;
	}

	private hasPendingRootWork(): boolean {
		const hasPendingFile = Array.from(this.ctx.files.values()).some((f) => f.status === DownloadStatus.QUEUED || f.status === DownloadStatus.PAUSED);
		if (hasPendingFile) {
			return true;
		}
		return Array.from(this.ctx.groups.values()).some(
			(g) =>
				!isTerminalStatus(g.status) &&
				g.fileIds.some((id) => {
					const f = this.ctx.files.get(id);
					return f?.status === DownloadStatus.QUEUED || f?.status === DownloadStatus.PAUSED;
				})
		);
	}

	private resumeGroupEntries(group: InternalGroupEntry): void {
		for (const fileId of group.fileIds) {
			const file = this.ctx.files.get(fileId);
			if (file && file.status === DownloadStatus.PAUSED) {
				this.ctx.setFileStatus(file, DownloadStatus.QUEUED);
				this.ctx.pushGroupFile(group, file.id, true);
			}
		}
		const hasPending = group.fileIds.some((id) => this.ctx.files.get(id)?.status === DownloadStatus.QUEUED);
		group.paused = false;
		if (group.active) {
			this.ctx.setGroupStatus(group, DownloadStatus.DOWNLOADING);
			group.queue.resume();
		} else if (hasPending) {
			this.ctx.setGroupStatus(group, DownloadStatus.QUEUED);
			this.ctx.pushRootTask({ kind: "group", id: group.id }, true);
		}
	}

	private startRoot(): void {
		if (isTerminalStatus(this.ctx.getRootStatus()) && !this.hasPendingRootWork()) {
			return;
		}

		this.ctx.setRootPaused(false);
		this.ctx.setRootCanceled(false);
		this.ctx.setRootStatus(DownloadStatus.DOWNLOADING);

		for (const file of this.ctx.files.values()) {
			if (!file.groupId && file.status === DownloadStatus.PAUSED) {
				this.ctx.setFileStatus(file, DownloadStatus.QUEUED);
				this.ctx.pushRootTask({ kind: "file", id: file.id }, true);
			}
		}

		for (const group of this.ctx.groups.values()) {
			if (!isTerminalStatus(group.status)) {
				this.resumeGroupEntries(group);
			}
		}

		this.ctx.rootQueue.resume();
		this.ctx.checkGlobalCompletion();
	}

	private startGroup(group: InternalGroupEntry): void {
		this.resumeGroupEntries(group);
		if (group.status !== DownloadStatus.QUEUED) {
			return;
		}
		if (!this.ctx.getRootPaused()) {
			this.ctx.rootQueue.resume();
			return;
		}
		this.ctx.removeRootTask("group", group.id);
		this.ctx.setRootCanceled(false);
		this.ctx.setRootStatus(DownloadStatus.DOWNLOADING);
		void this.ctx.executeGroup(group.id);
	}

	private startFile(file: InternalFileEntry): void {
		if (file.status === DownloadStatus.PAUSED) {
			this.ctx.setFileStatus(file, DownloadStatus.QUEUED);
		}
		if (file.status !== DownloadStatus.QUEUED) {
			return;
		}

		if (file.groupId) {
			const parentGroup = this.ctx.groups.get(file.groupId);
			if (!this.ctx.getRootPaused() && parentGroup && !parentGroup.paused) {
				this.ctx.removeGroupFile(parentGroup, file.id);
				this.ctx.pushGroupFile(parentGroup, file.id, true);
				if (parentGroup.active) {
					parentGroup.queue.resume();
				} else if (!this.ctx.isRootTaskQueued("group", parentGroup.id)) {
					this.ctx.pushRootTask({ kind: "group", id: parentGroup.id }, true);
				}
				return;
			}
			if (parentGroup) {
				this.ctx.removeGroupFile(parentGroup, file.id);
			}
			this.ctx.setRootCanceled(false);
			this.ctx.setRootStatus(DownloadStatus.DOWNLOADING);
			void this.ctx.executeFile(file.id);
			return;
		}

		if (!this.ctx.getRootPaused()) {
			this.ctx.removeRootTask("file", file.id);
			this.ctx.pushRootTask({ kind: "file", id: file.id }, true);
			this.ctx.rootQueue.resume();
			return;
		}
		this.ctx.removeRootTask("file", file.id);
		this.ctx.setRootCanceled(false);
		this.ctx.setRootStatus(DownloadStatus.DOWNLOADING);
		void this.ctx.executeFile(file.id);
	}

	start(targetId?: string): void {
		if (targetId === undefined) {
			this.startRoot();
			return;
		}
		const group = this.ctx.groups.get(targetId);
		if (group) {
			this.startGroup(group);
			return;
		}
		const file = this.ctx.files.get(targetId);
		if (file) {
			this.startFile(file);
			return;
		}
		throw new DownloadError("ITEM_NOT_FOUND", `Target not found: ${targetId}`);
	}

	private pauseRoot(): void {
		if (isTerminalStatus(this.ctx.getRootStatus())) {
			return;
		}
		this.ctx.setRootPaused(true);
		this.ctx.rootQueue.pause();
		this.ctx.setRootStatus(DownloadStatus.PAUSED);

		for (const group of this.ctx.groups.values()) {
			if (!isTerminalStatus(group.status)) {
				group.paused = true;
				group.queue.pause();
				this.ctx.setGroupStatus(group, DownloadStatus.PAUSED);
				group.activeResolve?.();
			}
		}

		for (const [fileId, abortRecord] of this.ctx.activeAborts.entries()) {
			const file = this.ctx.files.get(fileId);
			abortRecord.reason = "paused";
			abortRecord.controller.abort();
			if (file) {
				this.ctx.setFileStatus(file, DownloadStatus.PAUSED);
			}
		}
	}

	private pauseGroup(group: InternalGroupEntry): void {
		group.paused = true;
		group.queue.pause();
		this.ctx.removeRootTask("group", group.id);
		if (!isTerminalStatus(group.status)) {
			this.ctx.setGroupStatus(group, DownloadStatus.PAUSED);
		}
		for (const fileId of group.fileIds) {
			const abortRecord = this.ctx.activeAborts.get(fileId);
			if (abortRecord) {
				abortRecord.reason = "paused";
				abortRecord.controller.abort();
			}
			const file = this.ctx.files.get(fileId);
			if (file && file.status === DownloadStatus.DOWNLOADING) {
				this.ctx.setFileStatus(file, DownloadStatus.PAUSED);
			}
		}
		group.activeResolve?.();
		if (this.ctx.getRootPaused()) {
			this.ctx.reconcileRootStatus();
		}
	}

	private pauseFile(file: InternalFileEntry): void {
		if (isTerminalStatus(file.status)) {
			return;
		}
		if (file.groupId) {
			const parentGroup = this.ctx.groups.get(file.groupId);
			if (parentGroup) {
				this.ctx.removeGroupFile(parentGroup, file.id);
			}
		} else {
			this.ctx.removeRootTask("file", file.id);
		}

		const abortRecord = this.ctx.activeAborts.get(file.id);
		if (abortRecord) {
			abortRecord.reason = "paused";
			abortRecord.controller.abort();
		}
		this.ctx.setFileStatus(file, DownloadStatus.PAUSED);
		if (this.ctx.getRootPaused()) {
			this.ctx.reconcileRootStatus();
		}
	}

	pause(targetId?: string): void {
		if (targetId === undefined) {
			this.pauseRoot();
			return;
		}
		const group = this.ctx.groups.get(targetId);
		if (group) {
			this.pauseGroup(group);
			return;
		}
		const file = this.ctx.files.get(targetId);
		if (file) {
			this.pauseFile(file);
			return;
		}
		throw new DownloadError("ITEM_NOT_FOUND", `Target not found: ${targetId}`);
	}

	private cancelAndCleanupFile(file: InternalFileEntry): void {
		const partPathToRemove = file.partPath;
		file.partPath = undefined;
		this.ctx.setFileStatus(file, DownloadStatus.CANCELED);
		void this.ctx.removePartFileSafely(partPathToRemove);
		void this.ctx.removeHlsTempDirSafely(file.metadata);
	}

	private cancelRoot(): void {
		this.ctx.setRootPaused(true);
		this.ctx.setRootCanceled(true);
		this.ctx.rootQueue.kill();
		this.ctx.queuedRootKeys.clear();
		this.ctx.queuedGroupFileIds.clear();

		for (const group of this.ctx.groups.values()) {
			group.paused = false;
			group.queue.kill();
			if (!isTerminalStatus(group.status)) {
				this.ctx.setGroupStatus(group, DownloadStatus.CANCELED);
			}
			group.activeResolve?.();
		}

		for (const [fileId, abortRecord] of this.ctx.activeAborts.entries()) {
			abortRecord.reason = "canceled";
			abortRecord.controller.abort();
			const file = this.ctx.files.get(fileId);
			if (file) {
				this.ctx.setFileStatus(file, DownloadStatus.CANCELED);
			}
		}

		for (const file of this.ctx.files.values()) {
			if (!isTerminalStatus(file.status)) {
				this.cancelAndCleanupFile(file);
			}
		}

		this.ctx.setRootStatus(DownloadStatus.CANCELED);
	}

	private cancelGroup(group: InternalGroupEntry): void {
		group.paused = false;
		group.queue.kill();
		this.ctx.removeRootTask("group", group.id);
		for (const fileId of group.fileIds) {
			this.ctx.queuedGroupFileIds.delete(fileId);
			const abortRecord = this.ctx.activeAborts.get(fileId);
			if (abortRecord) {
				abortRecord.reason = "canceled";
				abortRecord.controller.abort();
			}
			const file = this.ctx.files.get(fileId);
			if (file && !isTerminalStatus(file.status)) {
				this.cancelAndCleanupFile(file);
			}
		}
		this.ctx.setGroupStatus(group, DownloadStatus.CANCELED);
		group.activeResolve?.();
		this.ctx.checkGlobalCompletion();
		if (this.ctx.getRootPaused()) {
			this.ctx.reconcileRootStatus();
		}
	}

	private cancelFile(file: InternalFileEntry): void {
		if (isTerminalStatus(file.status)) {
			return;
		}
		if (file.groupId) {
			const parentGroup = this.ctx.groups.get(file.groupId);
			if (parentGroup) {
				this.ctx.removeGroupFile(parentGroup, file.id);
			}
		} else {
			this.ctx.removeRootTask("file", file.id);
		}

		const abortRecord = this.ctx.activeAborts.get(file.id);
		if (abortRecord) {
			abortRecord.reason = "canceled";
			abortRecord.controller.abort();
		}
		this.cancelAndCleanupFile(file);

		if (file.groupId) {
			const parentGroup = this.ctx.groups.get(file.groupId);
			if (parentGroup) {
				this.ctx.checkGroupCompletion(parentGroup);
			}
		} else {
			this.ctx.checkGlobalCompletion();
		}
		if (this.ctx.getRootPaused()) {
			this.ctx.reconcileRootStatus();
		}
	}

	cancel(targetId?: string): void {
		if (targetId === undefined) {
			this.cancelRoot();
			return;
		}
		const group = this.ctx.groups.get(targetId);
		if (group) {
			this.cancelGroup(group);
			return;
		}
		const file = this.ctx.files.get(targetId);
		if (file) {
			this.cancelFile(file);
			return;
		}
		throw new DownloadError("ITEM_NOT_FOUND", `Target not found: ${targetId}`);
	}

	private requeueFailedFile(file: InternalFileEntry): void {
		this.ctx.setFileStatus(file, DownloadStatus.QUEUED);
		if (file.groupId) {
			const parentGroup = this.ctx.groups.get(file.groupId);
			if (parentGroup) {
				this.ctx.pushGroupFile(parentGroup, file.id, true);
				if (isTerminalStatus(parentGroup.status)) {
					this.ctx.setGroupStatus(parentGroup, DownloadStatus.QUEUED);
				}
				if (!parentGroup.active && !this.ctx.isRootTaskQueued("group", parentGroup.id)) {
					this.ctx.pushRootTask({ kind: "group", id: parentGroup.id }, true);
				}
				if (!parentGroup.paused && parentGroup.active) {
					parentGroup.queue.resume();
				}
			}
			return;
		}
		this.ctx.pushRootTask({ kind: "file", id: file.id }, true);
	}

	private finalizeRetry(count: number): void {
		if (count > 0) {
			this.ctx.resetRootIfTerminal();
			if (!this.ctx.getRootPaused()) {
				this.ctx.rootQueue.resume();
			}
		}
	}

	retry(targetId?: string): void {
		if (targetId === undefined) {
			let count = 0;
			for (const file of this.ctx.files.values()) {
				if (file.status === DownloadStatus.FAILED) {
					this.requeueFailedFile(file);
					count++;
				}
			}
			this.finalizeRetry(count);
			return;
		}

		const group = this.ctx.groups.get(targetId);
		if (group) {
			let count = 0;
			for (const fileId of group.fileIds) {
				const file = this.ctx.files.get(fileId);
				if (file && file.status === DownloadStatus.FAILED) {
					this.requeueFailedFile(file);
					count++;
				}
			}
			this.finalizeRetry(count);
			return;
		}

		const file = this.ctx.files.get(targetId);
		if (file) {
			if (file.status === DownloadStatus.FAILED) {
				this.requeueFailedFile(file);
				this.finalizeRetry(1);
			}
			return;
		}

		throw new DownloadError("ITEM_NOT_FOUND", `Target not found: ${targetId}`);
	}

	remove(targetId: string): void {
		const group = this.ctx.groups.get(targetId);
		if (group) {
			if (!isTerminalStatus(group.status)) {
				this.cancelGroup(group);
			}
			this.ctx.removeRootTask("group", group.id);
			for (const fileId of group.fileIds) {
				this.ctx.queuedGroupFileIds.delete(fileId);
				this.ctx.files.delete(fileId);
			}
			this.ctx.groups.delete(group.id);
			this.ctx.persistImmediately();
			return;
		}

		const file = this.ctx.files.get(targetId);
		if (file) {
			if (!isTerminalStatus(file.status)) {
				this.cancelFile(file);
			}
			if (file.groupId) {
				const parentGroup = this.ctx.groups.get(file.groupId);
				if (parentGroup) {
					this.ctx.removeGroupFile(parentGroup, file.id);
					parentGroup.fileIds = parentGroup.fileIds.filter((id) => id !== file.id);
				}
			} else {
				this.ctx.removeRootTask("file", file.id);
			}
			this.ctx.files.delete(file.id);
			this.ctx.persistImmediately();
			return;
		}

		throw new DownloadError("ITEM_NOT_FOUND", `Target not found: ${targetId}`);
	}

	clearCompleted(): number {
		let removedCount = 0;

		for (const [fileId, file] of Array.from(this.ctx.files.entries())) {
			if (file.status !== DownloadStatus.COMPLETED) {
				continue;
			}
			if (file.groupId) {
				const parentGroup = this.ctx.groups.get(file.groupId);
				if (parentGroup) {
					parentGroup.fileIds = parentGroup.fileIds.filter((id) => id !== fileId);
				}
			}
			this.ctx.files.delete(fileId);
			removedCount++;
		}

		for (const [groupId, group] of Array.from(this.ctx.groups.entries())) {
			if (group.status === DownloadStatus.COMPLETED && group.fileIds.length === 0) {
				this.ctx.groups.delete(groupId);
			}
		}

		if (removedCount > 0) {
			this.ctx.persistImmediately();
		}

		return removedCount;
	}
}
