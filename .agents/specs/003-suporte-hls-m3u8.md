---
id: 003
titulo: Suporte a streams HLS (.m3u8) com seleção de qualidade
status: implementada
versao: 0.1.0
atualizado: 2026-12-19
depende-de: ["001", "002"]
substitui: null
substituida-por: null
---

# Spec 003: Suporte a streams HLS (.m3u8) com seleção de qualidade

## 1. Visão geral

**Objetivo:** reconhecer playlists HLS (`.m3u8`), expor inspeção de qualidades/faixas de áudio disponíveis e baixar streams VOD de forma concorrente e retomável (inclusive após reinício), com decriptação `AES-128` em Pure Node.js e remux opcional para `.mp4` via `ffmpeg`.

**Dentro do escopo:**

- Detecção automática de HLS por extensão `.m3u8` na URL ou header `Content-Type` (`application/vnd.apple.mpegurl` / `application/x-mpegURL`).
- Parser nativo RFC 8216 para Master e Media Playlists VOD (zero dependências de runtime).
- Função pública `inspectHls(url, options?)` para listar variantes (resolução, bandwidth, codecs, framerate) e faixas de áudio (`#EXT-X-MEDIA`).
- Seleção declarativa de qualidade (`"highest" | "lowest" | { height?: number; maxBandwidth?: number } | fn`).
- Fila interna concorrente de segmentos (`segmentConcurrency`) com pausa real e retomada persistente por segmento via `StateStore` (Spec `002`).
- Decriptação `AES-128` via `node:crypto` (`aes-128-cbc`) com cache de chaves em memória.
- Concatenação direta em Pure Node.js para streams muxed (`.ts` e fMP4 com `#EXT-X-MAP`).
- Remux opcional via `ffmpeg` (`remux: "auto" | "never" | "always"`, `ffmpegPath?`) para gerar `.mp4` e mesclar vídeo + áudio separados.

**Fora de escopo:**

- Live streams / DVR (playlists sem `#EXT-X-ENDLIST`).
- DRM (`SAMPLE-AES`, Widevine, FairPlay, PlayReady).
- Streams DASH (`.mpd`).
- Transcodificação de vídeo/áudio ou legendas queimadas no vídeo.

## 2. Casos de uso

- **UC-01 (Consumidor):** chama `inspectHls(url)` para exibir qualidades e idiomas de áudio disponíveis ao usuário final e depois envia o download com a variante escolhida.
- **UC-02 (Consumidor):** adiciona uma URL `.m3u8` diretamente em `DownloadManager.addFile()` com `hls: { quality: "highest" }`.
- **UC-03 (Consumidor):** pausa ou reinicia o computador no meio do download de um vídeo HLS de 200 segmentos e retoma baixando apenas os segmentos restantes.
- **UC-04 (Sistema):** baixa segmentos criptografados com `AES-128`, decripta cada um em memória via `node:crypto` e grava o resultado no diretório temporário.
- **UC-05 (Sistema):** quando a variante selecionada separa áudio e vídeo, usa `ffmpeg` (se disponível/habilitado) para remuxar em `.mp4` único ou aplica `demuxedWithoutFfmpeg` (`"fail" | "separate"`).

## 3. Requisitos

- **RF-01 (MUST):** Detectar HLS automaticamente quando a URL terminar em `.m3u8` (ignorando query string) ou quando o `Content-Type` for `application/vnd.apple.mpegurl` ou `application/x-mpegURL`.
- **RF-02 (MUST):** `HlsParser` parseia Master Playlists (`#EXT-X-STREAM-INF`, `#EXT-X-MEDIA`) e Media Playlists (`#EXTINF`, `#EXT-X-KEY`, `#EXT-X-MAP`, `#EXT-X-BYTERANGE`, `#EXT-X-MEDIA-SEQUENCE`, `#EXT-X-ENDLIST`), resolvendo URIs relativas contra a URL base da playlist.
- **RF-03 (MUST):** Rejeitar playlists sem `#EXTM3U` com `HLS_INVALID_PLAYLIST`, playlists VOD sem `#EXT-X-ENDLIST` com `HLS_LIVE_NOT_SUPPORTED` e métodos de criptografia diferentes de `NONE` e `AES-128` com `HLS_DRM_NOT_SUPPORTED`.
- **RF-04 (MUST):** Exportar `inspectHls(url, options?)` retornando `HlsInspectionResult` com `isMaster`, `isVod`, `variants` (ordenadas por `bandwidth` decrescente) e `audioTracks`.
- **RF-05 (MUST):** Resolver a variante segundo `HlsQualitySelector`: `"highest"`, `"lowest"`, `{ height?, maxBandwidth? }` ou função `(variants) => HlsVariant`; se nenhuma variante satisfizer o filtro, falhar com `HLS_QUALITY_NOT_FOUND`.
- **RF-06 (MUST):** Baixar os segmentos com concorrência configurável (`segmentConcurrency`, padrão `4`), respeitando `retry` (Spec `001`), `pause()` real e `cancel()` (Spec `001`).
- **RF-07 (MUST):** Persistir em `PersistedFileEntry.metadata.hls` (Spec `002`) a variante escolhida, lista de índices de segmentos concluídos e diretório temporário, permitindo retomar após reinício pulando segmentos já baixados e presentes no disco.
- **RF-08 (MUST):** Para segmentos com `#EXT-X-KEY:METHOD=AES-128`, buscar a chave (`HLS_KEY_FETCH_FAILED` em erro) e decriptar via `node:crypto` (`createDecipheriv("aes-128-cbc", key, iv)`), usando o `IV` explícito ou o número de sequência do segmento (big-endian 16 bytes).
- **RF-09 (MUST):** Em streams muxed (sem faixa de áudio separada), concatenar os segmentos em ordem (precedidos pelo `#EXT-X-MAP` em fMP4) gerando o arquivo final sem exigir `ffmpeg`.
- **RF-10 (MUST):** Suportar remux opcional via `ffmpeg` (`remux: "auto" | "never" | "always"`, padrão `"auto"`, `ffmpegPath?: string`): usa `-c copy` sem re-encode; falha com `FFMPEG_NOT_FOUND` se `remux: "always"` sem binário disponível, ou `FFMPEG_REMUX_FAILED` se o processo sair com código diferente de `0`.
- **RF-11 (MUST):** Quando houver faixa de áudio separada e `ffmpeg` não estiver disponível ou `remux: "never"`, aplicar `demuxedWithoutFfmpeg`: `"fail"` (padrão, lança `FFMPEG_REQUIRED_FOR_DEMUXED`) ou `"separate"` (salva vídeo e áudio como arquivos distintos e emite `warning`).
- **RF-12 (MUST):** Emitir `progress` consolidado com percentual baseado em `completedSegments / totalSegments` e velocidade agregada dos segmentos ativos.
- **RNF-01 (MUST):** Zero dependências de runtime adicionadas; `ffmpeg` é opcional e invocado apenas via `node:child_process` (`spawn`, sem shell) com argumentos em array para evitar command injection.
- **RNF-02 (MUST):** Remover o diretório temporário de segmentos somente após o arquivo final ser gravado/remuxado com sucesso (ou ao chamar `cancel()`).
- **RNF-03 (MUST):** Não persistir chaves `AES-128` brutas no `StateStore`; armazenar apenas a URI da chave e recarregar na retomada.

## 4. Contratos de integração

```ts
export interface HlsVariant {
  id: string;
  url: string;
  bandwidth: number;
  averageBandwidth?: number;
  resolution?: { width: number; height: number };
  codecs?: string;
  frameRate?: number;
  audioGroupId?: string;
}

export interface HlsAudioTrack {
  groupId: string;
  name: string;
  language?: string;
  isDefault: boolean;
  url?: string;
}

export interface HlsInspectionResult {
  url: string;
  isMaster: boolean;
  isVod: boolean;
  variants: HlsVariant[];
  audioTracks: HlsAudioTrack[];
  durationSeconds?: number;
}

export type HlsQualitySelector = "highest" | "lowest" | { height?: number; maxBandwidth?: number } | ((variants: HlsVariant[]) => HlsVariant | undefined);

export interface HlsOptions {
  quality?: HlsQualitySelector; // padrão: "highest"
  audioLanguage?: string; // ex.: "pt", "en"
  segmentConcurrency?: number; // padrão: 4
  remux?: "auto" | "never" | "always"; // padrão: "auto"
  ffmpegPath?: string; // padrão: "ffmpeg" no PATH
  demuxedWithoutFfmpeg?: "fail" | "separate"; // padrão: "fail"
}

export declare function inspectHls(url: string, options?: DownloadRequestOptions): Promise<HlsInspectionResult>;
```

**Códigos de erro padronizados (`DownloadError.code`):**

- `HLS_INVALID_PLAYLIST`: manifesto ausente ou fora do formato `#EXTM3U`.
- `HLS_LIVE_NOT_SUPPORTED`: media playlist sem `#EXT-X-ENDLIST`.
- `HLS_DRM_NOT_SUPPORTED`: método de criptografia não suportado (ex.: `SAMPLE-AES`).
- `HLS_QUALITY_NOT_FOUND`: seletor não encontrou variante compatível.
- `HLS_KEY_FETCH_FAILED`: falha ao baixar chave `AES-128`.
- `FFMPEG_NOT_FOUND`: binário `ffmpeg` indisponível quando obrigatório.
- `FFMPEG_REQUIRED_FOR_DEMUXED`: stream com áudio/vídeo separados sem `ffmpeg`.
- `FFMPEG_REMUX_FAILED`: processo `ffmpeg` encerrou com erro.

## 5. Modelo de dados

```mermaid
flowchart TD
  M["Master Playlist (.m3u8)"] --> V["HlsVariant[] (vídeo / muxed)"]
  M --> A["HlsAudioTrack[] (EXT-X-MEDIA)"]
  V --> MP["Media Playlist VOD (#EXT-X-ENDLIST)"]
  A --> MPA["Media Playlist Áudio VOD"]
  MP --> S["SegmentQueue (segmentConcurrency)"]
  MPA --> S
  S --> D{"AES-128?"}
  D -->|Sim| DEC["HlsDecryptor (node:crypto)"]
  D -->|Não| TMP["TempDir (seg_0000.ts ...)"]
  DEC --> TMP
  TMP --> OUT{"remux / demuxed"}
  OUT -->|Muxed + sem remux| CAT["Concatenação Pure Node.js"]
  OUT -->|ffmpeg disponível| FFM["FfmpegRemuxer (-c copy)"]
```

## 6. Regras de negócio e casos limite

- **Playlist simples (sem Master):** se a URL já apontar para uma Media Playlist, `inspectHls` retorna `isMaster: false` com 1 variante sintética representando a própria URL.
- **Extensão padrão do arquivo final:** com remux para MP4 usa `.mp4`; em concatenação direta usa `.ts` (ou `.mp4` se houver `#EXT-X-MAP` fMP4).
- **Seleção `{ height }`:** escolhe a variante de menor `bandwidth` com `resolution.height === height`; se `maxBandwidth` também for informado, aplica ambos os filtros.
- **Byte-range segments (`#EXT-X-BYTERANGE`):** respeita `length@offset` enviando header `Range` por segmento.
- **Retomada após reinício:** ao restaurar, verifica a existência e tamanho > 0 de cada segmento listado em `metadata.hls.completedSegments`; segmentos ausentes voltam para a fila.
- **Segurança no `ffmpeg`:** usar sempre `spawn(ffmpegPath, args, { shell: false })` para impedir injeção de comandos via nomes de arquivo ou URLs.

## 7. Critérios de aceite

- **CA-01 (RF-01, RF-02, RF-04)**
  - Given uma Master Playlist VOD com variantes `1080p` e `720p` e uma faixa de áudio `pt`
  - When chamo `inspectHls(url)`
  - Then retorna `isMaster: true`, `isVod: true`, 2 variantes ordenadas por `bandwidth` decrescente e 1 faixa `audioTracks` com `language: "pt"`.
- **CA-02 (RF-03, erro)**
  - Given uma Media Playlist sem `#EXT-X-ENDLIST` ou com `#EXT-X-KEY:METHOD=SAMPLE-AES`
  - When chamo `inspectHls(url)` ou inicio o download
  - Then lança `DownloadError` com `HLS_LIVE_NOT_SUPPORTED` ou `HLS_DRM_NOT_SUPPORTED`.
- **CA-03 (RF-05)**
  - Given variantes `1080p` (`5000000`) e `480p` (`1000000`)
  - When configuro `quality: { maxBandwidth: 2000000 }` ou `quality: "lowest"`
  - Then seleciona a variante `480p`; com `quality: { height: 2160 }` lança `HLS_QUALITY_NOT_FOUND`.
- **CA-04 (RF-06, RF-09, RF-12)**
  - Given Media Playlist muxed `.ts` com 5 segmentos e `segmentConcurrency: 2`
  - When executo o download
  - Then baixa no máximo 2 segmentos simultaneamente, emite `progress` até `100%` e concatena todos em ordem no arquivo final.
- **CA-05 (RF-07)**
  - Given download HLS pausado com 3 de 5 segmentos concluídos e estado salvo no `JsonFileStore`
  - When crio nova instância, chamo `restore()` e `resume(fileId)`
  - Then apenas os 2 segmentos restantes são requisitados via HTTP e o arquivo final contém os 5 segmentos.
- **CA-06 (RF-08, RNF-03)**
  - Given Media Playlist com `#EXT-X-KEY:METHOD=AES-128` e chave válida
  - When executo o download
  - Then os segmentos são decriptados corretamente no arquivo final e o `StateStore` não contém os bytes da chave.
- **CA-07 (RF-10, RF-11)**
  - Given stream demuxed (vídeo + áudio separados) com `ffmpeg` indisponível
  - When `demuxedWithoutFfmpeg: "fail"`
  - Then falha com `FFMPEG_REQUIRED_FOR_DEMUXED`; com `"separate"` salva os 2 arquivos e emite `warning`.
- **CA-08 (RF-10, RNF-01)**
  - Given stream demuxed e `ffmpeg` disponível com `remux: "auto"`
  - When conclui os segmentos
  - Then invoca `ffmpeg` via `spawn` com `shell: false` e `-c copy` gerando `.mp4` único e limpa o diretório temporário (RNF-02).

## 8. Impacto no código existente

- **Novos arquivos em `src/hls/` (diretório já existente, vazio):** `HlsParser.ts`, `HlsDecryptor.ts`, `FfmpegRemuxer.ts`, `HlsController.ts`, `index.ts`.
- **Arquivos modificados:** [src/core/DownloadManager.ts](../../src/core/DownloadManager.ts) (campo `hls?: HlsOptions` e despacho para `HlsController`), [src/core/Controller.ts](../../src/core/Controller.ts) (detecção por `Content-Type`/URL), [src/index.ts](../../src/index.ts) (export de `inspectHls` e tipos HLS).
- **Compatibilidade:** downloads HTTP diretos não sofrem alteração de comportamento.

## 9. Premissas, dependências, riscos e perguntas em aberto

- **Dependências:** requer Specs `001` e `002`.
- **Premissa:** apenas streams VOD (`#EXT-X-ENDLIST`) e criptografia `NONE`/`AES-128` entram nesta fase.
- **Risco:** alguns CDNs exigem cookies/Referer idênticos nos pedidos de segmentos e chave; `DownloadRequestOptions.headers` deve ser propagado a todas as requisições.
- **Risco:** playlists grandes (> 1000 segmentos) exigem atenção ao tamanho do array `completedSegments` no JSON (futuramente compactável por intervalos).

## 10. Plano de implementação

- **T-01:** Implementar `HlsParser` (Master/Media Playlist, `#EXT-X-KEY`, `#EXT-X-MAP`, `#EXT-X-BYTERANGE`) e `inspectHls` (RF-01..RF-05).
- **T-02:** Implementar `HlsDecryptor` (`aes-128-cbc` + cache de chaves em memória) (RF-08, RNF-03).
- **T-03:** Implementar `FfmpegRemuxer` (`spawn` com `shell: false`, `-c copy`, detecção de binário) (RF-10, RF-11, RNF-01).
- **T-04:** Implementar `HlsController` com fila concorrente de segmentos, retomada via `StateStore`, concatenação direta e limpeza de temp (RF-06, RF-07, RF-09, RF-12, RNF-02).
- **T-05:** Integrar detecção HLS em `DownloadManager`/`Controller`, exportar em `src/index.ts` e cobrir `CA-01`..`CA-08` com testes unitários.

## 11. Rastreabilidade

| Requisito | Critério     | Teste                              | Tarefa     |
| :-------- | :----------- | :--------------------------------- | :--------- |
| RF-01     | CA-01        | `tests/hls.test.ts` (CA-01)        | T-01, T-05 |
| RF-02     | CA-01        | `tests/hls.test.ts` (CA-01)        | T-01       |
| RF-03     | CA-02        | `tests/hls.test.ts` (CA-02)        | T-01       |
| RF-04     | CA-01        | `tests/hls.test.ts` (CA-01)        | T-01       |
| RF-05     | CA-03        | `tests/hls.test.ts` (CA-03)        | T-01       |
| RF-06     | CA-04        | `tests/hls.test.ts` (CA-04)        | T-04       |
| RF-07     | CA-05        | `tests/hls.test.ts` (CA-05)        | T-04       |
| RF-08     | CA-06        | `tests/hls.test.ts` (CA-06)        | T-02       |
| RF-09     | CA-04        | `tests/hls.test.ts` (CA-04)        | T-04       |
| RF-10     | CA-07, CA-08 | `tests/hls.test.ts` (CA-07, CA-08) | T-03       |
| RF-11     | CA-07        | `tests/hls.test.ts` (CA-07)        | T-03, T-04 |
| RF-12     | CA-04        | `tests/hls.test.ts` (CA-04)        | T-04       |
| RNF-01    | CA-08        | `tests/hls.test.ts` (CA-08)        | T-03       |
| RNF-02    | CA-08        | `tests/hls.test.ts` (CA-08)        | T-04       |
| RNF-03    | CA-06        | `tests/hls.test.ts` (CA-06)        | T-02, T-04 |

## 12. Glossário

- **Master Playlist:** manifesto `.m3u8` que referencia variantes de qualidade e faixas de áudio/legenda alternativas.
- **Media Playlist:** manifesto `.m3u8` que lista os segmentos de mídia de uma única variante.
- **Muxed / Demuxed:** vídeo e áudio no mesmo arquivo/segmento (muxed) vs em playlists separadas (demuxed).
- **Remux:** troca de contêiner (ex.: `.ts` → `.mp4`) sem recodificar áudio ou vídeo (`-c copy`).

## 13. Histórico de alterações

| Versão | Data       | Tipo          | Resumo                                                                     |
| :----- | :--------- | :------------ | :------------------------------------------------------------------------- |
| 0.1.0  | 2026-12-19 | criação       | Primeira versão da especificação (rascunho)                                |
| 0.1.0  | 2026-12-19 | aprovação     | Especificação aprovada pelo usuário                                        |
| 0.1.0  | 2026-12-19 | implementação | Implementada (T-025..T-029); 63/63 testes, typecheck, build e Biome verdes |
