# Tarefas do Projeto

> **Meta:** modernização de tooling, empacotamento (`tsdown`) e estabilização de testes/segurança do `@heliomarpm/dl-stream`\
> **Organização:** Prioridade simples | **Status:** em desenvolvimento | **Progresso:** 8/12 (66%) | **WIP:** 0/2 | **Atualizado em:** 2026-12-19

## Em progresso

(nenhuma)

## Bloqueadas

(nenhuma)

## Backlog

### Alta Prioridade

(nenhuma)

### Média Prioridade

(nenhuma)

### Baixa Prioridade

- [ ] **T-006 · P3 · Atualizar `typescript` de `^6.0.0` para `^7.x` após suporte oficial do `typedoc`**
  - Origem: upgrade | Dep.: nenhuma
  - Ref: [package.json](../package.json#L62)
  - DoD: `typedoc` declara peer dependency compatível com `typescript@^7.x`, `npm install` resolve sem `--legacy-peer-deps` e `npm run typecheck` + `npm run build` passam.
- [ ] **T-009 · P3 · Sincronizar `README.md` com a API e scripts reais e corrigir `docs:dev` (`predocs` ausente)**
  - Origem: discovery | Dep.: nenhuma
  - Ref: [README.md](../README.md), [package.json](../package.json#L48)
  - DoD: removidas divergências (`resume()`, `Helpers`, "Zero runtime dependencies", scripts `commit`/`release:test`) e `npm run docs:dev` corrigido ou documentado.
- [ ] **T-010 · P3 · Definir destino de `QueueManager.ts` e `QueueItem.ts` (finalizar/exportar ou remover)**
  - Origem: discovery | Dep.: nenhuma
  - Ref: [QueueManager.ts](../src/core/QueueManager.ts), [QueueItem.ts](../src/core/interfaces/QueueItem.ts)
  - DoD: decisão aplicada no código (finalizado e exportado com testes sem erros do Biome, ou removido sem quebrar build/testes).
- [ ] **T-011 · P3 · Atualizar GitHub Actions antigas em `codeql.yml` e `dependency-review.yml`**
  - Origem: discovery | Dep.: nenhuma
  - Ref: [codeql.yml](../.github/workflows/codeql.yml), [dependency-review.yml](../.github/workflows/dependency-review.yml)
  - DoD: `actions/checkout`, `github/codeql-action/*` e `actions/dependency-review-action` atualizadas para versões suportadas.

## Rascunhos

> Ideias embrionárias sem escopo fechado (fora da contagem de progresso e sem ID `T-NNN` até promoção).

(nenhum)

## Concluídas recentemente

- [x] **T-005 · P3 · Limpar diagnósticos pré-existentes do Biome em `src/`** (2026-12-19)
  - Origem: upgrade | Dep.: nenhuma
  - Arquivos: [QueueManager.ts](../src/core/QueueManager.ts)
  - Evidência: `npx biome check src` (16 arquivos, 0 erros e 0 infos), `npm run typecheck` (exit 0), `npm run build` (exit 0, `QueueManager` mantida fora de `dist/index.d.mts`) e `npm test` (4/4 suites, 43/43 passaram).
- [x] **T-008 · P2 · Cancelamento de streams ativos (`AbortController`) em `DownloadManager.cancel()` e não mutação de opções** (2026-12-19)
  - Origem: discovery | Dep.: T-007
  - Arquivos: [DownloadManager.ts](../src/core/DownloadManager.ts), [dm.test.ts](../test/dm.test.ts)
  - Evidência: `npm test` (4/4 suites, 43/43 testes passaram), `npm run typecheck` (exit 0), `npm run build` (exit 0) e `npx biome check` nos 2 arquivos (0 erros). (A remoção de `this.axiosOptions` já havia sido entregue em `T-012`.)
- [x] **T-002 · P1 · Revisar e remediar vulnerabilidades reportadas pelo `npm audit` (6 moderadas, 1 crítica)** (2026-12-19)
  - Origem: upgrade | Dep.: nenhuma
  - Arquivos: [OPERATIONS.md](./OPERATIONS.md)
  - Evidência: `npm audit --omit=dev` reportou **0 vulnerabilidades** em produção; as 7 vulnerabilidades de `devDependencies` (toolchain de docs: `vitepress@1.6.4` -> `vite`/`esbuild` e `typedoc@0.28.20` -> `minimatch`) tiveram mitigação formal documentada em [OPERATIONS.md](./OPERATIONS.md) (sem `npm audit fix --force`); `npm run build` e `npm test` verdes.
- [x] **T-013 · P3 · Substituir a dependência `async` (`async.queue`) por fila nativa em TypeScript (`TaskQueue`)** (2026-12-19)
  - Origem: manual | Dep.: nenhuma
  - Arquivos: [TaskQueue.ts](../src/core/utils/TaskQueue.ts), [DownloadManager.ts](../src/core/DownloadManager.ts), [QueueManager.ts](../src/core/QueueManager.ts), [QueueItem.ts](../src/core/interfaces/QueueItem.ts), [queue.test.ts](../test/queue.test.ts), [package.json](../package.json), [package-lock.json](../package-lock.json)
  - Evidência: `async` e `@types/async` removidos (zero dependências de runtime), `npm test` (4/4 suites, 42/42 testes passaram), `npm run typecheck` (exit 0), `npm run build` (exit 0), `npx biome check` (0 erros) e smoke tests ESM/CJS verdes.
- [x] **T-004 · P2 · Migrar chamadas `jest.*` para `vi.*` na suíte Vitest** (2026-12-19)
  - Origem: upgrade | Dep.: nenhuma
  - Arquivos: [controller.test.ts](../test/controller.test.ts), [dm.test.ts](../test/dm.test.ts), [utils.test.ts](../test/utils.test.ts)
  - Evidência: `npm test` (3/3 suites, 38/38 testes passaram), `npm run typecheck` (exit 0), `npm run build` (exit 0) e `npx biome check` nos 3 arquivos (0 erros).
- [x] **T-012 · P2 · Substituir `axios` por `fetch` nativo do Node.js (com `Readable.fromWeb` e `AbortSignal`)** (2026-12-19)
  - Origem: manual | Dep.: T-007
  - Arquivos: [Controller.ts](../src/core/Controller.ts), [DownloadItem.ts](../src/core/interfaces/DownloadItem.ts), [index.ts](../src/core/interfaces/index.ts), [controller.test.ts](../test/controller.test.ts), [package.json](../package.json), [package-lock.json](../package-lock.json)
  - Evidência: `axios` removido (`removed 26 packages`), `npm run typecheck` (exit 0), `npm run build` (exit 0), `npx vitest run test/controller.test.ts` (4/4 passaram), `npx biome check` (0 erros) e smoke tests ESM/CJS verdes.
- [x] **T-007 · P1 · Aguardar `finish`/`error` do `WriteStream` em `Controller.downloadFile` e proteger divisão por zero em `elapsedTime === 0`** (2026-12-19)
  - Origem: discovery | Dep.: nenhuma
  - Arquivos: [Controller.ts](../src/core/Controller.ts), [controller.test.ts](../test/controller.test.ts)
  - Evidência: resolvido em conjunto com `T-012` usando `stream/promises` `pipeline` e piso de `0.001s` em `elapsedSeconds`; coberto por `test/controller.test.ts` (4/4 passaram).
- [x] **T-001 · P2 · Modernizar build do pacote para `tsdown` (dual ESM + CJS, `dts`, `exports` e CI Node 24)** (2026-12-19)
  - Origem: upgrade | Dep.: nenhuma
  - Arquivos: [tsdown.config.ts](../tsdown.config.ts), [package.json](../package.json), [index.ts](../src/core/interfaces/index.ts), [vitest.config.ts](../vitest.config.ts), [publish.yml](../.github/workflows/publish.yml), [.npmignore](../.npmignore)
  - Evidência: `npm run build` (exit 0), smoke tests ESM (`dist/index.mjs`) e CJS (`dist/index.cjs`) verdes, `npm pack --dry-run` validado (10 arquivos).

## Canceladas

- [ ] **T-003 · P2 · [CANCELADA] Corrigir tipagem `TS2345` do header `content-length` com `axios@1.22` em `Controller.ts`**
  - Justificativa: substituída por `T-012` — `axios` foi removido e substituído por `fetch` nativo (`response.headers.get("content-length")`).
