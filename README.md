<div id="top" align="center" style="text-align:center;">
<h1>
  <img src="./docs/public/logo.svg" alt="Download Stream" width="128" />
  <br>Download Stream <a href="https://navto.me/heliomarpm" target="_blank"><img src="https://navto.me/assets/navigatetome-brand.png" width="32" alt="navto.me"/></a>

  [![Test][url-test-badge]][url-test]
  [![Coverage][url-coverage-badge]][url-coverage-report]
  [![CodeFactor][url-codefactor-badge]][url-codefactor]
  [![DeepScan][url-deepscan-badge]][url-deepscan]

  [![NPM Version][url-npm-badge]][url-npm]
  [![Downloads][url-downloads-badge]][url-downloads]

</h1>

<div class="badges">

[![PayPal][url-paypal-badge]][url-paypal]
[![Ko-fi][url-kofi-badge]][url-kofi]
[![Liberapay][url-liberapay-badge]][url-liberapay]
[![GitHub Sponsors][url-github-sponsors-badge]][url-github-sponsors]

</div>
</div>

## 📚 Overview

`@heliomarpm/dl-stream` is a lightweight Node.js library for queuing concurrent HTTP downloads via streams. It relies exclusively on native Node.js APIs (`fetch`, Web Streams, `node:stream/promises`, `node:crypto`, `AbortSignal`, and `node:fs`) and an internal `TaskQueue`, shipping **zero runtime dependencies** with dual ESM + CJS builds for Node.js `>=22.18.0`.

## 🎬 Interactive Demo

Try the interactive web demo live at **[dl-stream.vercel.app](https://dl-stream.vercel.app)**, or run it locally with the real Node.js engine (`npm run demo:web` / `npm run demo:cli`).

[![DL-Stream Web Demo](./docs/public/demo-web.gif)](https://dl-stream.vercel.app)

## ⚡ Installation

```bash
npm install @heliomarpm/dl-stream
```

## ☕ Example Usage

```ts
import DownloadManager from "@heliomarpm/dl-stream";

const downloadManager = new DownloadManager({
  concurrency: 3, // max 3 concurrent root entries (files or groups)
  retry: { maxAttempts: 3, baseDelayMs: 500 },
  conflictPolicy: "rename",
});

const fileId = downloadManager.addFile({
  url: "https://example.com/file1.zip",
  directory: "./downloads",
  fileName: "file1.zip",
});

const groupId = downloadManager.addGroup({
  name: "assets",
  concurrency: 2,
  directory: "./downloads/assets",
  files: [
    {
      url: "https://example.com/file2.zip",
      options: {
        timeout: 10000,
        headers: { Authorization: "Bearer <token>" },
      },
    },
  ],
});

downloadManager.addFileToGroup(groupId, { url: "https://example.com/file3.zip" });

downloadManager.onProgress((progress) => {
  console.log(`[${progress.fileId}] ${progress.fileName}: ${progress.percentage.toFixed(1)}% (${progress.speed.value} ${progress.speed.unit})`);
});

downloadManager.onRetry((event) => {
  console.warn(`Retrying ${event.fileId} (attempt ${event.attempt}/${event.maxAttempts} in ${event.delayMs}ms)`);
});

downloadManager.onError((event) => {
  console.error(`Failed to download ${event.fileId}:`, event.error.message);
});

downloadManager.onComplete(() => {
  console.log("All downloads completed");
});

downloadManager.start();
downloadManager.pause(fileId);
downloadManager.resume(fileId);
```

### Persistent Resume (`JsonFileStore` + `restore()`)

```ts
import DownloadManager, { JsonFileStore } from "@heliomarpm/dl-stream";

const store = new JsonFileStore("./.dl-state.json");
const dm = new DownloadManager({
  concurrency: 2,
  persistence: {
    store,
    flushIntervalMs: 1000,
    onResumeUnsupported: "restart", // or "fail"
    persistHeaders: false, // omits Authorization, Cookie, Proxy-Authorization
  },
});

// After process or computer restart:
const result = await dm.restore();
console.log(`Restored ${result.restoredFiles} files (${result.reconciledFiles} reconciled from disk)`);

dm.resume();
// Later, before exiting:
await dm.close();
```

### HLS (`.m3u8`) & Quality Selection

```ts
import DownloadManager, { inspectHls } from "@heliomarpm/dl-stream";

const info = await inspectHls("https://cdn.example.com/master.m3u8");
console.log(info.variants, info.audioTracks);

const dm = new DownloadManager({ concurrency: 1 });
dm.addFile({
  url: "https://cdn.example.com/master.m3u8",
  directory: "./downloads",
  fileName: "video.m3u8",
  hls: {
    quality: { height: 1080 }, // "highest" | "lowest" | { height?, maxBandwidth? } | fn
    audioLanguage: "pt",
    segmentConcurrency: 4,
    remux: "auto", // "auto" | "never" | "always" (uses optional ffmpeg with -c copy)
    demuxedWithoutFfmpeg: "fail", // "fail" | "separate"
  },
});

dm.start();
```

## 📑 API

### Main functionalities

- Unified 2-level queue (`DownloadManager`) managing standalone files and groups with stable IDs (`crypto.randomUUID()` or caller-provided).
- Dynamic concurrency control at both root level and per-group via `setConcurrency(n, groupId?)`.
- Granular lifecycle control (`start`, `pause`, `resume`, `cancel`) globally, per group, or per file, with immediate stream abort via `AbortController`.
- Persistent resume across restarts via pluggable `StateStore` / atomic `JsonFileStore`, `.part` files, and HTTP `Range`/`If-Range` (`206 Partial Content`).
- Native VOD HLS (`.m3u8`) parser, `inspectHls()`, quality selection, concurrent resumable segment queue, `AES-128` decryption (`node:crypto`), and optional `ffmpeg` remux (`spawn` without shell, `-c copy`).
- Automatic retry with exponential backoff (`retry` event), `Content-Disposition` filename resolution/sanitization, `conflictPolicy` (`overwrite | rename | skip`), `DownloadStatus.PARTIAL`, and `QueueSummary`.
- Optional file integrity check (`checksum: { algorithm: "sha256" | "sha512" | "md5", value }`) and bandwidth throttling (`maxBytesPerSecond`) globally or per file.
- Streams HTTP responses directly to disk using native `fetch`, `Readable.fromWeb`, and `node:stream/promises` `pipeline`.
- Emits typed events: `progress`, `statusChange`, `retry`, `warning`, `error`, and `complete`.

### Methods (`DownloadManager`)

- `constructor(options?: DownloadManagerOptions)`: Initializes a unified `DownloadManager`.
- `addFile(input: DownloadFileInput): string`: Adds a standalone file to the root queue and returns its ID.
- `addGroup(input?: DownloadGroupInput): string`: Adds a group to the root queue and returns its ID.
- `addFileToGroup(groupId: string, input: DownloadFileInput): string`: Adds a file to an existing group.
- `setConcurrency(concurrency: number, groupId?: string): void`: Updates root or group concurrency dynamically.
- `start(targetId?: string)` / `resume(targetId?: string)`: Starts or resumes globally, for a group, or for a single file.
- `pause(targetId?: string)`: Pauses globally, a group, or a single file, aborting active streams immediately.
- `cancel(targetId?: string)`: Cancels globally, a group, or a single file, aborting active streams and clearing pending items / `.part` / HLS temp directories.
- `restore(): Promise<RestoreResult>`: Restores persisted groups and files from `StateStore`, reconciling `.part` sizes from disk.
- `flush(): Promise<void>`: Forces immediate persistence of pending state changes.
- `close(): Promise<void>`: Pauses active streams, clears debounce timers, and flushes state.
- `retry(targetId?: string): void`: Re-enqueues failed downloads globally, for a group, or for a single file keeping the same IDs.
- `remove(targetId: string): void`: Removes a file or group from memory (canceling it first if non-terminal).
- `clearCompleted(): number`: Removes completed files and empty completed groups, returning the removed count.
- `getStatus(targetId?: string): DownloadStatus`: Returns the status of the root queue, a group, or a file.
- `getSnapshot(): QueueSnapshot`: Returns an immutable snapshot of the queue state including `summary` (`QueueSummary`) and aggregated `progress` (`AggregateProgress`).
- `onProgress`, `onStatusChange`, `onRetry`, `onWarning`, `onError`, `onComplete`: Event subscription methods, each returning an `unsubscribe` callback `() => void`.

### Exports

- Default & Named: `DownloadManager`
- Classes: `DownloadError`, `TaskQueue`, `TokenBucket`, `JsonFileStore`, `HlsController`, `HlsDecryptor`
- Functions & Helpers: `inspectHls`, `isHlsUrl`, `isHlsContentType`, `HlsParser`, `FfmpegRemuxer`, `sanitizePersistedOptions`, `verifyFileChecksum`, `createThrottleStream`, `FileHelper`, `SpeedFormatter`, `ConsoleLog`
- Enum: `DownloadStatus` (`queued`, `downloading`, `paused`, `completed`, `partial`, `failed`, `canceled`)
- Types: `AggregateProgress`, `ChecksumAlgorithm`, `ChecksumOptions`, `ConflictPolicy`, `DownloadErrorCode`, `DownloadFileInput`, `DownloadGroupInput`, `DownloadItem`, `DownloadManagerOptions`, `DownloadProgress`, `DownloadRequestOptions`, `ErrorEvent`, `FileSnapshot`, `GroupSnapshot`, `HlsAudioTrack`, `HlsByteRange`, `HlsInspectionResult`, `HlsKeyInfo`, `HlsMapInfo`, `HlsMasterPlaylist`, `HlsMediaPlaylist`, `HlsOptions`, `HlsPersistedMetadata`, `HlsQualitySelector`, `HlsSegment`, `HlsVariant`, `PersistedFileEntry`, `PersistedGroupEntry`, `PersistedQueueState`, `PersistenceOptions`, `QueueSnapshot`, `QueueSummary`, `RestoreResult`, `ResumeUnsupportedPolicy`, `RetryEvent`, `RetryOptions`, `StateStore`, `StatusChangeEvent`, `WarningEvent`

## 📦 Project Scripts

All scripts are defined in [`package.json`](./package.json):

- `npm run check` — runs Biome formatter, linter, and import sorting
- `npm run format` — formats files with Biome
- `npm run lint` — lints files with Biome
- `npm run typecheck` — runs TypeScript type checking (`tsc --noEmit`)
- `npm run test` — runs unit tests with Vitest
- `npm run test:c` — runs unit tests with coverage (`v8`)
- `npm run build` — builds dual ESM/CJS output and `.d.*` declarations with `tsdown`
- `npm run build:dev` — builds in watch mode with sourcemaps
- `npm run docs` — builds documentation with Rspress
- `npm run docs:dev` — starts the local Rspress documentation server
- `npm run docs:preview` — previews the built documentation site

## 📦 Dependencies

✅ Zero runtime dependencies | Lightweight & secure

## 🤝 Contributions and Support

There are several ways to contribute:

- ⭐ Star the repository
- 🐞 Report bugs
- 💡 Suggest features or improvements
- 🧾 Improve the documentation
- 📢 Share the project

To propose an improvement or contribution, please check the [Contribution Guide](./docs/CONTRIBUTING.md).\
If you need help or encountered an issue, please open an [Issue](https://github.com/heliomarpm/dl-stream/issues). Please also read the [Code of Conduct](./docs/CODE_OF_CONDUCT.md).

Thanks to everyone who has already contributed:

[![Contributors](https://contrib.rocks/image?repo=heliomarpm/dl-stream)](https://github.com/heliomarpm/dl-stream/graphs/contributors)

###### Created with [contrib.rocks](https://contrib.rocks/image?repo=heliomarpm/dl-stream)

## 💵 Support the Project

If you like the project, please consider making a donation to the developer via `GitHub Sponsors`, `Ko-fi`, `PayPal`, or `Liberapay` — the choice is yours. 😉

<div class="badges">

[![PayPal][url-paypal-badge]][url-paypal]
[![Ko-fi][url-kofi-badge]][url-kofi]
[![Liberapay][url-liberapay-badge]][url-liberapay]
[![GitHub Sponsors][url-github-sponsors-badge]][url-github-sponsors]

</div>

## 📝 License

Distributed under the [MIT](./LICENSE) license © [Heliomar P. Marques](https://github.com/heliomarpm). [🔝](#top)

Feel free to use, customize, and extend these capabilities within your own development environments.

----

<!-- Sponsor badges -->
[url-github-sponsors]: https://github.com/sponsors/heliomarpm
[url-github-sponsors-badge]: https://img.shields.io/badge/GitHub%20-Sponsor-1C1E26?style=for-the-badge&labelColor=1C1E26&color=db61a2
[url-kofi]: https://ko-fi.com/heliomarpm
[url-kofi-badge]: https://img.shields.io/badge/kofi-1C1E26?style=for-the-badge&labelColor=1C1E26&color=ff5f5f
[url-liberapay]: https://liberapay.com/heliomarpm
[url-liberapay-badge]: https://img.shields.io/badge/liberapay-1C1E26?style=for-the-badge&labelColor=1C1E26&color=f6c915
[url-paypal]: https://bit.ly/paypal-sponsor-heliomarpm
[url-paypal-badge]: https://img.shields.io/badge/donate%20on-paypal-1C1E26?style=for-the-badge&labelColor=1C1E26&color=0475fe

<!-- GitHub Actions badges -->
[url-test]: https://github.com/heliomarpm/dl-stream/actions/workflows/ci-quality.yml
[url-test-badge]: https://github.com/heliomarpm/dl-stream/actions/workflows/ci-quality.yml/badge.svg
[url-coverage-badge]: https://img.shields.io/endpoint?url=https://heliomarpm.github.io/dl-stream/coverage/coverage-badge.json
[url-coverage-report]: https://heliomarpm.github.io/dl-stream/coverage
[url-codeql]: https://github.com/heliomarpm/dl-stream/actions/workflows/codeql.yml/badge.svg 

<!-- https://img.shields.io/endpoint?url=https://heliomarpm.github.io/dl-stream/coverage-badge.json&label=coverage&suffix=%25 -->

<!-- other badges -->
[url-codefactor]: https://www.codefactor.io/repository/github/heliomarpm/dl-stream
[url-codefactor-badge]: https://www.codefactor.io/repository/github/heliomarpm/dl-stream/badge
[url-deepscan]: https://deepscan.io/dashboard#view=project&tid=19612&pid=25345&bid=791228
[url-deepscan-badge]: https://deepscan.io/api/teams/19612/projects/25345/branches/791228/badge/grade.svg
[url-downloads]: http://badge.fury.io/js/@heliomarpm/dl-stream.svg
[url-downloads-badge]: https://img.shields.io/npm/d18m/@heliomarpm/dl-stream.svg
[url-npm]: https://www.npmjs.com/package/@heliomarpm/dl-stream
[url-npm-badge]: https://img.shields.io/npm/v/@heliomarpm/dl-stream.svg
