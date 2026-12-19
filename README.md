<div id="top" align="center" style="text-align:center;">
<h1>
  <br>📥Download Stream <a href="https://navto.me/heliomarpm" target="_blank"><img src="https://navto.me/assets/navigatetome-brand.png" width="32"/></a>

  [![Test][url-test-badge]][url-test]
  [![Coverage][url-coverage-badge]][url-coverage-report]
  [![DeepScan grade][url-deepscan-badge]][url-deepscan]
  [![CodeFactor][url-codefactor-badge]][url-codefactor]

  [![NPM version][url-npm-badge]][url-npm]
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

The `DownloadManager` class is responsible for managing download tasks. It uses the `Helpers` class to handle file-related operations and the `async` library for task queuing and concurrency control.

## Example Usage

```javascript
const downloadManager = new DownloadManager(3); // Create a new DownloadManager with a concurrency of 3
downloadManager.enqueueItem({ url: 'https://example.com/file1', directory: './downloads', fileName: 'file1.txt' }); // Enqueue a download task
downloadManager.enqueueItem({ url: 'https://example.com/file2', directory: './downloads', fileName: 'file2.txt' });
downloadManager.start(); // Start the download tasks
downloadManager.onProgress((progress) => {
  console.log(`Download progress: ${progress.percentage}%`);
});
downloadManager.onComplete(() => {
  console.log('All downloads completed');
});
```

## Code Analysis

### Main functionalities

- Manages download tasks, including starting, pausing, resuming, and canceling tasks.
- Uses the `Helpers` class to handle file-related operations.
- Uses the `async` library for task queuing and concurrency control.
- Emits events for progress and completion of downloads.
___

### Methods

- `constructor(concurrency: number = 1, displayLog: boolean = false)`: Initializes a new instance of the `DownloadManager` class with the specified concurrency and display log settings.
- `start()`: Starts the download tasks.
- `pause()`: Pauses the download tasks.
- `resume()`: Resumes the download tasks.
- `cancel()`: Cancels the download tasks.
- `enqueueItem(item: DownloadItem)`: Enqueues a download task.
- `onProgress(callback: (progress: DownloadProgress) => void)`: Registers a callback function to be called when a progress event is emitted.
- `onError(callback: (error: Error, task: DownloadItem) => void)`: Registers a callback function to be called when an error event is emitted.
- `onComplete(callback: () => void)`: Registers a callback function to be called when a complete event is emitted.
- `queueCount()`: Returns the number of tasks in the task queue.
- `queueStatus()`: Returns the current status of the download stream.

___

### Fields

- `queue`: An instance of the `async.QueueObject` class from the `async` library, used for task queuing and concurrency control.
- `status`: The current status of the download tasks.
- `helper`: An instance of the `Helpers` class, used for file-related operations.
- `_displayLog`: A boolean flag indicating whether to display log messages.

## 📦 Project Scripts

- `npm run check` — runs formatter, linter and import sorting to the requested files
- `npm run format` — run the formatter on a set of files
- `npm run lint` — run various checks on a set of files
- `npm run test` — run unit tests
- `npm run test:c` — run unit tests with coverage
- `npm run docs:dev` — run documentation locally
- `npm run commit` — run conventional commits check
- `npm run release:test` — dry run semantic release
- `npm run build` — build library

## 📦 Dependencies

- [![async](https://img.shields.io/github/package-json/dependency-version/heliomarpm/dl-stream/async)](https://caolan.github.io/async/v3/): Async is a utility module which provides straight-forward, powerful functions for working with asynchronous JavaScript.
- [![axios](https://img.shields.io/github/package-json/dependency-version/heliomarpm/dl-stream/axios)](https://axios-http.com/): Promise based HTTP client for the browser and node.js

✅ Zero runtime dependencies | Lightweight & secure  
🔄 All devDependencies are pinned to exact versions


## 🤝 Contributions and Support

There are several ways to contribute:

- ⭐ Star the repository
- 🐞 Report bugs
- 💡 Suggest features or new stacks
- 🧾 Improve the documentation
- 📢 Share the project

To propose an improvement or contribution, please check the [Contribution Guide](./docs/CONTRIBUTING.md).\
If you need help or have encountered an issue, please refer to the [Support](./docs/SUPPORT.md) page or open an [Issue](https://github.com/heliomarpm/dl-stream/issues). Please also read the [Code of Conduct](./docs/CODE_OF_CONDUCT.md).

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
[url-test]: https://github.com/heliomarpm/dl-stream/actions/workflows/0.test.yml
[url-test-badge]: https://github.com/heliomarpm/dl-stream/actions/workflows/0.test.yml/badge.svg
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
