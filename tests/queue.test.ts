import { describe, expect, it, vi } from "vitest";

import { DownloadError } from "../src/core/errors";
import { TaskQueue } from "../src/core/utils/TaskQueue";

describe("TaskQueue", () => {
	it("should respect the configured concurrency limit", async () => {
		let active = 0;
		let maxActive = 0;
		const processed: number[] = [];

		const drainPromise = new Promise<void>((resolve) => {
			const queue = new TaskQueue<number>(async (item) => {
				active++;
				maxActive = Math.max(maxActive, active);
				await new Promise((r) => setTimeout(r, 15));
				processed.push(item);
				active--;
			}, 2);

			queue.drain(() => resolve());
			queue.pause();
			for (const n of [1, 2, 3, 4, 5]) {
				queue.push(n);
			}
			expect(queue.length()).toBe(5);
			expect(queue.running()).toBe(0);
			queue.resume();
		});

		await drainPromise;
		expect(maxActive).toBe(2);
		expect(processed).toHaveLength(5);
	});

	it("should pause and resume processing without spurious drain while paused", async () => {
		const processed: string[] = [];
		const drainSpy = vi.fn();

		const queue = new TaskQueue<string>(async (item) => {
			processed.push(item);
		}, 1);

		queue.drain(drainSpy);
		queue.pause();
		queue.push("a");
		queue.push("b");

		await Promise.resolve();
		expect(processed).toEqual([]);
		expect(queue.length()).toBe(2);
		expect(drainSpy).not.toHaveBeenCalled();

		const done = new Promise<void>((resolve) => {
			queue.drain(() => {
				drainSpy();
				resolve();
			});
		});

		queue.resume();
		await done;

		expect(processed).toEqual(["a", "b"]);
		expect(drainSpy).toHaveBeenCalledOnce();
	});

	it("should prioritize items inserted via unshift (CA-05)", async () => {
		const processed: string[] = [];
		const done = new Promise<void>((resolve) => {
			const queue = new TaskQueue<string>(async (item) => {
				processed.push(item);
			}, 1);

			queue.pause();
			queue.drain(() => resolve());
			queue.push("second");
			queue.unshift("first");
			queue.resume();
		});

		await done;
		expect(processed).toEqual(["first", "second"]);
	});

	it("should remove pending items matching predicate via removeWhere (CA-06)", () => {
		const queue = new TaskQueue<string>(async () => {}, 1);
		queue.pause();
		queue.push("a");
		queue.push("b");
		queue.push("c");

		const removed = queue.removeWhere((item) => item === "b");
		expect(removed).toEqual(["b"]);
		expect(queue.length()).toBe(2);
	});

	it("should update concurrency dynamically via setConcurrency and reject invalid values (CA-03, CA-04)", async () => {
		const queue = new TaskQueue<number>(async () => {}, 1);
		expect(() => queue.setConcurrency(0)).toThrowError(DownloadError);
		expect(() => queue.setConcurrency(-1)).toThrowError(expect.objectContaining({ code: "INVALID_CONCURRENCY" }));
		expect(() => queue.setConcurrency(1.5)).toThrowError(expect.objectContaining({ code: "INVALID_CONCURRENCY" }));

		let active = 0;
		let maxActive = 0;
		const done = new Promise<void>((resolve) => {
			const dynamicQueue = new TaskQueue<number>(async () => {
				active++;
				maxActive = Math.max(maxActive, active);
				await new Promise((r) => setTimeout(r, 20));
				active--;
			}, 1);

			dynamicQueue.pause();
			dynamicQueue.drain(() => resolve());
			for (const n of [1, 2, 3, 4]) {
				dynamicQueue.push(n);
			}
			dynamicQueue.resume();
			dynamicQueue.setConcurrency(3);
		});

		await done;
		expect(maxActive).toBe(3);
	});

	it("should clear pending items and not emit drain when killed", async () => {
		const drainSpy = vi.fn();
		const worker = vi.fn(async () => {});

		const queue = new TaskQueue<number>(worker, 1);
		queue.drain(drainSpy);
		queue.pause();
		queue.push(1);
		queue.push(2);

		queue.kill();

		expect(queue.length()).toBe(0);
		expect(worker).not.toHaveBeenCalled();
		expect(drainSpy).not.toHaveBeenCalled();
	});

	it("should normalize non-Error rejections and continue processing remaining items", async () => {
		const errors: Array<{ message: string; item: number }> = [];
		const succeeded: number[] = [];

		const done = new Promise<void>((resolve) => {
			const queue = new TaskQueue<number>(async (item) => {
				if (item === 1) {
					throw new Error("boom");
				}
				if (item === 2) {
					throw "raw-error";
				}
				succeeded.push(item);
			}, 1);

			queue.error((err, item) => {
				errors.push({ message: err.message, item });
			});
			queue.drain(() => resolve());

			queue.push(1);
			queue.push(2);
			queue.push(3);
		});

		await done;
		expect(errors).toEqual([
			{ message: "boom", item: 1 },
			{ message: "raw-error", item: 2 },
		]);
		expect(succeeded).toEqual([3]);
	});
});
