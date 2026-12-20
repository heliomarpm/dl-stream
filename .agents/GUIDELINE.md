# Diretrizes e Convenções de Engenharia

> Atualizado em: 2026-12-19

## Nomenclatura e Organização

- Arquivos de classes, interfaces, enums e utilitários usam `PascalCase` (`DownloadManager.ts`, `FileHelper.ts`, `DownloadStatus.ts`). (Origem: `src/core/`)
- Re-exportações agrupadas em arquivos `index.ts` (barrel exports). (Origem: `src/index.ts`, `src/core/interfaces/index.ts`, `src/core/utils/index.ts`)
- Arquivos de teste usam sufixo `.test.ts` em minúsculas dentro de `tests/`. (Origem: [vitest.config.ts](../vitest.config.ts))

## Estrutura de Código

- Entrypoint único em [src/index.ts](../src/index.ts); núcleo em `src/core/`.
- TypeScript com `strict: true`, `isolatedModules: true`, `module: "ESNext"` e `moduleResolution: "Bundler"`. (Origem: [tsconfig.json](../tsconfig.json))
- Imports nativos do Node.js usam prefixo `node:` (`node:events`, `node:fs`, `node:url`), garantindo clareza e compatibilidade ESM/bundler. (Origem: `src/core/`, [vitest.config.ts](../vitest.config.ts))
- Re-exportação de tipos usa obrigatoriamente `import type` / `export type` por causa de `isolatedModules: true`. (Origem: [src/core/interfaces/index.ts](../src/core/interfaces/index.ts))

## Tratamento de Erros e Logs

- Erros de download propagam para `async.queue` e são emitidos via evento `error` (`DownloadManager.handleQueueError`), atualizando o status da fila para `DownloadStatus.FAILED`. (Origem: [DownloadManager.ts](../src/core/DownloadManager.ts))
- Logs passam por `ConsoleLog`, respeitando a flag `displayLog` (padrão `false`), para não poluir stdout/stderr da aplicação consumidora. (Origem: [ConsoleLog.ts](../src/core/utils/ConsoleLog.ts))

## Git e Versionamento

- Histórico recente combina Conventional Commits (`chore(cmd):`, `chore(deps):`, `doc:`) com mensagens livres (`Update README.md`). (Origem: `git log`)
- Fluxo de contribuição baseado em fork e Pull Request. (Origem: [CONTRIBUTING.md](../docs/CONTRIBUTING.md))

## Linters e Formatação

- Biome (`^2.6.11`) centraliza lint, formatação e ordenação de imports/exports (`organizeImports: "on"`). (Origem: [biome.json](../biome.json))
- Regras principais: tabs (largura 4) em TS/JS, 2 espaços em JSON/YAML/MD, final de linha `lf`, aspas duplas, ponto e vírgula obrigatório, vírgula final `es5`, `lineWidth: 180`. (Origem: [biome.json](../biome.json), [.editorconfig](../.editorconfig))
- Regras estritas relevantes: `noUnusedVariables: "error"`, `noUnusedImports: "error"`, `noParameterAssign: "error"`, `noInferrableTypes: "error"`. (Origem: [biome.json](../biome.json))

## Política de Dependências

- Manter dependências de runtime mínimas (`async`, `axios`). (Origem: [package.json](../package.json))
- Não contornar conflitos de peer dependencies com `--legacy-peer-deps` ou `--force`. Atualmente `typescript` está fixado em `^6.0.0` até `typedoc` suportar `typescript@^7.x` (rastreado em `T-006` no [TASKS.md](../TASKS.md)).

## Notas da Equipe

_Espaço reservado para anotações manuais da equipe. A skill não altera esta seção._
