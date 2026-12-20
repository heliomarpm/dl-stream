# PRD: @heliomarpm/dl-stream

> Atualizado em: 2026-12-19

## Problema e Proposta de Valor

- **Problema atendido:** aplicações Node.js que precisam baixar múltiplos arquivos HTTP e streams HLS (`.m3u8` VOD) exigem controle de concorrência em 2 níveis, pausa/retomada persistente mesmo após reinício do computador, integridade de arquivo e baixo consumo de memória via streams.
- **Proposta de valor:** biblioteca enxuta com **zero dependências de runtime**, API unificada e tipada em TypeScript, build dual ESM + CJS para Node.js `>=22.18.0`.

## Personas e Usuários

- Desenvolvedores Node.js/TypeScript construindo CLIs, aplicativos desktop (Electron), scripts de automação ou workers batch que gerenciam downloads em fila.

## Funcionalidades Implementadas

| ID | Funcionalidade | Spec / Tarefa | Status |
| :--- | :--- | :--- | :--- |
| F-01 | Fila unificada de 2 níveis (arquivos avulsos e grupos) com IDs estáveis | Spec `001` (`T-014`..`T-019`) | Implementada |
| F-02 | Concorrência dinâmica em runtime na raiz e por grupo (`setConcurrency`) | Spec `001` | Implementada |
| F-03 | Controle granular (`start`, `pause`, `resume`, `cancel`) com abort imediato | Spec `001` | Implementada |
| F-04 | Status agregado `DownloadStatus.PARTIAL`, `summary` (`QueueSummary`) e `progress` (`AggregateProgress`) | Spec `001` v0.3.0, `T-030`, `T-037` | Implementada |
| F-05 | Retry com backoff exponencial, `Content-Disposition` sanitizado e `conflictPolicy` | Spec `001` | Implementada |
| F-06 | Persistência plugável (`StateStore` / `JsonFileStore` atômico), `.part`, HTTP `Range`/`If-Range` (`206`) e `restore()` | Spec `002` (`T-020`..`T-024`) | Implementada |
| F-07 | Detecção HLS (`.m3u8` e `Content-Type`), `inspectHls()`, seleção de qualidade, retry por segmento, `AES-128` e remux `ffmpeg` opcional | Spec `003` (`T-025`..`T-029`), `T-031`, `T-032` | Implementada |
| F-08 | `unsubscribe` em todos os eventos `on*` e métodos `retry()`, `remove()`, `clearCompleted()` | `T-033`, `T-034` | Implementada |
| F-09 | Verificação de integridade (`sha256`/`sha512`/`md5`) e throttling (`TokenBucket` / `maxBytesPerSecond`) | `T-035`, `T-036` | Implementada |
| F-10 | Build dual ESM + CJS, declarações TypeScript e docs Rspress/TypeDoc | `T-001`, `T-038` | Implementada |

## Fora de Escopo Atual

- Grupos aninhados dentro de outros grupos.
- Live streams / DVR no HLS (playlists sem `#EXT-X-ENDLIST`).
- DRM (`SAMPLE-AES`, Widevine, FairPlay, PlayReady).
- Streams DASH (`.mpd`).
- Download multi-conexão paralelo (múltiplos `Range` simultâneos para um único arquivo).
- Suporte a navegadores (depende de `node:fs`, `node:crypto` e `node:child_process`).

## Notas da Equipe

_Espaço reservado para anotações manuais da equipe. A skill não altera esta seção._
