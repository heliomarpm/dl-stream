# Arquitetura do Sistema: @heliomarpm/dl-stream

> Atualizado em: 2026-12-19

## Estilo Arquitetural

- Biblioteca modular em TypeScript com **zero dependências de runtime**, orientada a eventos (`node:events`) e streams (`fetch` nativo + `node:stream/promises` + `node:fs`).
- Fachada única (`DownloadManager`) coordenando uma hierarquia fixa de 2 níveis (fila raiz de arquivos avulsos e grupos → arquivos por grupo) com IDs estáveis (`crypto.randomUUID()` ou informados pelo consumidor).

## Diagrama de Componentes

```mermaid
graph TD
    Consumer["Aplicação Consumidora"] --> Entry["src/index.ts"]
    Entry --> DM["DownloadManager (2 níveis + TaskQueue + EventEmitter)"]
    DM --> Store["StateStore / JsonFileStore (tmp + rename)"]
    DM --> Ctrl["Controller (fetch + .part + Range + Retry + Checksum + Throttle)"]
    DM --> HLS["HlsController (SegmentQueue + AES-128 + Concat / ffmpeg opcional)"]
    Ctrl -->|"Content-Type m3u8"| HLS
    Ctrl --> Utils["Utils (FileHelper, SpeedFormatter, ConsoleLog, ChecksumHelper, BandwidthThrottle)"]
    HLS --> Parser["HlsParser / inspectHls"]
    HLS --> Dec["HlsDecryptor (node:crypto)"]
    HLS --> Remux["FfmpegRemuxer (spawn shell: false)"]
    Ctrl --> HTTP["Servidor HTTP Externo"]
    HLS --> HTTP
    Ctrl --> FS["Sistema de Arquivos (node:fs)"]
    HLS --> FS
```

## Fluxo Principal de Execução

1. A aplicação instancia `new DownloadManager(options)` (concorrência raiz, `retry`, `conflictPolicy`, `persistence`, `maxBytesPerSecond`).
2. Se houver `persistence`, `await dm.restore()` carrega grupos e arquivos do `StateStore`, rebaixa itens `"downloading"` para `"paused"` e reconcilia `downloadedBytes` com o tamanho real dos arquivos `.part` no disco.
3. Arquivos avulsos (`addFile`) e grupos (`addGroup` / `addFileToGroup`) entram na mesma fila raiz com IDs únicos.
4. Ao executar um arquivo, `DownloadManager` despacha para `HlsController` (se `file.hls` estiver definido ou URL terminar em `.m3u8`) ou para `Controller` (que também detecta HLS em runtime via `Content-Type`).
5. `Controller` aplica `Range`/`If-Range` para retomar `.part` (`206 Partial Content`), trata `onResumeUnsupported`, resolve `Content-Disposition` sanitizado e `conflictPolicy`, aplica throttling (`TokenBucket`), valida `checksum` antes do `rename` atômico e faz retry com backoff exponencial.
6. `HlsController` parseia Master/Media Playlists VOD, baixa segmentos concorrentemente com retry por segmento, decripta `AES-128` via `node:crypto` (sem persistir chaves), persiste `completedSegments`, concatena (ou remuxa via `ffmpeg -c copy` se disponível/habilitado) e remove a pasta temporária após concluir.
7. `DownloadManager` emite eventos tipados (`progress`, `statusChange`, `retry`, `warning`, `error`, `complete`), todos retornando função `unsubscribe` (`() => void`), e consolida status (`COMPLETED`, `PARTIAL`, `FAILED`, `CANCELED`), `summary` e `progress` agregado no `getSnapshot()`.

## Módulos e Responsabilidades

| Módulo | Responsabilidade |
| :--- | :--- |
| [src/index.ts](../src/index.ts) | Entrypoint público (default `DownloadManager` + exports de classes, helpers e tipos) |
| [DownloadManager.ts](../src/core/DownloadManager.ts) | Fila unificada de 2 níveis, IDs, concorrência dinâmica, ciclo granular, `restore`/`flush`/`close`, `retry`/`remove`/`clearCompleted`, `unsubscribe` |
| [Controller.ts](../src/core/Controller.ts) | Stream HTTP, `.part`, `Range`/`If-Range`, `206`/`416`/`ETag`, retry exponencial, detecção HLS por `Content-Type`, checksum e throttling |
| [errors/](../src/core/errors/) | `DownloadError` e códigos padronizados (`DownloadErrorCode`) |
| [persistence/](../src/core/persistence/) | Interface `StateStore`, `JsonFileStore` atômico e `sanitizePersistedOptions` |
| [interfaces/](../src/core/interfaces/) | Contratos `DownloadFileInput`, `DownloadGroupInput`, `QueueSnapshot`, `QueueSummary`, `AggregateProgress`, eventos |
| [types/](../src/core/types/) | Enum `DownloadStatus` (incluindo `PARTIAL`) e `ConflictPolicy` |
| [utils/](../src/core/utils/) | `TaskQueue`, `FileHelper`, `SpeedFormatter`, `ConsoleLog`, `ChecksumHelper`, `BandwidthThrottle` |
| [src/hls/](../src/hls/) | `HlsParser`, `inspectHls`, `HlsDecryptor`, `FfmpegRemuxer`, `HlsController` |

## Notas da Equipe

_Espaço reservado para anotações manuais da equipe. A skill não altera esta seção._
