<div id="top" align="center" style="text-align:center;">
<h1>
  <img src="./docs/public/logo.svg" alt="Download Stream" width="128" />
  <br>Download Stream <a href="https://navto.me/heliomarpm" target="_blank"><img src="https://navto.me/assets/navigatetome-brand.png" width="32"/></a>

  [![Test][url-test-badge]][url-test]
  [![Coverage][url-coverage-badge]][url-coverage-report]
  [![DeepScan][url-deepscan-badge]][url-deepscan]
  [![CodeFactor][url-codefactor-badge]][url-codefactor]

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

## 📚 About

`@heliomarpm/dl-stream` is a lightweight Node.js library for queuing concurrent HTTP downloads via streams. It relies exclusively on native Node.js APIs (`fetch`, Web Streams, `node:stream/promises`, `AbortSignal`, and `node:fs`) and an internal `TaskQueue`, shipping **zero runtime dependencies** with dual ESM + CJS builds for Node.js `>=22`.

## Installation

```bash
npm install @heliomarpm/dl-stream
```

## Example Usage

```ts
import DownloadManager from "@heliomarpm/dl-stream";

const downloadManager = new DownloadManager(3); // max 3 concurrent downloads

downloadManager.enqueueItem({
  url: "https://example.com/file1.zip",
  directory: "./downloads",
  fileName: "file1.zip",
});

downloadManager.enqueueItem({
  url: "https://example.com/file2.zip",
  directory: "./downloads",
  options: {
    timeout: 10000,
    headers: { Authorization: "Bearer <token>" },
  },
});

downloadManager.onProgress((progress) => {
  console.log(`${progress.fileName}: ${progress.percentage.toFixed(1)}% (${progress.speed.value} ${progress.speed.unit})`);
});

downloadManager.onError((error, item) => {
  console.error(`Failed to download ${item.fileName}:`, error.message);
});

downloadManager.onComplete(() => {
  console.log("All downloads completed");
});

downloadManager.start();
```

## API

### Main functionalities

- Manages download tasks in a concurrent queue backed by the internal `TaskQueue`.
- Streams HTTP responses directly to disk using native `fetch`, `Readable.fromWeb`, and `node:stream/promises` `pipeline`.
- Supports `start()` (start or resume), `pause()`, and `cancel()` (clears pending tasks and aborts active downloads via `AbortController`).
- Emits `progress` (percentage and formatted transfer speed), `error`, and `complete` events.

### Methods (`DownloadManager`)

- `constructor(concurrency: number = 1, displayLog: boolean = false)`: Initializes a new `DownloadManager` instance with the specified concurrency limit and optional console logging.
- `start()`: Starts or resumes the download queue.
- `pause()`: Pauses dispatching new download tasks.
- `cancel()`: Clears pending tasks and aborts all active downloads.
- `enqueueItem(item: DownloadItem)`: Adds a download task to the queue.
- `onProgress(callback: (progress: DownloadProgress) => void)`: Registers a listener for progress updates.
- `onError(callback: (error: Error, item: DownloadItem) => void)`: Registers a listener for download errors.
- `onComplete(callback: () => void)`: Registers a listener called when all queued downloads complete.
- `queueCount()`: Returns the number of pending tasks in the queue.
- `queueStatus()`: Returns the current `DownloadStatus`.

### Exports

- Default: `DownloadManager`
- Enum: `DownloadStatus`
- Utilities: `FileHelper`, `SpeedFormatter`, `ConsoleLog`
- Types: `DownloadItem`, `DownloadProgress`, `DownloadRequestOptions`

## 📦 Project Scripts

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
[url-github-sponsors-badge]: https://img.shields.io/badge/GitHub%20-Sponsor-1C1E26?style=for-the-badge&labelColor=1C1E26&color=db61a2
[url-test]: https://github.com/heliomarpm/dl-stream/actions/workflows/ci-quality.yml
[url-test-badge]: https://github.com/heliomarpm/dl-stream/actions/workflows/ci-quality.yml/badge.svg
[url-coverage-badge]: https://img.shields.io/endpoint?url=https://heliomarpm.github.io/dl-stream/coverage/coverage-badge.json
[url-coverage-report]: https://heliomarpm.github.io/dl-stream/coverage
[url-codeql]: https://github.com/heliomarpm/dl-stream/actions/workflows/codeql.yml/badge.svg

<!-- other badges -->
[url-codefactor]: https://www.codefactor.io/repository/github/heliomarpm/dl-stream
[url-codefactor-badge]: https://www.codefactor.io/repository/github/heliomarpm/dl-stream/badge
[url-deepscan]: https://deepscan.io/dashboard#view=project&tid=19612&pid=25345&bid=791228
[url-deepscan-badge]: https://deepscan.io/api/teams/19612/projects/25345/branches/791228/badge/grade.svg
[url-downloads]: http://badge.fury.io/js/@heliomarpm/dl-stream.svg
[url-downloads-badge]: https://img.shields.io/npm/d18m/@heliomarpm/dl-stream.svg
[url-npm]: https://www.npmjs.com/package/@heliomarpm/dl-stream
[url-npm-badge]: https://img.shields.io/npm/v/@heliomarpm/dl-stream.svg
