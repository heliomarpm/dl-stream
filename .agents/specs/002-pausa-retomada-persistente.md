---
id: 002
titulo: Pausa real e retomada persistente após reinício
status: implementada
versao: 0.1.0
atualizado: 2026-12-19
depende-de: ["001"]
substitui: null
substituida-por: null
---

# Spec 002: Pausa real e retomada persistente após reinício

## 1. Visão geral

**Objetivo:** permitir que downloads pausados ou interrompidos por reinício do processo/computador sejam retomados do último byte gravado usando arquivos temporários `.part`, HTTP `Range` (`206 Partial Content`) e persistência plugável do estado da fila (`StateStore` com implementação padrão `JsonFileStore`).

**Dentro do escopo:**

- Interface plugável `StateStore` (`load`, `save`, `clear`).
- Implementação padrão `JsonFileStore(filePath)` com escrita atômica (`tmp` + `rename`).
- Gravação em arquivo temporário `<destino>.part` e renomeação atômica para o caminho final apenas ao concluir.
- Retomada HTTP via header `Range: bytes=<offset>-` com validação por `If-Range` / `ETag` / `Last-Modified`.
- Política configurável `onResumeUnsupported: "restart" | "fail"` (padrão `"restart"` com evento `warning`).
- Flush com debounce (`flushIntervalMs`) + gravação imediata em transições de status + métodos `flush()` e `close()`.
- Reconciliação na inicialização (`restore()`), tratando o tamanho real do `.part` no disco como fonte de verdade.
- Deixar extensivel para plugar em QLite/Redis/DB e etc

**Fora de escopo:**

- Download segmentado paralelo de um único arquivo via múltiplos `Range` simultâneos.
- Bloqueio distribuído / lock entre múltiplos processos Node.js compartilhando o mesmo arquivo JSON.
- Persistência específica de segmentos HLS (estendida na Spec `003`).

## 2. Casos de uso

- **UC-01 (Consumidor):** pausa um arquivo em andamento, fecha o processo (ou reinicia o computador), reabre a aplicação, chama `restore()` e retoma o download do ponto onde parou.
- **UC-02 (Consumidor):** conecta um `StateStore` próprio (ex.: SQLite ou Redis) em vez do `JsonFileStore` padrão.
- **UC-03 (Sistema):** detecta que o servidor não suporta `Range` ou que o arquivo remoto mudou (`ETag`/`Last-Modified` divergente) e aplica `onResumeUnsupported` (`"restart"` ou `"fail"`).
- **UC-04 (Sistema):** recupera-se de uma queda abrupta (`SIGKILL`/falta de energia) reconciliando os bytes registrados no `StateStore` com o tamanho real do arquivo `.part` no disco.

## 3. Requisitos

- **RF-01 (MUST):** Exportar a interface `StateStore` com métodos assíncronos `load(): Promise<PersistedQueueState | null>`, `save(state: PersistedQueueState): Promise<void>` e `clear(): Promise<void>`.
- **RF-02 (MUST):** Fornecer `JsonFileStore(filePath)` que grava o JSON via arquivo temporário no mesmo diretório seguido de `fs.promises.rename`, garantindo escrita atômica.
- **RF-03 (MUST):** Durante o download, gravar os bytes em `<finalPath>.part`; renomear atomicamente para `<finalPath>` somente após o `pipeline` concluir sem erros.
- **RF-04 (MUST):** Em `cancel()`, remover o arquivo `.part` associado (melhor esforço, ignorando `ENOENT`) e atualizar o estado persistido.
- **RF-05 (MUST):** Ao iniciar/retomar um arquivo com `offset > 0` no `.part`, enviar header `Range: bytes=${offset}-`; se `etag` ou `lastModified` estiverem persistidos, enviar `If-Range` com o validador disponível.
- **RF-06 (MUST):** Quando o servidor responde `206 Partial Content` e o `Content-Range` inicia em `offset`, abrir o `WriteStream` em modo append (`flags: "a"`) e inicializar `downloadedBytes = offset`.
- **RF-07 (MUST):** Se o servidor responder `200 OK` (sem suporte a `Range`), `416 Range Not Satisfiable` ou com `ETag`/`Last-Modified` divergente:
  - Com `onResumeUnsupported: "restart"` (padrão): truncar `.part`, emitir evento `warning` (`RESUME_NOT_SUPPORTED` ou `REMOTE_FILE_CHANGED`) e reiniciar do byte `0`.
  - Com `onResumeUnsupported: "fail"`: falhar o item com `DownloadError` (`RESUME_NOT_SUPPORTED` ou `REMOTE_FILE_CHANGED`) sem apagar o `.part`.
- **RF-08 (MUST):** Persistir o estado da fila com debounce (`flushIntervalMs`, padrão `1000` ms) durante eventos `progress`, e imediatamente (sem debounce) em qualquer transição de status (`queued`, `downloading`, `paused`, `completed`, `failed`, `canceled`).
- **RF-09 (MUST):** `manager.restore()` carrega o `StateStore`, restaura grupos e arquivos (convertendo itens que estavam `"downloading"` em `"paused"`), reconcilia `downloadedBytes` com `stat(partPath).size` no disco (usando `0` se o `.part` não existir) e retorna `RestoreResult`.
- **RF-10 (MUST):** `manager.flush()` força a gravação imediata de pendências de estado; `manager.close()` pausa streams ativos, executa `flush()` e libera timers.
- **RNF-01 (MUST):** Gravações de estado nunca bloqueiam o stream de leitura/escrita; falhas de escrita no `StateStore` são emitidas via evento `warning` sem derrubar downloads em andamento.
- **RNF-02 (MUST):** Se o JSON em `JsonFileStore.load()` estiver corrompido ou com `version` desconhecida, lança `DownloadError` com código `STATE_STORE_CORRUPTED`.
- **RNF-03 (MUST):** Não armazenar headers sensíveis (`Authorization`, `Cookie`, `Proxy-Authorization`) em texto claro no arquivo JSON quando `persistHeaders` for `false` (padrão).
- **RNF-04 (MUST):** Zero dependências de runtime adicionais (usar `node:fs/promises`, `node:path`).

## 4. Contratos de integração

```ts
export type ResumeUnsupportedPolicy = "restart" | "fail";

export interface StateStore {
  load(): Promise<PersistedQueueState | null>;
  save(state: PersistedQueueState): Promise<void>;
  clear(): Promise<void>;
}

export interface PersistenceOptions {
  store: StateStore;
  flushIntervalMs?: number; // padrão: 1000
  onResumeUnsupported?: ResumeUnsupportedPolicy; // padrão: "restart"
  autoSave?: boolean; // padrão: true
  persistHeaders?: boolean; // padrão: false
}

export interface PersistedFileEntry {
  id: string;
  groupId?: string;
  url: string;
  directory: string;
  fileName?: string;
  partPath?: string;
  status: DownloadStatus;
  downloadedBytes: number;
  totalBytes: number;
  etag?: string;
  lastModified?: string;
  conflictPolicy?: ConflictPolicy;
  options?: Omit<DownloadRequestOptions, "signal">;
  metadata?: Record<string, unknown>; // extensível pela Spec 003 (HLS)
}

export interface PersistedGroupEntry {
  id: string;
  name?: string;
  concurrency: number;
  directory?: string;
  status: DownloadStatus;
}

export interface PersistedQueueState {
  version: 1;
  updatedAt: string; // ISO-8601
  rootConcurrency: number;
  groups: PersistedGroupEntry[];
  files: PersistedFileEntry[];
}

export interface RestoreResult {
  restoredFiles: number;
  restoredGroups: number;
  reconciledFiles: number;
}
```

**Códigos de erro/aviso padronizados:**

- `RESUME_NOT_SUPPORTED`: servidor não retornou `206 Partial Content` ao receber `Range`.
- `REMOTE_FILE_CHANGED`: `ETag` ou `Last-Modified` diverge do valor persistido.
- `STATE_STORE_CORRUPTED`: arquivo de estado inválido ou versão incompatível.

## 5. Modelo de dados

```mermaid
erDiagram
  PERSISTED_QUEUE_STATE ||--o{ PERSISTED_GROUP_ENTRY : contains
  PERSISTED_QUEUE_STATE ||--o{ PERSISTED_FILE_ENTRY : contains
  PERSISTED_GROUP_ENTRY ||--o{ PERSISTED_FILE_ENTRY : groups

  PERSISTED_QUEUE_STATE {
    int version
    string updatedAt
    int rootConcurrency
  }
  PERSISTED_GROUP_ENTRY {
    string id PK
    string name
    int concurrency
    string directory
    string status
  }
  PERSISTED_FILE_ENTRY {
    string id PK
    string groupId FK
    string url
    string partPath
    string status
    int downloadedBytes
    int totalBytes
    string etag
    string lastModified
  }
```

## 6. Regras de negócio e casos limite

- **Fonte de verdade após queda abrupta:** ao rodar `restore()`, se `StateStore` diz `downloadedBytes = 1024` mas `stat(partPath).size` é `2048`, usa-se `2048`. Se o `.part` foi removido externamente, redefine-se `downloadedBytes = 0` e limpa-se `etag`/`lastModified`.
- **Itens `"downloading"` ao restaurar:** sempre rebaixados para `"paused"` no `restore()` para evitar início involuntário antes de o consumidor registrar listeners ou chamar `resume()`.
- **Validação de `Content-Range`:** para `Range: bytes=X-`, aceitar apenas respostas cujo `Content-Range` siga `bytes X-Y/Z` (ou `bytes X-Y/*`); caso contrário aplicar `onResumeUnsupported`.
- **Arquivo já completo no `.part` (`416` com `bytes */total`):** se `stat(partPath).size === total`, renomear `.part` para destino final e marcar `"completed"` sem rebaixar.
- **Múltiplos saves concorrentes:** `JsonFileStore` serializa chamadas `save()` via fila interna simples de promessas para evitar corrida de rename entre dois arquivos `.tmp`.
- **Headers sensíveis:** com `persistHeaders: false`, chaves `authorization`, `cookie` e `proxy-authorization` (case-insensitive) são omitidas antes de gravar no `StateStore`.

## 7. Critérios de aceite

- **CA-01 (RF-01, RF-02)**
  - Given um `JsonFileStore` apontando para `.dl-state.json`
  - When salvo um `PersistedQueueState` válido e chamo `load()`
  - Then retorna o mesmo estado após gravação atômica sem deixar arquivo `.tmp` residual.
- **CA-02 (RF-03, RF-05, RF-06)**
  - Given um download pausado após 100 KB gravados em `video.mp4.part` com `ETag: "abc"`
  - When chamo `resume(fileId)` e o servidor responde `206` com `Content-Range: bytes 102400-204799/204800`
  - Then a requisição envia `Range: bytes=102400-` e `If-Range: "abc"`, faz append no `.part` e renomeia para `video.mp4` ao concluir.
- **CA-03 (RF-04)**
  - Given um download pausado com `video.mp4.part` existente
  - When chamo `cancel(fileId)`
  - Then o arquivo `.part` é removido do disco e o estado persistido marca `"canceled"`.
- **CA-04 (RF-07, restart)**
  - Given `onResumeUnsupported: "restart"` e `.part` com 50 KB
  - When o servidor responde `200 OK` ao pedido com `Range`
  - Then emite `warning` com `code: "RESUME_NOT_SUPPORTED"`, trunca o `.part` e conclui do byte `0`.
- **CA-05 (RF-07, fail)**
  - Given `onResumeUnsupported: "fail"` e `.part` com 50 KB com `ETag` divergente
  - When o servidor responde com novo `ETag`
  - Then o item falha com `DownloadError` (`code: "REMOTE_FILE_CHANGED"`) e preserva o `.part`.
- **CA-06 (RF-08, RF-10)**
  - Given `flushIntervalMs: 5000`
  - When o status muda para `"paused"` ou chamo `flush()` / `close()`
  - Then o estado é gravado imediatamente sem aguardar os 5000 ms.
- **CA-07 (RF-09)**
  - Given estado persistido com arquivo em `"downloading"` (`downloadedBytes: 1000`) e `.part` real no disco com `2048` bytes
  - When crio nova instância e chamo `restore()`
  - Then o item retorna com `status: "paused"`, `downloadedBytes: 2048` e `reconciledFiles: 1`.
- **CA-08 (RNF-02, erro)**
  - Given arquivo `.dl-state.json` com JSON inválido
  - When chamo `JsonFileStore.load()`
  - Then lança `DownloadError` com `code: "STATE_STORE_CORRUPTED"`.
- **CA-09 (RNF-03)**
  - Given item com header `Authorization: Bearer secret` e `persistHeaders: false`
  - When o estado é salvo no `JsonFileStore`
  - Then o arquivo JSON gravado não contém `"Authorization"` nem `"secret"`.

## 8. Impacto no código existente

- **Novos arquivos:** `src/core/persistence/StateStore.ts`, `src/core/persistence/JsonFileStore.ts`, `src/core/persistence/index.ts`.
- **Arquivos modificados:** [src/core/Controller.ts](../../src/core/Controller.ts) (suporte a `.part`, `Range`, `If-Range`, `ETag`/`Last-Modified`, `flags: "a"`), [src/core/DownloadManager.ts](../../src/core/DownloadManager.ts) (opção `persistence`, `restore()`, `flush()`, `close()`, debounce), [src/index.ts](../../src/index.ts) (exports públicos).
- **Compatibilidade:** `persistence` é opcional; sem ele, `DownloadManager` continua funcionando em memória.

## 9. Premissas, dependências, riscos e perguntas em aberto

- **Dependência:** requer Spec `001` (IDs estáveis, `pause()` real com `AbortController`, eventos `warning`).
- **Premissa:** `JsonFileStore` usa um único processo escritor por arquivo.
- **Risco:** sistemas de arquivos de rede (SMB/NFS) podem não garantir `rename` atômico com o mesmo desempenho de discos locais.
- **Risco:** servidores HTTP que ignoram `If-Range` ou enviam `ETag` fraco (`W/"..."`); comparação deve seguir RFC 9110.

## 10. Plano de implementação

- **T-01:** Criar `StateStore` e `JsonFileStore` com serialização e escrita atômica (RF-01, RF-02, RNF-02, RNF-04).
- **T-02:** Implementar sanitização de headers sensíveis na serialização de estado (RNF-03).
- **T-03:** Atualizar `Controller` para escrita em `.part`, envio de `Range`/`If-Range`, validação de `206`/`ETag`/`Last-Modified` e `onResumeUnsupported` (RF-03, RF-05, RF-06, RF-07).
- **T-04:** Integrar `persistence`, debounce, flush imediato em transições, `restore()` com reconciliação de disco, `flush()`, `close()` e limpeza de `.part` em `cancel()` (RF-04, RF-08, RF-09, RF-10, RNF-01).
- **T-05:** Exportar tipos e `JsonFileStore` em `src/index.ts` e cobrir todos os `CA-NN` com testes unitários usando servidor HTTP local.

## 11. Rastreabilidade

| Requisito | Critério     | Teste                                      | Tarefa |
| :-------- | :----------- | :----------------------------------------- | :----- |
| RF-01     | CA-01        | `tests/persistence.test.ts` (CA-01)        | T-01   |
| RF-02     | CA-01        | `tests/persistence.test.ts` (CA-01)        | T-01   |
| RF-03     | CA-02        | `tests/persistence.test.ts` (CA-02)        | T-03   |
| RF-04     | CA-03        | `tests/persistence.test.ts` (CA-03)        | T-04   |
| RF-05     | CA-02        | `tests/persistence.test.ts` (CA-02)        | T-03   |
| RF-06     | CA-02        | `tests/persistence.test.ts` (CA-02)        | T-03   |
| RF-07     | CA-04, CA-05 | `tests/persistence.test.ts` (CA-04, CA-05) | T-03   |
| RF-08     | CA-06        | `tests/persistence.test.ts` (CA-06)        | T-04   |
| RF-09     | CA-07        | `tests/persistence.test.ts` (CA-07)        | T-04   |
| RF-10     | CA-06        | `tests/persistence.test.ts` (CA-06)        | T-04   |
| RNF-01    | CA-06        | `tests/persistence.test.ts` (CA-06)        | T-04   |
| RNF-02    | CA-08        | `tests/persistence.test.ts` (CA-08)        | T-01   |
| RNF-03    | CA-09        | `tests/persistence.test.ts` (CA-09)        | T-02   |
| RNF-04    | CA-01        | `tests/persistence.test.ts` (CA-01)        | T-01   |

## 12. Glossário

- **`.part`:** arquivo temporário contendo bytes parciais já baixados antes da conclusão.
- **Reconciliação:** ajuste do `downloadedBytes` persistido para refletir o tamanho real do `.part` no sistema de arquivos.
- **Escrita atômica:** gravar em arquivo temporário `.tmp` e substituir o alvo com `rename` no mesmo diretório.

## 13. Histórico de alterações

| Versão | Data       | Tipo          | Resumo                                                                     |
| :----- | :--------- | :------------ | :------------------------------------------------------------------------- |
| 0.1.0  | 2026-12-19 | criação       | Primeira versão da especificação (rascunho)                                |
| 0.1.0  | 2026-12-19 | aprovação     | Especificação aprovada pelo usuário                                        |
| 0.1.0  | 2026-12-19 | implementação | Implementada (T-020..T-024); 55/55 testes, typecheck, build e Biome verdes |
