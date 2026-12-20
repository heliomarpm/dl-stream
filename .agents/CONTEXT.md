# Contexto do Projeto: @heliomarpm/dl-stream

> Atualizado em: 2026-12-19

## Propósito

Biblioteca Node.js em TypeScript com **zero dependências de runtime** para gerenciamento de downloads HTTP e HLS (`.m3u8` VOD) em fila unificada de 2 níveis (arquivos avulsos e grupos), com controle granular de ciclo de vida, concorrência dinâmica, retomada persistente após reinício (`.part` + HTTP `Range` + `StateStore`), verificação de checksum e limite de velocidade (`TokenBucket`).

## Stack

| Componente | Tecnologia | Versão | Origem |
| :--- | :--- | :--- | :--- |
| Runtime alvo | Node.js | `>=22.18.0` | [package.json](../package.json) |
| Linguagem | TypeScript | `^6.0.3` (fixado por compatibilidade com `typedoc@^0.28.20`) | [package.json](../package.json) |
| Bundler | `tsdown` | `^0.23.11` (saída dual ESM + CJS + `.d.mts`/`.d.cts`) | [tsdown.config.ts](../tsdown.config.ts) |
| Fila / Concorrência | `TaskQueue` nativo em TypeScript (zero deps) | Interno | [TaskQueue.ts](../src/core/utils/TaskQueue.ts) |
| Cliente HTTP (stream) | `fetch` nativo (`node:stream/web` + `pipeline`) | Built-in | [Controller.ts](../src/core/Controller.ts) |
| Criptografia / Hash | `node:crypto` (`aes-128-cbc`, `sha256`/`sha512`/`md5`) | Built-in | [HlsDecryptor.ts](../src/hls/HlsDecryptor.ts), [ChecksumHelper.ts](../src/core/utils/ChecksumHelper.ts) |
| Remux HLS (opcional) | `ffmpeg` via `node:child_process` (`spawn`, `shell: false`) | Opcional | [FfmpegRemuxer.ts](../src/hls/FfmpegRemuxer.ts) |
| Testes | Vitest | `^5.1.2` | [vitest.config.ts](../vitest.config.ts) |
| Linter / Formatador | Biome | `^2.6.11` | [biome.json](../biome.json) |
| Documentação | Rspress + `@rspress/plugin-typedoc` | `^2.2.0` / `^2.2.0` (`typedoc ^0.28.20`) | [rspress.config.ts](../rspress.config.ts) |

## Comandos

| Ação | Comando | Origem |
| :--- | :--- | :--- |
| Instalar | `npm install` | [package.json](../package.json) |
| Build (produção) | `npm run build` | [package.json](../package.json) (`scripts.build`) |
| Build (watch/dev) | `npm run build:dev` | [package.json](../package.json) (`scripts.build:dev`) |
| Typecheck | `npm run typecheck` | [package.json](../package.json) (`scripts.typecheck`) |
| Testes | `npm test` | [package.json](../package.json) (`scripts.test`) |
| Testes com cobertura | `npm run test:c` | [package.json](../package.json) (`scripts.test:c`) |
| Exemplo manual | `npm run test:ex` | [package.json](../package.json) (`scripts.test:ex`) |
| Check (lint + format) | `npm run check` | [package.json](../package.json) (`scripts.check`) |
| Gerar docs | `npm run docs` | [package.json](../package.json) (`scripts.docs`) |

## Topologia de pastas

```text
.
├── .agents/               # Contexto, regras, backlog (TASKS.md) e specs (specs/)
├── .github/workflows/     # CI/CD (ci-quality, cd-*, deploy-docs, codeql, dependency-review)
├── dist/                  # Artefatos gerados pelo tsdown (ESM, CJS e .d.*)
├── docs/                  # Documentação Rspress e API gerada pelo TypeDoc
├── src/
│   ├── index.ts           # Entrypoint público da biblioteca
│   ├── core/
│   │   ├── Controller.ts       # Stream HTTP, .part, Range/If-Range, retry, checksum, throttle
│   │   ├── DownloadManager.ts  # Fachada unificada de 2 níveis (arquivos + grupos)
│   │   ├── errors/             # DownloadError e DownloadErrorCode
│   │   ├── interfaces/         # DownloadItem, DownloadProgress, QueueSnapshot, etc.
│   │   ├── persistence/        # StateStore, JsonFileStore e sanitização de headers
│   │   ├── types/              # DownloadStatus (inclui PARTIAL) e ConflictPolicy
│   │   └── utils/              # TaskQueue, FileHelper, SpeedFormatter, ConsoleLog, ChecksumHelper, BandwidthThrottle
│   └── hls/                    # HlsParser, inspectHls, HlsDecryptor, FfmpegRemuxer, HlsController
└── tests/                       # Testes unitários (controller, dm, queue, utils, persistence, hls)
```

## Índice da documentação

| Documento | Conteúdo |
| :--- | :--- |
| [AGENTS.md](./AGENTS.md) | Regras e restrições obrigatórias para IAs |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Arquitetura atual, diagrama, fluxo e módulos |
| [PRD.md](./PRD.md) | Funcionalidades implementadas e fora de escopo |
| [GUIDELINE.md](./GUIDELINE.md) | Convenções de engenharia, estilo, git e dependências |
| [TESTING.md](./TESTING.md) | Estratégia e execução de testes |
| [OPERATIONS.md](./OPERATIONS.md) | Runtime, CI/CD e publicação |
| [TASKS.md](./TASKS.md) | Backlog e histórico de entregas |
| [specs/](./specs/) | Especificações `001` (v0.3.0), `002` e `003` implementadas |

## Notas da Equipe

_Espaço reservado para anotações manuais da equipe. A skill não altera esta seção._
