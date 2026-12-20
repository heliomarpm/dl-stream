---
pageType: home

hero:
  name: "DL-Stream"
  text: Queued HTTP Stream Downloads
  tagline: Lightweight Node.js library with concurrency control, native fetch streams, and zero runtime dependencies.
  image:
    src: /logo.svg
    alt: dl-stream logo
  actions:
    - theme: brand
      text: Getting Started
      link: /guide/getting-started
    - theme: alt
      text: API Reference
      link: /api/
    - theme: alt
      text: Live Demo
      link: https://dl-stream.vercel.app

features:
  - title: Zero Runtime Dependencies
    details: Built exclusively on native Node.js APIs (fetch, Web Streams, pipeline, AbortSignal) and an internal TaskQueue.
  - title: Concurrency Control
    details: Configure maximum parallel downloads with pause, start, and real-time cancel support.
  - title: Progress & Speed Events
    details: Listen to onProgress, onError, and onComplete events with formatted transfer speeds (B/s to GB/s).
---
