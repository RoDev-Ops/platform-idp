#!/usr/bin/env bash
# Sobe o Backstage em modo dev carregando automaticamente .env e as variáveis
# do cluster Kubernetes (K8S_URL e K8S_SA_TOKEN) quando o contexto kind-platform existir.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

if [[ -z "${K8S_URL:-}" || -z "${K8S_SA_TOKEN:-}" ]]; then
  if k8s_exports="$("$ROOT_DIR/scripts/k8s-env.sh" 2>/dev/null)"; then
    eval "$k8s_exports"
    echo "[idp] Cluster Kubernetes carregado ($K8S_URL)"
  else
    echo "[idp] Aviso: cluster kind-platform indisponível; iniciando sem o plugin Kubernetes."
  fi
fi

exec yarn start
