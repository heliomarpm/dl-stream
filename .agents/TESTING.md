# Estratégia e Convenções de Testes

> Atualizado em: 2026-12-19

## Frameworks e Execução

| Tipo                             | Framework       | Comando                                           | Origem                                                                   |
| :------------------------------- | :-------------- | :------------------------------------------------ | :----------------------------------------------------------------------- |
| Unitários                        | Vitest `^5.1.2` | `npm test` (`vitest --no-watch`)                  | [package.json](../package.json), [vitest.config.ts](../vitest.config.ts) |
| Cobertura                        | Vitest          | `npm run test:c` (`vitest --no-watch --coverage`) | [package.json](../package.json)                                          |
| Exemplo manual (integração real) | `tsx`           | `npm run test:ex` (`tsx tests/example.ts`)        | [package.json](../package.json)                                          |

## Estrutura e Convenções

- Testes ficam em `tests/` com padrão `tests/**/*.test.ts`. (Origem: [vitest.config.ts](../vitest.config.ts))
- Ambiente configurado como `node`, `globals: true` e alias `@` apontando para `./src`. (Origem: [vitest.config.ts](../vitest.config.ts))
- Arquivos existentes: `tests/controller.test.ts`, `tests/dm.test.ts`, `tests/utils.test.ts`, além dos auxiliares `tests/example.ts` e `tests/images.ts`.

## Tipos de Teste e Cobertura

- Apenas testes unitários (e um script manual de exemplo que acessa URLs externas).
- Resultado da última execução verificada na sessão: **22 passaram, 12 falharam e 1 suite falhou** (`tests/controller.test.ts`), impedindo medição confiável de cobertura no estado atual.

## Lacunas Identificadas

- Migração incompleta de Jest para Vitest nos arquivos de teste: uso remanescente de `jest.fn`, `jest.spyOn`, `jest.setTimeout` e `jest.clearAllMocks` (rastreado em `T-004` no [TASKS.md](../TASKS.md)).
- Ausência de testes verificando a conclusão real do `WriteStream` (`finish`/`close`) e o caso `elapsedTime === 0` no cálculo de velocidade em [Controller.ts](../src/core/Controller.ts).
- Ausência de testes para [QueueManager.ts](../src/core/QueueManager.ts) (enquanto permanecer no repositório).
- `tests/example.ts` depende de URLs externas e grava em `./downloads`.

## Notas da Equipe

_Espaço reservado para anotações manuais da equipe. A skill não altera esta seção._
