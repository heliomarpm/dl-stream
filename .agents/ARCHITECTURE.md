# Arquitetura do Sistema: @heliomarpm/dl-stream

> Atualizado em: 2026-12-19

## Estilo Arquitetural
- Estilo: biblioteca modular enxuta orientada a eventos (`EventEmitter`) e streams (`axios` + `node:fs`).
- Justificativa observada: `src/index.ts` re-exporta a fachada pública (`DownloadManager`), contratos (`interfaces/`), estados (`types/`) e utilitários (`utils/`). A coordenação de fila fica isolada em `DownloadManager` e a execução de I/O HTTP/disco em `Controller`.

## Diagrama de Componentes
```mermaid
graph TD
    Consumer["Aplicação Consumidora"] --> Entry["src/index.ts"]
    Entry --> DM["DownloadManager (async.queue + EventEmitter)"]
    DM --> Ctrl["Controller (axios stream + WriteStream)"]
    Ctrl --> Utils["Utils (FileHelper, SpeedFormatter, ConsoleLog)"]
    Ctrl --> HTTP["Servidor HTTP Externo"]
    Ctrl --> FS["Sistema de Arquivos Local (node:fs)"]
```

## Fluxo Principal de Execução
1. A aplicação instancia `new DownloadManager(concurrency, displayLog)` e enfileira itens via `enqueueItem(item)`.
2. `DownloadManager` inicializa a fila `async.queue` em estado pausado (`pause()`).
3. Ao chamar `start()`, a fila é retomada e o worker `handleDownload` instancia um `Controller` por item, conectando o listener de `progress`.
4. `Controller.downloadFile` resolve `fileName` (via `FileHelper.getFileName` se ausente) e `directory` (padrão `./downloads`), garante a existência da pasta (`FileHelper.ensureDir`) e cria o `WriteStream`.
5. `axios.get(url, { responseType: "stream", ... })` abre o stream HTTP e conecta `response.data.pipe(writerStream)`. A cada evento `data`, calcula velocidade (`SpeedFormatter.formatUnit`) e percentual, emitindo `progress`.
6. Em caso de falha, `writerStream.destroy()` é chamado e o erro sobe para `handleQueueError`, mudando o status para `FAILED` e emitindo `error`.
7. Quando a fila drena, `handleQueueDrain` altera o status para `COMPLETED` e emite `complete`.

## Módulos e Responsabilidades

| Módulo | Responsabilidade | Dependências Diretas |
| :--- | :--- | :--- |
| [src/index.ts](../src/index.ts) | Entrypoint público (default `DownloadManager` + exports de tipos e utils) | `core/`, `core/interfaces/`, `core/types/`, `core/utils/` |
| [DownloadManager.ts](../src/core/DownloadManager.ts) | Fachada pública, fila `async.queue`, controle de concorrência/status e emissão de eventos | `node:events`, `async`, `Controller`, `interfaces`, `types`, `ConsoleLog` |
| [Controller.ts](../src/core/Controller.ts) | Execução do download HTTP em stream, gravação em disco e cálculo de progresso | `node:events`, `node:fs`, `axios`, `interfaces`, `utils` |
| [QueueManager.ts](../src/core/QueueManager.ts) | Esboço de meta-fila para múltiplos `DownloadManager` (incompleto, não exportado) | `node:events`, `async`, `DownloadManager`, `interfaces`, `types` |
| [interfaces/](../src/core/interfaces/index.ts) | Contratos `DownloadItem`, `DownloadProgress` e `QueueItem` | `axios` (apenas tipo `AxiosRequestConfig`), `async` (tipo em `QueueItem`) |
| [types/](../src/core/types/index.ts) | Enum `DownloadStatus` (`queued`, `downloading`, `paused`, `completed`, `failed`, `canceled`) | nenhuma |
| [utils/](../src/core/utils/index.ts) | `FileHelper`, `SpeedFormatter` e `ConsoleLog` | `node:fs` (em `FileHelper`) |

## Pontos de Extensão
- `DownloadItem.options` aceita `AxiosRequestConfig` customizado por download (headers, timeout, auth, proxy, `signal`).
- Eventos públicos `onProgress`, `onError` e `onComplete` permitem integrar barras de progresso, retry externo ou telemetria na aplicação consumidora.
- `QueueManager` sugere ponto de extensão futuro para orquestração de múltiplas filas independentes.

## Riscos Arquiteturais Observados
- **Conclusão prematura em `Controller.downloadFile`:** a promise resolve logo após conectar os listeners do stream ([Controller.ts](../src/core/Controller.ts#L63-L103)), sem aguardar os eventos `finish`/`error` do `WriteStream`. Isso faz `async.queue` liberar o slot e disparar `complete` antes de o arquivo terminar de ser gravado em disco.
- **Divisão por zero no cálculo de velocidade:** `elapsedTime = Date.now() - startTime` ([Controller.ts](../src/core/Controller.ts#L86-L88)) pode ser `0` no primeiro chunk, gerando `Infinity` ou `NaN`.
- **Tipagem de `content-length` com `axios@1.22`:** `response.headers["content-length"]` causa `TS2345` em [Controller.ts](../src/core/Controller.ts#L82) (já rastreado em `T-003` no [TASKS.md](../TASKS.md)).
- **Mutação de `this.axiosOptions`:** `_item.options` é mesclado diretamente em `this.axiosOptions` ([Controller.ts](../src/core/Controller.ts#L75)); seguro hoje apenas porque `DownloadManager` instancia um novo `Controller` por item.
- **Cancelamento incompleto:** `DownloadManager.cancel()` apenas chama `queue.kill()`, sem abortar streams HTTP em andamento via `AbortController`/`AbortSignal`.
- **Código não utilizado / incompleto:** [QueueManager.ts](../src/core/QueueManager.ts) e [QueueItem.ts](../src/core/interfaces/QueueItem.ts) não estão exportados nem testados.

## Notas da Equipe

_Espaço reservado para anotações manuais da equipe. A skill não altera esta seção._
