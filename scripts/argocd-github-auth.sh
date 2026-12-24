#!/usr/bin/env bash
# Cria/atualiza no namespace argocd os Secrets de acesso ao GitHub usando o .env local:
#   1. github-token: usado pelo ApplicationSet (scmProvider GitHub)
#   2. github-org-creds: template de credenciais para o Argo CD clonar repos da org (inclusive privados)
#
# Uso: scripts/argocd-github-auth.sh [contexto-kubectl]
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CTX="${1:-kind-platform}"

if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

: "${GITHUB_ORG:?Defina GITHUB_ORG no .env ou no ambiente}"
: "${GITHUB_TOKEN:?Defina GITHUB_TOKEN no .env ou no ambiente}"

# Valida escopos do PAT antes de aplicar (sem exibir o token)
if command -v curl >/dev/null 2>&1; then
  scopes="$(curl -sS -D - -o /dev/null -H "Authorization: Bearer $GITHUB_TOKEN" https://api.github.com/user | grep -i '^x-oauth-scopes:' | tr -d '\r' || true)"
  if [[ -n "$scopes" && "$scopes" != *"repo"* ]]; then
    echo "AVISO: o GITHUB_TOKEN atual ($scopes) NÃO tem o escopo 'repo'." >&2
    echo "Sem 'repo', o Argo CD e o Backstage não conseguem listar repositórios privados da org '${GITHUB_ORG}'." >&2
  fi
fi

# 1) Token para a API GitHub do ApplicationSet scmProvider
kubectl --context "$CTX" -n argocd create secret generic github-token \
  --from-literal=token="$GITHUB_TOKEN" \
  --dry-run=client -o yaml | kubectl --context "$CTX" apply -f -

# 2) Credenciais de repositório para toda a org (https://github.com/<ORG>)
kubectl --context "$CTX" -n argocd create secret generic github-org-creds \
  --from-literal=type=git \
  --from-literal=url="https://github.com/${GITHUB_ORG}" \
  --from-literal=username=x-access-token \
  --from-literal=password="$GITHUB_TOKEN" \
  --dry-run=client -o yaml \
  | kubectl --context "$CTX" apply -f -

kubectl --context "$CTX" -n argocd label secret github-org-creds \
  argocd.argoproj.io/secret-type=repo-creds --overwrite

echo "Secrets do Argo CD atualizados no contexto '$CTX' para a org '${GITHUB_ORG}'."
