# Tarefas do Projeto

> **Meta:** implementação das Specs 001 (fila unificada e controle granular), 002 (pausa/retomada persistente) e 003 (HLS/.m3u8) no `@heliomarpm/dl-stream`\
> **Organização:** Prioridade simples | **Status:** em desenvolvimento | **Progresso:** 36/37 (97%) | **WIP:** 0/2 | **Atualizado em:** 2026-12-20

## Em progresso

(nenhuma)

## Bloqueadas

- [ ] **T-006 · P3 · [BLOQUEADA] Atualizar `typescript` de `^6.0.0` para `^7.x` após suporte oficial do `typedoc`**
  - Origem: upgrade | Dep.: nenhuma
  - Ref: [package.json](../package.json#L62)
  - Bloqueio: `typedoc@^0.28.20` declara peer dependency até `typescript@6.0.x`. Ação: aguardar release oficial do `typedoc` com suporte a TypeScript 7.
  - DoD: `typedoc` declara peer dependency compatível com `typescript@^7.x`, `npm install` resolve sem `--legacy-peer-deps` e `npm run typecheck` + `npm run build` passam.

## Backlog

### Alta Prioridade

(nenhuma)

### Média Prioridade

(nenhuma)

### Baixa Prioridade

(nenhuma)

## Rascunhos

> Ideias embrionárias sem escopo fechado (fora da contagem de progresso e sem ID `T-NNN` até promoção).

(nenhum)

## Concluídas recentemente

- [x] **T-039 · P2 · Extrair coordenação de grupos, execução e ciclo de vida de `DownloadManager.ts`** (2026-12-20)
  - Origem: refactor | Dep.: nenhuma
  - Arquivos: [DownloadTypes.ts](../src/core/DownloadTypes.ts), [FileExecutor.ts](../src/core/FileExecutor.ts), [LifecycleCoordinator.ts](../src/core/LifecycleCoordinator.ts), [DownloadManager.ts](../src/core/DownloadManager.ts)
  - Evidência: `DownloadManager.ts` reduzido de `1.332` para `715` linhas (`-51%` vs `1.464` original); `npm run typecheck` (exit 0), `npm run build` (exit 0), `npm test` (6/6 suites, 70/70 passaram, nenhum teste alterado) e `npx biome check src` (33 arquivos, 0 erros, 0 warnings).

- [x] **T-038 · P2 · Atualizar `README.md`, validar `npm run docs` (Rspress/TypeDoc) e smoke tests ESM/CJS** (2026-12-19)
  - Origem: manual | Dep.: T-035, T-036, T-037
  - Arquivos: [README.md](../README.md)
  - Evidência: `npm run docs` (exit 0, 70 páginas geradas em `doc_build/`, web `1082.3 kB`, node `1276.6 kB`), smoke tests ESM/CJS verdes.

- [x] **T-037 · P2 · Adicionar progresso agregado (`AggregateProgress`) em `QueueSnapshot` e `GroupSnapshot`** (2026-12-19)
  - Origem: manual | Dep.: nenhuma
  - Arquivos: [DownloadItem.ts](../src/core/interfaces/DownloadItem.ts), [interfaces/index.ts](../src/core/interfaces/index.ts), [DownloadManager.ts](../src/core/DownloadManager.ts), [tests/dm.test.ts](../tests/dm.test.ts)
  - Evidência: `tests/dm.test.ts` (12/12 passaram), `npm run typecheck` (exit 0), `npm run build` (exit 0).
- [x] **T-036 · P2 · Implementar limite de velocidade (`TokenBucket` / `maxBytesPerSecond`) global e por arquivo** (2026-12-19)
  - Origem: manual | Dep.: nenhuma
  - Arquivos: [BandwidthThrottle.ts](../src/core/utils/BandwidthThrottle.ts), [utils/index.ts](../src/core/utils/index.ts), [Controller.ts](../src/core/Controller.ts), [DownloadManager.ts](../src/core/DownloadManager.ts), [tests/controller.test.ts](../tests/controller.test.ts)
  - Evidência: `tests/controller.test.ts` (10/10 passaram), `npx biome check src` (27 arquivos, 0 erros, 0 warnings).
- [x] **T-035 · P2 · Implementar verificação de integridade (`sha256` / `sha512` / `md5`) com `CHECKSUM_MISMATCH`** (2026-12-19)
  - Origem: manual | Dep.: nenhuma
  - Arquivos: [ChecksumHelper.ts](../src/core/utils/ChecksumHelper.ts), [DownloadError.ts](../src/core/errors/DownloadError.ts), [Controller.ts](../src/core/Controller.ts), [HlsController.ts](../src/hls/HlsController.ts), [DownloadManager.ts](../src/core/DownloadManager.ts), [tests/controller.test.ts](../tests/controller.test.ts)
  - Evidência: `npm test` (6/6 suites, 70/70 testes passaram), smoke tests ESM/CJS verdes.

- [x] **T-034 · P1 · Implementar `retry(targetId?)`, `remove(targetId)` e `clearCompleted()` em `DownloadManager`** (2026-12-19)
  - Origem: manual | Dep.: nenhuma
  - Arquivos: [DownloadManager.ts](../src/core/DownloadManager.ts), [tests/dm.test.ts](../tests/dm.test.ts)
  - Evidência: `tests/dm.test.ts` (11/11 passaram), `npm run typecheck` (exit 0), `npm run build` (exit 0).
- [x] **T-033 · P1 · Retornar função `unsubscribe` (`() => void`) em todos os métodos `on*` de `DownloadManager`** (2026-12-19)
  - Origem: manual | Dep.: nenhuma
  - Arquivos: [DownloadManager.ts](../src/core/DownloadManager.ts), [tests/dm.test.ts](../tests/dm.test.ts)
  - Evidência: `tests/dm.test.ts` (11/11 passaram).
- [x] **T-032 · P1 · Implementar retry com backoff exponencial por segmento em `HlsController`** (2026-12-19)
  - Origem: manual | Dep.: nenhuma
  - Arquivos: [HlsController.ts](../src/hls/HlsController.ts), [DownloadManager.ts](../src/core/DownloadManager.ts), [tests/hls.test.ts](../tests/hls.test.ts)
  - Evidência: `tests/hls.test.ts` (10/10 passaram), `npx biome check --write src/hls/HlsController.ts` (exit 0).
- [x] **T-031 · P1 · Detectar HLS em runtime pelo header `Content-Type` para URLs sem extensão `.m3u8`** (2026-12-19)
  - Origem: manual | Dep.: nenhuma
  - Arquivos: [Controller.ts](../src/core/Controller.ts), [HlsController.ts](../src/hls/HlsController.ts), [DownloadManager.ts](../src/core/DownloadManager.ts), [tests/hls.test.ts](../tests/hls.test.ts)
  - Evidência: `npm test` (6/6 suites, 67/67 testes passaram) e `npm run build` (exit 0).

- [x] **T-029 · P2 · Integrar detecção HLS em `DownloadManager`/`Controller`, exportar em `src/index.ts` e cobrir `CA-01`..`CA-08`** (2026-12-19)
  - Origem: spec 003 / T-05 | Dep.: T-028
  - Arquivos: [DownloadManager.ts](../src/core/DownloadManager.ts), [src/index.ts](../src/index.ts), [src/hls/index.ts](../src/hls/index.ts), [tests/hls.test.ts](../tests/hls.test.ts)
  - Evidência: `npm run typecheck` (exit 0), `npm run build` (exit 0), `npm test` (6/6 suites, 63/63 testes passaram) e `npx biome check --write src tests/hls.test.ts` (exit 0, 0 erros).
- [x] **T-028 · P2 · Implementar `HlsController` com fila de segmentos retomável, concatenação e limpeza de temp** (2026-12-19)
  - Origem: spec 003 / T-04 | Dep.: T-024, T-026, T-027
  - Arquivos: [HlsController.ts](../src/hls/HlsController.ts)
  - Evidência: `CA-04`, `CA-05`, `CA-07` e `CA-08` verdes em `tests/hls.test.ts`.
- [x] **T-027 · P2 · Implementar `FfmpegRemuxer` (`spawn` sem shell, `-c copy`, detecção de binário)** (2026-12-19)
  - Origem: spec 003 / T-03 | Dep.: T-025
  - Arquivos: [FfmpegRemuxer.ts](../src/hls/FfmpegRemuxer.ts)
  - Evidência: `CA-07` e `CA-08` verdes em `tests/hls.test.ts`.
- [x] **T-026 · P2 · Implementar `HlsDecryptor` (`aes-128-cbc` + cache de chaves em memória)** (2026-12-19)
  - Origem: spec 003 / T-02 | Dep.: T-025
  - Arquivos: [HlsDecryptor.ts](../src/hls/HlsDecryptor.ts)
  - Evidência: `CA-06` verde em `tests/hls.test.ts` (sem persistência da chave).
- [x] **T-025 · P2 · Implementar `HlsParser` (Master/Media Playlist VOD) e `inspectHls`** (2026-12-19)
  - Origem: spec 003 / T-01 | Dep.: T-019
  - Arquivos: [HlsParser.ts](../src/hls/HlsParser.ts), [src/hls/types.ts](../src/hls/types.ts), [DownloadError.ts](../src/core/errors/DownloadError.ts)
  - Evidência: `CA-01`, `CA-02` e `CA-03` verdes em `tests/hls.test.ts`.

- [x] **T-024 · P2 · Exportar `StateStore`/`JsonFileStore` em `src/index.ts` e cobrir `CA-01`..`CA-09` da Spec 002 com testes** (2026-12-19)
  - Origem: spec 002 / T-05 | Dep.: T-023
  - Arquivos: [src/index.ts](../src/index.ts), [tests/persistence.test.ts](../tests/persistence.test.ts)
  - Evidência: `npm run typecheck` (exit 0), `npm run build` (exit 0), `npm test` (5/5 suites, 55/55 testes passaram) e `npx biome check --write src tests/persistence.test.ts` (exit 0, 0 erros).
- [x] **T-023 · P2 · Integrar `persistence`, debounce, `flush`, `restore()`, `close()` e limpeza de `.part` em `DownloadManager`** (2026-12-19)
  - Origem: spec 002 / T-04 | Dep.: T-020, T-021, T-022
  - Arquivos: [DownloadManager.ts](../src/core/DownloadManager.ts), [DownloadItem.ts](../src/core/interfaces/DownloadItem.ts)
  - Evidência: `CA-03`, `CA-06` e `CA-07` verdes em `tests/persistence.test.ts`.
- [x] **T-022 · P2 · Atualizar `Controller` para `.part`, `Range`/`If-Range`, validação `206`/`ETag` e `onResumeUnsupported`** (2026-12-19)
  - Origem: spec 002 / T-03 | Dep.: T-019
  - Arquivos: [Controller.ts](../src/core/Controller.ts)
  - Evidência: `CA-02`, `CA-04` e `CA-05` verdes em `tests/persistence.test.ts`.
- [x] **T-021 · P2 · Implementar sanitização de headers sensíveis na serialização de estado** (2026-12-19)
  - Origem: spec 002 / T-02 | Dep.: T-020
  - Arquivos: [StateStore.ts](../src/core/persistence/StateStore.ts)
  - Evidência: `CA-09` verde em `tests/persistence.test.ts`.
- [x] **T-020 · P2 · Criar `StateStore` e `JsonFileStore` com serialização e escrita atômica** (2026-12-19)
  - Origem: spec 002 / T-01 | Dep.: T-019
  - Arquivos: [StateStore.ts](../src/core/persistence/StateStore.ts), [JsonFileStore.ts](../src/core/persistence/JsonFileStore.ts), [persistence/index.ts](../src/core/persistence/index.ts), [DownloadError.ts](../src/core/errors/DownloadError.ts)
  - Evidência: `CA-01` e `CA-08` verdes em `tests/persistence.test.ts`.

- [x] **T-030 · P2 · Adicionar `summary` (`QueueSummary`) em `QueueSnapshot`** (2026-12-19)
  - Origem: manual | Dep.: nenhuma
  - Arquivos: [DownloadItem.ts](../src/core/interfaces/DownloadItem.ts), [interfaces/index.ts](../src/core/interfaces/index.ts), [DownloadManager.ts](../src/core/DownloadManager.ts), [tests/dm.test.ts](../tests/dm.test.ts), [001-fila-grupos-controle-granular.md](./specs/001-fila-grupos-controle-granular.md)
  - Evidência: `npm run typecheck` (exit 0), `npm run build` (exit 0), `npm test` (4/4 suites, 46/46 testes passaram) e `npx biome check src test` (exit 0, 0 erros).

- [x] **T-019 · P1 · Remover `QueueManager` legado, atualizar `src/index.ts`, testes unitários e `README.md`** (2026-12-19)
  - Origem: spec 001 / T-06 | Dep.: T-018
  - Arquivos: [src/index.ts](../src/index.ts), [src/core/index.ts](../src/core/index.ts), [README.md](../README.md), [tests/dm.test.ts](../tests/dm.test.ts), [tests/controller.test.ts](../tests/controller.test.ts), [tests/queue.test.ts](../tests/queue.test.ts), [tests/utils.test.ts](../tests/utils.test.ts), [tests/example.ts](../tests/example.ts)
  - Evidência: `QueueManager.ts`, `QueueItem.ts` e `queue-manager.test.ts` removidos; `npm run typecheck` (exit 0), `npm run build` (exit 0), `npm test` (4/4 suites, 44/44 testes passaram), `npx biome check src test` (exit 0, 0 erros).
- [x] **T-018 · P1 · Refatorar `DownloadManager` para fachada unificada de 2 níveis com controle granular** (2026-12-19)
  - Origem: spec 001 / T-05 | Dep.: T-015, T-017
  - Arquivos: [DownloadManager.ts](../src/core/DownloadManager.ts), [tests/dm.test.ts](../tests/dm.test.ts)
  - Evidência: `CA-01`..`CA-07` e `CA-11` verdes (7/7 em `tests/dm.test.ts`).
- [x] **T-017 · P1 · Implementar `DownloadError`, contratos unificados e retry exponencial em `Controller`** (2026-12-19)
  - Origem: spec 001 / T-04 | Dep.: T-016
  - Arquivos: [DownloadError.ts](../src/core/errors/DownloadError.ts), [DownloadItem.ts](../src/core/interfaces/DownloadItem.ts), [DownloadProgress.ts](../src/core/interfaces/DownloadProgress.ts), [DownloadStatus.ts](../src/core/types/DownloadStatus.ts), [Controller.ts](../src/core/Controller.ts), [tests/controller.test.ts](../tests/controller.test.ts)
  - Evidência: `CA-08`..`CA-10` verdes (8/8 em `tests/controller.test.ts`).
- [x] **T-016 · P1 · Atualizar `FileHelper` com parser/sanitizador de `Content-Disposition` e `conflictPolicy`** (2026-12-19)
  - Origem: spec 001 / T-03 | Dep.: nenhuma
  - Arquivos: [FileHelper.ts](../src/core/utils/FileHelper.ts), [tests/utils.test.ts](../tests/utils.test.ts)
  - Evidência: `CA-09` e `CA-10` verdes (22/22 em `tests/utils.test.ts`).
- [x] **T-015 · P1 · Estender `TaskQueue` com `unshift`, `removeWhere` e `setConcurrency` dinâmico** (2026-12-19)
  - Origem: spec 001 / T-02 | Dep.: nenhuma
  - Arquivos: [TaskQueue.ts](../src/core/utils/TaskQueue.ts), [tests/queue.test.ts](../tests/queue.test.ts)
  - Evidência: `CA-03`..`CA-06` verdes (7/7 em `tests/queue.test.ts`).
- [x] **T-014 · P1 · Atualizar `engines.node` para `>=22.18.0` em `package.json`** (2026-12-19)
  - Origem: spec 001 / T-01 | Dep.: nenhuma
  - Arquivos: [package.json](../package.json)
  - Evidência: `CA-11` verde em `tests/dm.test.ts` (zero dependências de runtime).

- [x] **T-010 · P3 · Finalizar `QueueManager`, exportar na API pública e cobrir com testes unitários** (2026-12-19)
  - Origem: discovery | Dep.: nenhuma
  - Arquivos: [QueueManager.ts](../src/core/QueueManager.ts), [core/index.ts](../src/core/index.ts), [src/index.ts](../src/index.ts), [queue-manager.test.ts](../tests/queue-manager.test.ts), [README.md](../README.md), [AGENTS.md](./AGENTS.md)
  - Evidência: `npm test` (5/5 suites, 48/48 passaram), `npm run typecheck` (exit 0), `npm run build` (exit 0), `npx biome check src tests/queue-manager.test.ts` (0 erros), `npm run docs` (exit 0; `QueueManager.html` gerado) e smoke tests ESM/CJS verdes.
- [x] **T-009 · P3 · Sincronizar `README.md` com a API e scripts reais e corrigir `docs:dev` (`predocs` ausente)** (2026-12-19)
  - Origem: discovery | Dep.: nenhuma
  - Arquivos: [README.md](../README.md), [package.json](../package.json)
  - Evidência: `README.md` sincronizado com API atual (`fetch` nativo, `TaskQueue`, `DownloadRequestOptions`, `cancel()` com `AbortController`, zero deps de runtime, scripts reais e `ci-quality.yml`); `docs:dev` migrado para Rspress; `npm run docs` verde.
- [x] **T-005 · P3 · Limpar diagnósticos pré-existentes do Biome em `src/`** (2026-12-19)
  - Origem: upgrade | Dep.: nenhuma
  - Arquivos: [QueueManager.ts](../src/core/QueueManager.ts)
  - Evidência: `npx biome check src` (16 arquivos, 0 erros e 0 infos), `npm run typecheck` (exit 0), `npm run build` (exit 0, `QueueManager` mantida fora de `dist/index.d.mts`) e `npm test` (4/4 suites, 43/43 passaram).
- [x] **T-008 · P2 · Cancelamento de streams ativos (`AbortController`) em `DownloadManager.cancel()` e não mutação de opções** (2026-12-19)
  - Origem: discovery | Dep.: T-007
  - Arquivos: [DownloadManager.ts](../src/core/DownloadManager.ts), [dm.test.ts](../tests/dm.test.ts)
  - Evidência: `npm test` (4/4 suites, 43/43 testes passaram), `npm run typecheck` (exit 0), `npm run build` (exit 0) e `npx biome check` nos 2 arquivos (0 erros). (A remoção de `this.axiosOptions` já havia sido entregue em `T-012`.)
- [x] **T-002 · P1 · Revisar e remediar vulnerabilidades reportadas pelo `npm audit` (6 moderadas, 1 crítica)** (2026-12-19)
  - Origem: upgrade | Dep.: nenhuma
  - Arquivos: [OPERATIONS.md](./OPERATIONS.md)
  - Evidência: `npm audit --omit=dev` reportou **0 vulnerabilidades** em produção; as 7 vulnerabilidades de `devDependencies` (toolchain de docs: `vitepress@1.6.4` -> `vite`/`esbuild` e `typedoc@0.28.20` -> `minimatch`) tiveram mitigação formal documentada em [OPERATIONS.md](./OPERATIONS.md) (sem `npm audit fix --force`); `npm run build` e `npm test` verdes.
- [x] **T-013 · P3 · Substituir a dependência `async` (`async.queue`) por fila nativa em TypeScript (`TaskQueue`)** (2026-12-19)
  - Origem: manual | Dep.: nenhuma
  - Arquivos: [TaskQueue.ts](../src/core/utils/TaskQueue.ts), [DownloadManager.ts](../src/core/DownloadManager.ts), [QueueManager.ts](../src/core/QueueManager.ts), [QueueItem.ts](../src/core/interfaces/QueueItem.ts), [queue.test.ts](../tests/queue.test.ts), [package.json](../package.json), [package-lock.json](../package-lock.json)
  - Evidência: `async` e `@types/async` removidos (zero dependências de runtime), `npm test` (4/4 suites, 42/42 testes passaram), `npm run typecheck` (exit 0), `npm run build` (exit 0), `npx biome check` (0 erros) e smoke tests ESM/CJS verdes.
- [x] **T-004 · P2 · Migrar chamadas `jest.*` para `vi.*` na suíte Vitest** (2026-12-19)
  - Origem: upgrade | Dep.: nenhuma
  - Arquivos: [controller.test.ts](../tests/controller.test.ts), [dm.test.ts](../tests/dm.test.ts), [utils.test.ts](../tests/utils.test.ts)
  - Evidência: `npm test` (3/3 suites, 38/38 testes passaram), `npm run typecheck` (exit 0), `npm run build` (exit 0) e `npx biome check` nos 3 arquivos (0 erros).
- [x] **T-012 · P2 · Substituir `axios` por `fetch` nativo do Node.js (com `Readable.fromWeb` e `AbortSignal`)** (2026-12-19)
  - Origem: manual | Dep.: T-007
  - Arquivos: [Controller.ts](../src/core/Controller.ts), [DownloadItem.ts](../src/core/interfaces/DownloadItem.ts), [index.ts](../src/core/interfaces/index.ts), [controller.test.ts](../tests/controller.test.ts), [package.json](../package.json), [package-lock.json](../package-lock.json)
  - Evidência: `axios` removido (`removed 26 packages`), `npm run typecheck` (exit 0), `npm run build` (exit 0), `npx vitest run tests/controller.test.ts` (4/4 passaram), `npx biome check` (0 erros) e smoke tests ESM/CJS verdes.
- [x] **T-007 · P1 · Aguardar `finish`/`error` do `WriteStream` em `Controller.downloadFile` e proteger divisão por zero em `elapsedTime === 0`** (2026-12-19)
  - Origem: discovery | Dep.: nenhuma
  - Arquivos: [Controller.ts](../src/core/Controller.ts), [controller.test.ts](../tests/controller.test.ts)
  - Evidência: resolvido em conjunto com `T-012` usando `stream/promises` `pipeline` e piso de `0.001s` em `elapsedSeconds`; coberto por `tests/controller.test.ts` (4/4 passaram).
- [x] **T-001 · P2 · Modernizar build do pacote para `tsdown` (dual ESM + CJS, `dts`, `exports` e CI Node 24)** (2026-12-19)
  - Origem: upgrade | Dep.: nenhuma
  - Arquivos: [tsdown.config.ts](../tsdown.config.ts), [package.json](../package.json), [index.ts](../src/core/interfaces/index.ts), [vitest.config.ts](../vitest.config.ts), [publish.yml](../.github/workflows/publish.yml), [.npmignore](../.npmignore)
  - Evidência: `npm run build` (exit 0), smoke tests ESM (`dist/index.mjs`) e CJS (`dist/index.cjs`) verdes, `npm pack --dry-run` validado (10 arquivos).

## Canceladas

- [ ] **T-011 · P3 · [CANCELADA] Atualizar GitHub Actions antigas em `codeql.yml` e `dependency-review.yml`**
  - Justificativa: cancelada a pedido do usuário.
- [ ] **T-003 · P2 · [CANCELADA] Corrigir tipagem `TS2345` do header `content-length` com `axios@1.22` em `Controller.ts`**
  - Justificativa: substituída por `T-012` — `axios` foi removido e substituído por `fetch` nativo (`response.headers.get("content-length")`).
