# PRD Retroativo: @heliomarpm/dl-stream

> Atualizado em: 2026-12-19

## Problema e Proposta de Valor
- Problema atendido: aplicações Node.js que precisam baixar múltiplos arquivos HTTP em lote exigem controle de concorrência, streaming direto para disco (evitando carregar arquivos inteiros em memória) e acompanhamento de progresso. `(inferido)`
- Proposta de valor: API minimalista de fila de downloads com concorrência configurável, eventos de progresso/erro/conclusão e empacotamento moderno dual ESM + CJS. `(inferido)`

## Personas e Usuários (inferido)
- Desenvolvedores Node.js/TypeScript construindo CLIs, scripts de automação, instaladores ou jobs batch que realizam múltiplos downloads simultâneos.

## Funcionalidades Mapeadas

| ID | Funcionalidade | Status | Origem |
| :--- | :--- | :--- | :--- |
| F-01 | Enfileiramento de itens e controle de concorrência (`enqueueItem`, `constructor(concurrency)`) | Implementada | [DownloadManager.ts](../src/core/DownloadManager.ts) |
| F-02 | Controle de ciclo de vida (`start`, `pause`, `cancel`, `queueCount`, `queueStatus`) | Implementada | [DownloadManager.ts](../src/core/DownloadManager.ts) |
| F-03 | Método explícito `resume()` | Divergente do README (ausente em `DownloadManager.ts`; `start()` retoma a fila) | [README.md](../README.md) |
| F-04 | Download HTTP via stream com criação automática de diretório e extração de nome da URL | Implementada | [Controller.ts](../src/core/Controller.ts), [FileHelper.ts](../src/core/utils/FileHelper.ts) |
| F-05 | Eventos `onProgress` (% e velocidade formatada em `B/s`–`GB/s`), `onError` e `onComplete` | Implementada | [DownloadManager.ts](../src/core/DownloadManager.ts), [SpeedFormatter.ts](../src/core/utils/SpeedFormatter.ts) |
| F-06 | Configuração HTTP por item (`AxiosRequestConfig`) | Implementada | [DownloadItem.ts](../src/core/interfaces/DownloadItem.ts), [Controller.ts](../src/core/Controller.ts) |
| F-07 | Logging opcional em console (`displayLog`) | Implementada | [ConsoleLog.ts](../src/core/utils/ConsoleLog.ts) |
| F-08 | Meta-fila para múltiplos `DownloadManager` (`QueueManager`) | Parcial / não exportada | [QueueManager.ts](../src/core/QueueManager.ts) |
| F-09 | Build dual ESM + CJS com declarações TypeScript (`.d.mts`/`.d.cts`) e `exports` | Implementada | [tsdown.config.ts](../tsdown.config.ts), [package.json](../package.json) |

## Fora de Escopo Observado
- Retry automático com backoff.
- Retomada de download parcial via cabeçalho HTTP `Range`.
- Cancelamento de requisições HTTP já iniciadas via `AbortSignal` gerenciado pela fila.
- Verificação de integridade (checksum/hash).
- Suporte a navegadores (depende de `node:fs` e `node:events`).

## Métricas de Sucesso [A CONFIRMAR]
- Nenhuma métrica de produto documentada no repositório.

## Perguntas Abertas
- [A CONFIRMAR] `QueueManager` será finalizado e exposto na API pública ou removido?
- [A CONFIRMAR] `resume()` documentado no [README.md](../README.md) deve ser implementado como alias de `start()` ou removido da documentação?
- [A CONFIRMAR] `cancel()` deve abortar streams HTTP em andamento via `AbortController`?
- [A CONFIRMAR] `Controller.downloadFile` deve passar a aguardar `finish`/`close` do `WriteStream` antes de resolver?

## Notas da Equipe

_Espaço reservado para anotações manuais da equipe. A skill não altera esta seção._
