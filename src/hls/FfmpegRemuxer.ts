import childProcess from "node:child_process";

import { DownloadError } from "../core/errors";

/**
 * Optional ffmpeg wrapper using `spawn(..., { shell: false })` and `-c copy` remuxing.
 */
export const FfmpegRemuxer = {
	isFfmpegAvailable(ffmpegPath = "ffmpeg"): Promise<boolean> {
		return new Promise<boolean>((resolve) => {
			let settled = false;
			const finish = (available: boolean) => {
				if (!settled) {
					settled = true;
					resolve(available);
				}
			};

			const child = childProcess.spawn(ffmpegPath, ["-version"], { shell: false, stdio: "ignore" });
			child.on("error", () => finish(false));
			child.on("close", (code) => finish(code === 0));
		});
	},

	remux(inputs: string[], outputPath: string, ffmpegPath = "ffmpeg", signal?: AbortSignal): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			const args = ["-y", ...inputs.flatMap((inputPath) => ["-i", inputPath]), "-c", "copy", outputPath];
			const child = childProcess.spawn(ffmpegPath, args, { shell: false, stdio: ["ignore", "ignore", "pipe"] });

			let stderr = "";
			child.stderr?.on("data", (chunk: Buffer) => {
				stderr += chunk.toString("utf8");
			});

			const onAbort = () => {
				child.kill();
				reject(new DOMException("Aborted", "AbortError"));
			};
			if (signal) {
				if (signal.aborted) {
					onAbort();
					return;
				}
				signal.addEventListener("abort", onAbort, { once: true });
			}

			child.on("error", (error: NodeJS.ErrnoException) => {
				signal?.removeEventListener("abort", onAbort);
				if (error.code === "ENOENT") {
					reject(new DownloadError("FFMPEG_NOT_FOUND", `ffmpeg binary not found: ${ffmpegPath}`, { cause: error }));
				} else {
					reject(new DownloadError("FFMPEG_REMUX_FAILED", `Failed to execute ffmpeg: ${error.message}`, { cause: error }));
				}
			});

			child.on("close", (code) => {
				signal?.removeEventListener("abort", onAbort);
				if (signal?.aborted) {
					return;
				}
				if (code === 0) {
					resolve();
				} else {
					reject(new DownloadError("FFMPEG_REMUX_FAILED", `ffmpeg exited with code ${code}: ${stderr.trim()}`));
				}
			});
		});
	},
};
