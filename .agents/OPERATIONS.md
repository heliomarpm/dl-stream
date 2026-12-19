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

## Notas da Equipe

_Espaço reservado para anotações manuais da equipe. A skill não altera esta seção._
