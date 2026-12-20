# Getting Started

`@heliomarpm/dl-stream` is a lightweight Node.js library for managing concurrent HTTP downloads via native streams with zero runtime dependencies.

## Requirements

- Node.js `>= 22`

## Installation

```bash
npm install @heliomarpm/dl-stream
```

## Basic Usage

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
  console.log(
    `${progress.fileName}: ${progress.percentage.toFixed(1)}% (${progress.speed.value} ${progress.speed.unit})`
  );
});

downloadManager.onError((error, item) => {
  console.error(`Failed to download ${item.fileName}:`, error.message);
});

downloadManager.onComplete(() => {
  console.log("All downloads completed!");
});

downloadManager.start();
```

## Lifecycle Control

- `start()`: starts or resumes the download queue.
- `pause()`: pauses dispatching new downloads.
- `cancel()`: clears pending items and aborts all active downloads.
- `queueCount()`: returns the number of items waiting in the queue.
- `queueStatus()`: returns the current `DownloadStatus`.
