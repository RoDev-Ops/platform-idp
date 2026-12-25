#!/usr/bin/env bash
# Configura credenciais reais de AWS e/ou GCP no Crossplane (ClusterProviderConfig)
# a partir de backstage-idp/.env — sem gravar segredos no Git.
#
# Variáveis opcionais em .env:
#   AWS_REAL_ACCESS_KEY_ID, AWS_REAL_SECRET_ACCESS_KEY [, AWS_REAL_SESSION_TOKEN]
#   GCP_PROJECT_ID, GCP_CREDENTIALS_FILE (caminho para o JSON da Service Account)
#
# Por padrão no kind local:
#   - AWS (ClusterProviderConfig/default) aponta para o Floci (crossplane/floci/provider-config-floci.yaml).
#   - GCP (ClusterProviderConfig/gcp-default) aponta para o gcp-sql-emulator (crossplane/cloud/provider-config-gcp-emulator.yaml).
#
# Use `--target-default` para substituir o ClusterProviderConfig default/gcp-default por credenciais reais.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/../.env"
TARGET_MODE="${1:-separate}"

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

CONFIGURED=0

if [ -n "${AWS_REAL_ACCESS_KEY_ID:-}" ] && [ -n "${AWS_REAL_SECRET_ACCESS_KEY:-}" ]; then
  AWS_CFG_NAME="aws-real"
  if [ "$TARGET_MODE" = "--target-default" ]; then
    AWS_CFG_NAME="default"
  fi

  CREDS_CONTENT="[default]
aws_access_key_id = ${AWS_REAL_ACCESS_KEY_ID}
aws_secret_access_key = ${AWS_REAL_SECRET_ACCESS_KEY}"
  if [ -n "${AWS_REAL_SESSION_TOKEN:-}" ]; then
    CREDS_CONTENT="${CREDS_CONTENT}
aws_session_token = ${AWS_REAL_SESSION_TOKEN}"
  fi

  kubectl -n crossplane-system create secret generic aws-real-creds \
    --from-literal="creds=${CREDS_CONTENT}" \
    --dry-run=client -o yaml | kubectl apply -f -

  cat <<EOF | kubectl apply -f -
apiVersion: aws.m.upbound.io/v1beta1
kind: ClusterProviderConfig
metadata:
  name: ${AWS_CFG_NAME}
spec:
  credentials:
    source: Secret
    secretRef:
      namespace: crossplane-system
      name: aws-real-creds
      key: creds
EOF
  echo "OK: ClusterProviderConfig/${AWS_CFG_NAME} (AWS real) aplicado."
  CONFIGURED=$((CONFIGURED + 1))
fi

if [ -n "${GCP_PROJECT_ID:-}" ] && [ -n "${GCP_CREDENTIALS_FILE:-}" ]; then
  if [ ! -f "$GCP_CREDENTIALS_FILE" ]; then
    echo "ERRO: GCP_CREDENTIALS_FILE não encontrado: ${GCP_CREDENTIALS_FILE}" >&2
    exit 1
  fi

  GCP_CFG_NAME="gcp-real"
  if [ "$TARGET_MODE" = "--target-default" ]; then
    GCP_CFG_NAME="gcp-default"
  fi

  kubectl -n crossplane-system create secret generic gcp-real-creds \
    --from-file="credentials.json=${GCP_CREDENTIALS_FILE}" \
    --dry-run=client -o yaml | kubectl apply -f -

  cat <<EOF | kubectl apply -f -
apiVersion: gcp.m.upbound.io/v1beta1
kind: ClusterProviderConfig
metadata:
  name: ${GCP_CFG_NAME}
spec:
  projectID: ${GCP_PROJECT_ID}
  credentials:
    source: Secret
    secretRef:
      namespace: crossplane-system
      name: gcp-real-creds
      key: credentials.json
EOF
  echo "OK: ClusterProviderConfig/${GCP_CFG_NAME} (GCP projeto ${GCP_PROJECT_ID}) aplicado."
  CONFIGURED=$((CONFIGURED + 1))
fi

if [ "$CONFIGURED" -eq 0 ]; then
  echo "Nenhuma credencial real encontrada no ambiente/.env."
  echo "Defina AWS_REAL_ACCESS_KEY_ID + AWS_REAL_SECRET_ACCESS_KEY e/ou GCP_PROJECT_ID + GCP_CREDENTIALS_FILE."
fi
