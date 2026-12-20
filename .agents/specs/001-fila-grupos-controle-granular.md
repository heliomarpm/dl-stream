---
id: 001
titulo: Fila unificada de arquivos e grupos com controle granular
status: implementada
versao: 0.3.0
atualizado: 2026-12-19
depende-de: []
substitui: null
substituida-por: null
---

# Spec 001: Fila unificada de arquivos e grupos com controle granular

## 1. Visão geral

**Objetivo:** substituir o modelo dividido (`DownloadManager` vs `QueueManager`) por uma fachada unificada de 2 níveis que gerencia arquivos avulsos e grupos como itens de primeira classe, com IDs estáveis, controle granular de ciclo de vida, concorrência dinâmica, retry com backoff exponencial, detecção de nome por `Content-Disposition` e política de conflito de arquivo.

**Dentro do escopo:**

- Fila raiz unificada (`DownloadManager`) aceitando arquivos avulsos e grupos na mesma fila.
- IDs estáveis gerados por `node:crypto` (`randomUUID()`) ou fornecidos pelo consumidor.
- Concorrência configurável em 2 níveis (raiz e por grupo) com alteração dinâmica em runtime (`setConcurrency`).
- Controle granular (`start`, `pause`, `resume`, `cancel`) por arquivo, por grupo ou global.
- Abort real de streams ativos em `pause` (mantendo status `paused` para retomada) e em `cancel` (status `canceled`).
- Eventos tipados com `fileId` e `groupId` opcional (`progress`, `statusChange`, `error`, `complete`, `retry`, `warning`).
- Retry automático com backoff exponencial, resolução de nome via `Content-Disposition` e política de conflito (`overwrite | rename | skip`).
- Atualização de `engines.node` para `>=22.18.0`.

**Fora de escopo:**

- Persistência de estado entre reinícios e HTTP `Range` (coberto na Spec `002`).
- Detecção e download de streams HLS/`.m3u8` (coberto na Spec `003`).
- Grupos aninhados dentro de outros grupos.
- Controle de largura de banda (throttling), priorização/reordenação manual e verificação de checksum.

## 2. Casos de uso

- **UC-01 (Consumidor):** adiciona arquivos avulsos (`addFile`) e grupos (`addGroup` + `addFileToGroup`) na mesma fila raiz e inicia o processamento respeitando os limites de concorrência.
- **UC-02 (Consumidor):** ajusta a concorrência da fila raiz ou de um grupo específico durante a execução sem recriar a instância.
- **UC-03 (Consumidor):** pausa, retoma ou cancela um único arquivo, um grupo inteiro ou toda a fila raiz.
- **UC-04 (Sistema):** retenta automaticamente falhas transitórias de rede/HTTP com backoff exponencial e emite evento `retry` a cada tentativa.
- **UC-05 (Sistema):** resolve conflitos de nome de destino conforme a política configurada (`overwrite`, `rename` ou `skip`) e extrai o nome do header `Content-Disposition` quando disponível.

## 3. Requisitos

- **RF-01 (MUST):** `DownloadManager` aceita arquivos avulsos via `addFile(input)` e grupos via `addGroup(input)` na mesma fila raiz (hierarquia fixa de 2 níveis), retornando o ID atribuído (`string`).
- **RF-02 (MUST):** `addFileToGroup(groupId, input)` adiciona um arquivo a um grupo existente; se `groupId` não existir, lança erro com código `ITEM_NOT_FOUND`.
- **RF-03 (MUST):** Cada arquivo e grupo possui ID único; se o consumidor informar ID duplicado, o método lança erro com código `DUPLICATE_ID`. Sem ID informado, gera UUID v4 via `crypto.randomUUID()`.
- **RF-04 (MUST):** A concorrência é limitada independentemente no nível raiz (entre arquivos avulsos e grupos) e dentro de cada grupo (entre arquivos do grupo). `setConcurrency(n, groupId?)` altera o limite em runtime; valores inteiros `< 1` ou não finitos lançam `INVALID_CONCURRENCY`.
- **RF-05 (MUST):** `start()`, `pause()`, `resume()` e `cancel()` operam no escopo global (sem argumentos), por grupo (`groupId`) ou por arquivo (`fileId`). Alvo inexistente lança `ITEM_NOT_FOUND`.
- **RF-06 (MUST):** `pause()` aborta imediatamente os streams ativos do escopo alvo via `AbortController`, transita o status para `"paused"` e recoloca o item no início da fila interna para retomada via `resume()`.
- **RF-07 (MUST):** `cancel()` aborta imediatamente os streams ativos do escopo alvo, remove itens pendentes desse escopo e transita o status para `"canceled"`, sem re-enfileirá-los.
- **RF-08 (MUST):** Eventos `progress`, `statusChange`, `error`, `complete`, `retry` e `warning` incluem `fileId` e `groupId?: string` quando aplicável ao item.
- **RF-09 (MUST):** Falhas transitórias (erros de rede ou status HTTP em `retryableStatusCodes`) acionam retry automático com backoff exponencial limitado por `maxDelayMs`, emitindo `retry` antes de cada nova tentativa.
- **RF-10 (MUST):** Quando `fileName` não é fornecido, `Controller` tenta extrair o nome do header `Content-Disposition` (suportando `filename*` UTF-8 e `filename`) antes de recorrer à URL; se nenhum nome for encontrado, falha com `FILE_NOT_FOUND`.
- **RF-11 (MUST):** Antes de gravar o destino final, aplica `conflictPolicy`: `"overwrite"` sobrescreve, `"rename"` adiciona sufixo incremental (`arquivo (1).ext`) e `"skip"` conclui imediatamente com status `"completed"` emitindo `warning`.
- **RF-12 (SHOULD):** `getSnapshot()` retorna visão imutável do estado atual da fila raiz, grupos e arquivos (`QueueSnapshot`).
- **RNF-01 (MUST):** `engines.node` no `package.json` é elevado para `>=22.18.0`, alinhado ao `tsdown`.
- **RNF-02 (MUST):** Zero dependências de runtime são adicionadas; manter apenas APIs nativas (`node:events`, `node:fs`, `node:crypto`, `node:stream`, `fetch`).
- **RNF-03 (MUST):** `pause()` e `cancel()` abortam os `AbortController` ativos em até 50 ms após a chamada síncrona.
- **RNF-04 (MUST):** `fileName` oriundo de `Content-Disposition` ou da URL é sanitizado (`path.basename`, remoção de caracteres de controle) para impedir path traversal fora de `directory`.
- **RNF-05 (SHOULD):** Logs permanecem opcionais via `ConsoleLog` (`displayLog: false` por padrão), com eventos estruturados suficientes para observabilidade externa.

## 4. Contratos de integração

```ts
export enum DownloadStatus {
  QUEUED = "queued",
  DOWNLOADING = "downloading",
  PAUSED = "paused",
  COMPLETED = "completed",
  PARTIAL = "partial",
  FAILED = "failed",
  CANCELED = "canceled",
}
export type ConflictPolicy = "overwrite" | "rename" | "skip";

export interface RetryOptions {
  maxAttempts?: number; // padrão: 3
  baseDelayMs?: number; // padrão: 500
  maxDelayMs?: number; // padrão: 15000
  retryableStatusCodes?: number[]; // padrão: [408, 429, 500, 502, 503, 504]
}

export interface DownloadManagerOptions {
  concurrency?: number; // padrão: 1
  displayLog?: boolean; // padrão: false
  retry?: RetryOptions;
  conflictPolicy?: ConflictPolicy; // padrão: "overwrite"
}

export interface DownloadFileInput {
  id?: string;
  url: string;
  directory?: string; // padrão: "./downloads"
  fileName?: string;
  options?: DownloadRequestOptions;
  conflictPolicy?: ConflictPolicy;
  retry?: RetryOptions;
}

export interface DownloadGroupInput {
  id?: string;
  name?: string;
  concurrency?: number; // padrão: 1
  directory?: string;
  files?: DownloadFileInput[];
}

export interface QueueSummary {
  total: number;
  queued: number;
  downloading: number;
  paused: number;
  completed: number;
  failed: number;
  canceled: number;
}

export interface QueueSnapshot {
  status: DownloadStatus;
  concurrency: number;
  summary: QueueSummary;
  files: Array<{ id: string; groupId?: string; status: DownloadStatus; url: string; fileName?: string; downloadedBytes: number; totalBytes: number }>;
  groups: Array<{ id: string; name?: string; status: DownloadStatus; concurrency: number; fileIds: string[] }>;
}
```

**Códigos de erro padronizados (`DownloadError.code`):**

- `DUPLICATE_ID`: ID já registrado na fila ou grupo.
- `ITEM_NOT_FOUND`: `fileId` ou `groupId` inexistente.
- `INVALID_CONCURRENCY`: concorrência `< 1` ou não inteira.
- `FILE_NOT_FOUND`: não foi possível determinar `fileName`.
- `HTTP_<status>`: resposta HTTP não-2xx (ex.: `HTTP_404`, `HTTP_503`).
- `EMPTY_RESPONSE_BODY`: resposta HTTP sem corpo de stream.

## 5. Modelo de dados

```mermaid
classDiagram
  class DownloadManager {
    +addFile(input): string
    +addGroup(input): string
    +addFileToGroup(groupId, input): string
    +setConcurrency(n, groupId?): void
    +start(targetId?): void
    +pause(targetId?): void
    +resume(targetId?): void
    +cancel(targetId?): void
    +getSnapshot(): QueueSnapshot
  }
  class GroupEntry {
    +string id
    +string? name
    +number concurrency
    +DownloadStatus status
    +FileEntry[] files
  }
  class FileEntry {
    +string id
    +string? groupId
    +string url
    +string directory
    +string? fileName
    +DownloadStatus status
    +number attempt
  }
  DownloadManager "1" --> "*" FileEntry : arquivos avulsos
  DownloadManager "1" --> "*" GroupEntry : grupos
  GroupEntry "1" --> "*" FileEntry : arquivos do grupo
```

## 6. Regras de negócio e casos limite

- **Concorrência de 2 níveis:** um grupo em execução ocupa **1 slot** na fila raiz, independentemente de sua `concurrency` interna.
- **Ordem de retomada:** itens pausados retornam para o início da fila (prioridade FIFO sobre pendentes que nunca iniciaram).
- **Backoff exponencial:** `delay = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs)` antes de re-executar o item; se `abort` ocorrer durante o atraso, o retry é cancelado imediatamente.
- **Erro em um item de grupo:** falha de um arquivo não cancela os demais arquivos do mesmo grupo nem outros grupos; ao encerrar, o grupo recebe `"partial"` se houver mistura de `"completed"` com `"failed"`/`"canceled"`, `"failed"` se nenhum concluiu com sucesso, `"canceled"` se apenas cancelados, ou `"completed"` se todos concluíram.
- **Pause/Cancel de grupo vazio:** altera status do grupo imediatamente sem erro.
- **Semântica de `complete`:** o evento global `complete` dispara apenas quando não há arquivos nem grupos em `"queued"` ou `"downloading"`. Ao encerrar, a fila raiz recebe `"partial"` quando ao menos um arquivo concluiu e outro falhou ou foi cancelado, `"failed"` quando nenhum concluiu e há falhas, ou `"completed"` quando todos concluíram. Chamadas globais de `pause()` ou `start()`/`resume()` após estado terminal (`"completed"`, `"partial"`, `"failed"`, `"canceled"`) sem novo trabalho pendente são _no-ops_.
- **Sanitização de `Content-Disposition`:** valores como `../../etc/passwd` são reduzidos a `passwd` via `path.basename`.

## 7. Critérios de aceite

- **CA-01 (RF-01, RF-03)**
  - Given uma instância `DownloadManager` com `concurrency: 2`
  - When adiciono 1 arquivo avulso e 1 grupo com 2 arquivos
  - Then ambos recebem IDs únicos e entram na mesma fila raiz sem wrapper manual.
- **CA-02 (RF-02, RF-03, erro)**
  - Given uma instância com arquivo de ID `"f1"`
  - When chamo `addFile({ id: "f1", url })` ou `addFileToGroup("inexistente", { url })`
  - Then lança `DownloadError` com `code: "DUPLICATE_ID"` e `code: "ITEM_NOT_FOUND"`, respectivamente.
- **CA-03 (RF-04)**
  - Given fila raiz com `concurrency: 1` e grupo com `concurrency: 2` contendo 3 arquivos
  - When executo `setConcurrency(2)` na raiz ou `setConcurrency(3, groupId)`
  - Then os novos limites passam a valer imediatamente para os itens pendentes.
- **CA-04 (RF-04, erro)**
  - Given uma instância ativa
  - When chamo `setConcurrency(0)` ou `setConcurrency(-1)`
  - Then lança `DownloadError` com `code: "INVALID_CONCURRENCY"`.
- **CA-05 (RF-05, RF-06)**
  - Given um arquivo ativo em `"downloading"` com `id: "f1"`
  - When chamo `pause("f1")`
  - Then o `AbortController` do stream é abortado em até 50 ms, o status muda para `"paused"` e `resume("f1")` re-executa o item.
- **CA-06 (RF-05, RF-07)**
  - Given um grupo com 1 arquivo ativo e 2 pendentes
  - When chamo `cancel(groupId)`
  - Then o stream ativo é abortado, os 2 pendentes são removidos da execução e todos ficam com status `"canceled"`.
- **CA-07 (RF-08)**
  - Given um listener em `onProgress` e `onStatusChange`
  - When um arquivo pertencente ao grupo `"g1"` progride e conclui
  - Then os eventos recebem `{ fileId, groupId: "g1", ... }`.
- **CA-08 (RF-09)**
  - Given `retry: { maxAttempts: 3, baseDelayMs: 10 }` e servidor que retorna `503` duas vezes e `200` na terceira
  - When o download executa
  - Then emite 2 eventos `retry` e conclui com status `"completed"`.
- **CA-09 (RF-10, RNF-04)**
  - Given resposta HTTP com `Content-Disposition: attachment; filename="../relatorio.pdf"` e item sem `fileName`
  - When o download inicia
  - Then o arquivo é salvo como `relatorio.pdf` dentro de `directory`.
- **CA-10 (RF-11)**
  - Given arquivo `foto.jpg` já existente em `directory`
  - When baixo novamente com `conflictPolicy: "rename"` ou `"skip"`
  - Then `"rename"` grava `foto (1).jpg` e `"skip"` conclui sem sobrescrever emitindo `warning`.
- **CA-11 (RNF-01, RNF-02)**
  - Given `package.json` atualizado
  - When inspeciono `engines.node` e `dependencies`
  - Then `engines.node` é `">=22.18.0"` e não há novas dependências de runtime.

## 8. Impacto no código existente

- **Arquivos modificados:** [src/core/DownloadManager.ts](../../src/core/DownloadManager.ts), [src/core/Controller.ts](../../src/core/Controller.ts), [src/core/utils/TaskQueue.ts](../../src/core/utils/TaskQueue.ts), [src/core/utils/FileHelper.ts](../../src/core/utils/FileHelper.ts), [src/core/interfaces/index.ts](../../src/core/interfaces/index.ts), [src/index.ts](../../src/index.ts), [package.json](../../package.json).
- **Descontinuação:** [src/core/QueueManager.ts](../../src/core/QueueManager.ts) e [src/core/interfaces/QueueItem.ts](../../src/core/interfaces/QueueItem.ts) são absorvidos pela fachada unificada e removidos na versão major/minor quebrando contrato (`0.2.0` ou `1.0.0`).
- **Rollback:** reverter para a tag `0.1.10` caso consumidores dependam da API legada dividida.

## 9. Premissas, dependências, riscos e perguntas em aberto

- **Premissa:** API pode quebrar compatibilidade com `0.1.10` antes da `1.0.0`, conforme decisão do `sk-challenge`.
- **Premissa:** hierarquia fixa de 2 níveis (raiz → arquivos/grupos → arquivos do grupo).
- **Risco:** alteração dinâmica de `concurrency` durante drenagem da fila precisa evitar condição de corrida na emissão de `complete`.
- **Pergunta em aberto:** confirmar na publicação se a versão será `0.2.0` ou `1.0.0`. `[A CONFIRMAR]`

## 10. Plano de implementação

- **T-01:** Atualizar `engines.node` para `>=22.18.0` em `package.json` (RNF-01, RNF-02).
- **T-02:** Estender `TaskQueue` com `unshift`, `removeWhere` e `setConcurrency` dinâmico (RF-04, RF-06, RF-07).
- **T-03:** Atualizar `FileHelper` com parser/sanitizador de `Content-Disposition` e resolução de `conflictPolicy` (RF-10, RF-11, RNF-04).
- **T-04:** Implementar `DownloadError`, contratos unificados e retry exponencial em `Controller` (RF-09, RF-10, RF-11).
- **T-05:** Refatorar `DownloadManager` para fachada unificada de 2 níveis com IDs, grupos, `pause`/`resume`/`cancel` granulares e eventos tipados (RF-01..RF-08, RF-12, RNF-03).
- **T-06:** Remover `QueueManager` legado, atualizar `src/index.ts`, testes unitários e `README.md` (RF-01..RF-12).

## 11. Rastreabilidade

| Requisito | Critério     | Teste                                                     | Tarefa     |
| :-------- | :----------- | :-------------------------------------------------------- | :--------- |
| RF-01     | CA-01        | `tests/dm.test.ts` (CA-01)                                | T-05, T-06 |
| RF-02     | CA-02        | `tests/dm.test.ts` (CA-02)                                | T-05       |
| RF-03     | CA-01, CA-02 | `tests/dm.test.ts` (CA-01, CA-02)                         | T-05       |
| RF-04     | CA-03, CA-04 | `tests/queue.test.ts`, `tests/dm.test.ts` (CA-03, CA-04)  | T-02, T-05 |
| RF-05     | CA-05, CA-06 | `tests/dm.test.ts` (CA-05, CA-06)                         | T-05       |
| RF-06     | CA-05        | `tests/queue.test.ts`, `tests/dm.test.ts` (CA-05)         | T-02, T-05 |
| RF-07     | CA-06        | `tests/queue.test.ts`, `tests/dm.test.ts` (CA-06)         | T-02, T-05 |
| RF-08     | CA-07        | `tests/dm.test.ts` (CA-07)                                | T-05       |
| RF-09     | CA-08        | `tests/controller.test.ts` (CA-08)                        | T-04       |
| RF-10     | CA-09        | `tests/utils.test.ts`, `tests/controller.test.ts` (CA-09) | T-03, T-04 |
| RF-11     | CA-10        | `tests/utils.test.ts`, `tests/controller.test.ts` (CA-10) | T-03, T-04 |
| RF-12     | CA-01        | `tests/dm.test.ts` (CA-01)                                | T-05       |
| RNF-01    | CA-11        | `tests/dm.test.ts` (CA-11)                                | T-01       |
| RNF-02    | CA-11        | `tests/dm.test.ts` (CA-11)                                | T-01, T-04 |
| RNF-03    | CA-05        | `tests/dm.test.ts` (CA-05)                                | T-05       |
| RNF-04    | CA-09        | `tests/utils.test.ts`, `tests/controller.test.ts` (CA-09) | T-03       |

## 12. Glossário

- **Arquivo avulso:** `DownloadFileInput` enfileirado diretamente na raiz, sem `groupId`.
- **Grupo:** coleção nomeada de arquivos com limite próprio de concorrência dentro da fila raiz.
- **Pausa real:** abort do stream HTTP mantendo o item elegível para retomada posterior (`"paused"`).

## 13. Histórico de alterações

| Versão | Data       | Tipo          | Resumo                                                                                     |
| :----- | :--------- | :------------ | :----------------------------------------------------------------------------------------- |
| 0.1.0  | 2026-12-19 | criação       | Primeira versão da especificação (rascunho)                                                |
| 0.1.0  | 2026-12-19 | aprovação     | Especificação aprovada pelo usuário                                                        |
| 0.1.0  | 2026-12-19 | implementação | Implementada (T-014..T-019); 44/44 testes, typecheck, build e Biome verdes                 |
| 0.2.0  | 2026-12-19 | material      | Adicionado DownloadStatus.PARTIAL ("partial") para conclusão parcial de grupos e fila raiz |
| 0.3.0  | 2026-12-19 | material      | Adicionado summary (QueueSummary) em QueueSnapshot (T-030)                                 |
