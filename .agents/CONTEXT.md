# Contexto do Projeto: @heliomarpm/dl-stream

> Atualizado em: 2026-12-19

## Propósito

Biblioteca Node.js em TypeScript para gerenciamento de downloads HTTP em fila com concorrência configurável via streams (`fetch` nativo + `node:fs`), emitindo eventos de progresso (percentual e velocidade formatada), erro e conclusão.

## Stack

| Componente | Tecnologia | Versão | Origem |
| :--- | :--- | :--- | :--- |
| Runtime alvo | Node.js | `>=20.0.0` (build `tsdown`: `^22.18.0 \|\| ^24.11.0 \|\| >=26.0.0`) | [package.json](../package.json) / [publish.yml](../.github/workflows/publish.yml) |
| Linguagem | TypeScript | `^6.0.0` (fixado por compatibilidade com `typedoc@^0.28.20`) | [package.json](../package.json) |
| Bundler | `tsdown` | `^0.23.11` (saída dual ESM + CJS + `.d.mts`/`.d.cts`) | [tsdown.config.ts](../tsdown.config.ts) |
| Fila / Concorrência | `TaskQueue` nativo em TypeScript (zero dependências de runtime) | Interno | [TaskQueue.ts](../src/core/utils/TaskQueue.ts) |
| Cliente HTTP (stream) | `fetch` nativo (`node:stream/web` + `pipeline`) | Built-in (Node.js `>=20.0.0`) | [Controller.ts](../src/core/Controller.ts) |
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
| Executar entrypoint | `npm run start` | [package.json](../package.json) (`scripts.start`) |
| Check (lint + format) | `npm run check` | [package.json](../package.json) (`scripts.check`) |
| Lint | `npm run lint` | [package.json](../package.json) (`scripts.lint`) |
| Formatar | `npm run format` | [package.json](../package.json) (`scripts.format`) |
| Gerar docs | `npm run docs` | [package.json](../package.json) (`scripts.docs`) |
| Dev docs | `npm run docs:dev` | [package.json](../package.json) (`scripts.docs:dev`) |
| Preview docs | `npm run docs:preview` | [package.json](../package.json) (`scripts.docs:preview`) |

## Topologia de pastas

```text
.
├── .agents/               # Contexto e regras para assistentes de IA
├── .github/workflows/     # CI/CD (publish, codeql, dependency-review)
├── dist/                  # Artefatos gerados pelo tsdown (ESM, CJS e .d.*)
├── docs/                  # Guias de comunidade e licença
├── src/
│   ├── index.ts           # Entrypoint público da biblioteca
│   └── core/
│       ├── Controller.ts       # Execução do stream HTTP e escrita em disco
│       ├── DownloadManager.ts  # Fachada pública e fila concorrente (async.queue)
│       ├── QueueManager.ts     # Esboço de meta-fila (não exportado)
│       ├── interfaces/         # DownloadItem, DownloadProgress, QueueItem
│       ├── types/              # DownloadStatus
│       └── utils/              # FileHelper, SpeedFormatter, ConsoleLog
├── test/                  # Testes unitários e script de exemplo
├── TASKS.md               # Backlog vivo do projeto
├── biome.json             # Linter, formatador e organização de imports
├── tsconfig.json          # Configuração TypeScript (typecheck/IDE)
├── tsdown.config.ts       # Configuração de build dual ESM + CJS
└── vitest.config.ts       # Configuração do Vitest
```

## Índice da documentação

| Documento | Conteúdo |
| :--- | :--- |
| [AGENTS.md](./AGENTS.md) | Regras e restrições obrigatórias para IAs |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Estilo arquitetural, diagrama, fluxo e riscos |
| [PRD.md](./PRD.md) | Produto retroativo, funcionalidades e lacunas |
| [GUIDELINE.md](./GUIDELINE.md) | Convenções de engenharia, estilo, git e dependências |
| [TESTING.md](./TESTING.md) | Estratégia, execução e lacunas de testes |
| [OPERATIONS.md](./OPERATIONS.md) | Runtime, CI/CD, segredos (nomes) e publicação |
| [TASKS.md](./TASKS.md) | Backlog e pendências rastreadas |

## Notas da Equipe

_Espaço reservado para anotações manuais da equipe. A skill não altera esta seção._
