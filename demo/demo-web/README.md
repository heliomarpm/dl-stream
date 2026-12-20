# @heliomarpm/dl-stream — Demo Web

Interface web interativa para demonstrar os recursos do `@heliomarpm/dl-stream` v0.2.0 com suporte a dois modos de execução automáticos:

1. **Local (Node.js Live)**: ao rodar `npm run demo:web`, o servidor em `demo/demo-web/server.ts` executa o motor real da biblioteca (`DownloadManager`, `JsonFileStore`, `inspectHls`) contra um servidor HTTP/HLS embutido (com `Range`, `ETag`, throttling, falhas HTTP 503/404, checksum SHA-256 e segmentos HLS AES-128).
2. **Vercel (Browser Sandbox)**: ao publicar a raiz do repositório na Vercel, o `vercel.json` serve apenas a pasta estática `demo/demo-web/public`, pulando `install` e `build`. Quando `/api/health` não responde, o frontend ativa automaticamente a simulação client-side com persistência em `localStorage`, permitindo testar todos os fluxos (concorrência global e por grupo, pause/resume/cancel, auto-retry, `partial` → `completed`, seleção de qualidade HLS e simulação de restart/restore) sem limitações de filesystem serverless.

## Rodando localmente

Na raiz do repositório:

```bash
npm run demo:web
```

Acesse [http://127.0.0.1:43125](http://127.0.0.1:43125).

Para usar outra porta:

```bash
DEMO_WEB_PORT=43126 npm run demo:web
```

## Publicando na Vercel

Importe o repositório na Vercel com as configurações abaixo:

- **Root Directory**: _(vazio / raiz `.`)_
- **Framework Preset**: `Other`
- **Install Command**: _(ignorado pelo `vercel.json`)_
- **Build Command**: _(ignorado pelo `vercel.json`)_
- **Output Directory**: `demo/demo-web/public` _(definido no `vercel.json`)_

O arquivo `vercel.json` na raiz já define `"framework": null`, `"installCommand": ""`, `"buildCommand": ""`, `"outputDirectory": "demo/demo-web/public"` e `"cleanUrls": true`.
