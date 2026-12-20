/** biome-ignore-all lint/suspicious/noConsole: <tests> */
import DownloadManager from "../src";
import { images } from "./images";

const uniqueImages = [...new Set(images)].slice(0, 3);

const dm = new DownloadManager({
	concurrency: 2,
	displayLog: true,
	retry: { maxAttempts: 2, baseDelayMs: 250 },
	conflictPolicy: "overwrite",
});

let pauseTimer: ReturnType<typeof setTimeout> | undefined;
let resumeTimer: ReturnType<typeof setTimeout> | undefined;

dm.onComplete(() => {
	clearTimeout(pauseTimer);
	clearTimeout(resumeTimer);
	console.log(">>> COMPLETE:", dm.getSnapshot());
});

dm.onProgress((progress) => {
	console.log(`[${progress.fileId}] ${progress.fileName} - ${progress.percentage.toFixed(2)}% - ${progress.speed.value} ${progress.speed.unit}`);
});

dm.onRetry((event) => {
	console.warn(`>>> RETRY [${event.fileId}] attempt ${event.attempt}/${event.maxAttempts} in ${event.delayMs}ms: ${event.error.message}`);
});

dm.onWarning((event) => {
	console.warn(`>>> WARNING [${event.code}]: ${event.message}`);
});

dm.onError((event) => {
	console.error(`>>> ERROR [${event.fileId}]:`, event.error.message);
});

const groupId = dm.addGroup({
	name: "images",
	concurrency: 2,
	directory: "./downloads",
	files: uniqueImages.map((url) => ({ url })),
});

dm.addFileToGroup(groupId, { url: uniqueImages[0], fileName: "image-0.jpg" });
// Intentional 404 to verify isolated failure does not fail the entire queue
dm.addFile({ url: "https://example.com/file1", directory: "./downloads", fileName: "file1.txt" });

console.log(">>> SNAPSHOT:", dm.getSnapshot());
dm.start();

pauseTimer = setTimeout(() => {
	dm.pause();
	console.log(">>> STATUS (paused):", dm.getStatus());
}, 3000);

resumeTimer = setTimeout(() => {
	dm.resume();
	console.log(">>> STATUS (resumed):", dm.getStatus());
}, 6000);
