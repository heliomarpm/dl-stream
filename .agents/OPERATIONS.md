# Operações, CI/CD e Infraestrutura

> Atualizado em: 2026-12-19

## Ambientes e Configuração
- Runtime de consumo declarado: Node.js `>=20.0.0`. (Origem: [package.json](../package.json), campo `engines.node`)
- Runtime de build (`tsdown`): Node.js `^22.18.0 || ^24.11.0 || >=26.0.0`. (Origem: [tsdown](../node_modules/tsdown/package.json))
- Não há `.env.example` no repositório; a biblioteca não exige variáveis de ambiente em runtime.
- Segredos/tokens utilizados no CI (apenas nomes):
  - `NPM_TOKEN`: autenticação para publicação no registry público NPM (`https://registry.npmjs.org/`).
  - `GITHUB_TOKEN`: autenticação para publicação no GitHub Packages (`https://npm.pkg.github.com/`).

## Pipelines de CI/CD
- [publish.yml](../.github/workflows/publish.yml):
  - Gatilho: `push` de tags (`*`) alterando `package.json`.
  - Runner: `ubuntu-latest` com Node `24`.
  - Etapas: instala com `npm ci`, roda `npm run test` e `npm run build`, publica no NPM (`--access=public`) e em seguida publica no GitHub Packages.
- [codeql.yml](../.github/workflows/codeql.yml):
  - Gatilho: `push` e `pull_request` em `main` + cron semanal (`21 12 * * 5`).
  - Análise estática CodeQL para `javascript` (engloba TypeScript).
  - Observação: ainda referencia `actions/checkout@v3` e `github/codeql-action/*@v2` (versões antigas).
- [dependency-review.yml](../.github/workflows/dependency-review.yml):
  - Gatilho: `pull_request`.
  - Executa revisão de vulnerabilidades em manifestos alterados (referencia `actions/checkout@v3` e `actions/dependency-review-action@v3`).

## Processo de Empacotamento e Publicação
- `files: ["dist/**/*"]` define o conteúdo publicado; [.npmignore](../.npmignore) exclui `src`, `test`, `docs`, configs e arquivos auxiliares.
- Tarball verificado via `npm pack --dry-run`: 10 arquivos (`LICENSE`, `README.md`, `package.json` e 7 artefatos em `dist/`).
- Sem `Dockerfile`, `docker-compose.yml` ou IaC no repositório.

## Observabilidade e Monitoramento
- Sem métricas, tracing distribuído ou endpoints de health check (pacote de biblioteca).
- Logs opcionais via `ConsoleLog` controlados pelo parâmetro `displayLog` do construtor de `DownloadManager`.

## Segurança de Dependências (`npm audit`)
- **Produção (`npm audit --omit=dev`):** **0 vulnerabilidades**. A biblioteca publicada possui zero dependências de runtime.
- **Desenvolvimento (`npm audit` total):** **7 vulnerabilidades (6 moderate, 1 critical)** restritas à toolchain local de documentação (`docs`), sem impacto no pacote publicado:
  - `vite <=6.4.5` (**critical**, transitiva de `vitepress@1.6.4`): falhas de dev server (`launch-editor`, path traversal em `.map`, bypass em Windows e execução remota se exposto em rede). Sem correção na linha `vitepress@1.x`.
  - `esbuild <=0.24.2` (**moderate**, transitiva de `vitepress@1.6.4`): exposição do dev server local a requisições cross-origin. Sem correção na linha `vitepress@1.x`.
  - `minimatch 7.0.0 - 11.0.7` (**moderate**, transitiva de `typedoc@0.28.20` -> `typedoc-plugin-markdown` -> `typedoc-vitepress-theme`): DoS potencial por amplificação de globparts. `npm audit fix --force` não é aceito pois faria downgrade quebrado para `typedoc@0.23.25`.
- **Controles de mitigação:**
  - Usar `npm audit --omit=dev` como gate de segurança do pacote publicado.
  - Executar `vitepress dev` apenas em `localhost` (nunca expor em rede com `--host`).
  - Reavaliar ao atualizar para `vitepress@2.x` e versão do `typedoc` com `minimatch >=11.0.8`.

## Notas da Equipe

_Espaço reservado para anotações manuais da equipe. A skill não altera esta seção._
