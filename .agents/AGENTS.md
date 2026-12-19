# Diretrizes para Assistentes de IA

> Atualizado em: 2026-12-19

## Regras obrigatórias

1. Tipagem estrita: respeitar `strict: true` e `isolatedModules: true`; usar `import type` e `export type` ao re-exportar tipos. (Origem: [tsconfig.json](../tsconfig.json))
2. Manter o pacote como ESM (`"type": "module"`) com build dual ESM + CJS via `tsdown`; nunca editar `dist/` manualmente. (Origem: [package.json](../package.json), [tsdown.config.ts](../tsdown.config.ts))
3. Usar imports built-in do Node.js com prefixo `node:` (`node:events`, `node:fs`, `node:url`). (Origem: [DownloadManager.ts](../src/core/DownloadManager.ts), [Controller.ts](../src/core/Controller.ts))
4. Seguir formatação e lint do Biome (tabs de largura 4 em TS/JS, 2 espaços em JSON/YAML/MD, LF, aspas duplas, ponto e vírgula, `lineWidth: 180`). (Origem: [biome.json](../biome.json), [.editorconfig](../.editorconfig))
5. Preservar compatibilidade de `typescript` com `typedoc` ao atualizar dependências; nunca usar `--legacy-peer-deps` ou `--force`.
6. Seguir os padrões detalhados em [GUIDELINE.md](./GUIDELINE.md).

## Restrições (o que não fazer)

- Não alterar [publish.yml](../.github/workflows/publish.yml) para versões de Node incompatíveis com `tsdown` (`^22.18.0 || ^24.11.0 || >=26.0.0`).
- Não exportar [QueueManager.ts](../src/core/QueueManager.ts) na API pública sem concluir sua implementação e cobertura de testes.
- Não adicionar dependências de runtime sem justificativa clara; a biblioteca mantém footprint mínimo (`async` e `axios`).
- Não documentar APIs divergentes sem sincronizar código e [README.md](../README.md).

## Skills aplicáveis

Stack detectada: TypeScript, Node.js, `tsdown`, Vitest e Biome. Use `sk-tech-typescript`, `sk-tech-nodejs`, `sk-testing`, `sk-upgrade`, `sk-code-review`, `sk-refactor` e `sk-tasks`.

## Antes de concluir uma tarefa

Executar `npm run typecheck`, `npm run build`, `npm test` e `npx biome check` (comandos e estado atual em [CONTEXT.md](./CONTEXT.md) e [TESTING.md](./TESTING.md)).

## Notas da Equipe

_Espaço reservado para anotações manuais da equipe. A skill não altera esta seção._
