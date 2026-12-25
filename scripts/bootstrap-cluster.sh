#!/usr/bin/env bash
# Bootstrap idempotente e reproduzível da Internal Developer Platform.
# Suporta:
#   --mode local  (padrão): Kind + Crossplane + MRAP curado + Kyverno + Argo CD + Floci + gcp-sql-emulator
#   --mode cloud          : EKS/GKE/cluster real sem emuladores locais (usa scripts/crossplane-cloud-auth.sh)
#
# Opções adicionais:
#   --skip-helm           : pula a instalação Helm (assume Crossplane/Kyverno/Argo CD já instalados)
#   --enable-app-of-apps  : aplica também k8s/argocd/platform-app-of-apps.yaml
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

MODE="local"
SKIP_HELM=0
ENABLE_APP_OF_APPS=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --mode)
      MODE="${2:-}"
      shift 2
      ;;
    --skip-helm)
      SKIP_HELM=1
      shift
      ;;
    --enable-app-of-apps)
      ENABLE_APP_OF_APPS=1
      shift
      ;;
    -h|--help)
      sed -n '2,12p' "$0"
      exit 0
      ;;
    *)
      echo "Opção desconhecida: $1" >&2
      exit 1
      ;;
  esac
done

if [ "$MODE" != "local" ] && [ "$MODE" != "cloud" ]; then
  echo "ERRO: --mode deve ser 'local' ou 'cloud' (recebido: '$MODE')." >&2
  exit 1
fi

log() {
  printf '\n\033[1;34m==> %s\033[0m\n' "$1"
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "ERRO: comando obrigatório '$1' não encontrado no PATH." >&2
    exit 1
  fi
}

require_cmd kubectl
if [ "$SKIP_HELM" -eq 0 ]; then
  require_cmd helm
fi

echo "Contexto Kubernetes atual: $(kubectl config current-context)"
echo "Modo de bootstrap: ${MODE}"

# ----------------------------------------------------------------------------
# 1. Core Helm Charts (Crossplane 2.5.0, Kyverno 1.20 / chart 3.10.0, Argo CD)
# ----------------------------------------------------------------------------
if [ "$SKIP_HELM" -eq 0 ]; then
  log "1/8 Verificando releases Helm (Crossplane, Kyverno, Argo CD)"

  if ! helm -n crossplane-system status crossplane >/dev/null 2>&1; then
    helm repo add crossplane-stable https://charts.crossplane.io/stable >/dev/null 2>&1 || true
    helm repo update crossplane-stable >/dev/null
    helm upgrade --install crossplane crossplane-stable/crossplane \
      --namespace crossplane-system --create-namespace \
      --version 2.5.0 --wait --timeout 5m
  else
    echo "OK: Crossplane já instalado em crossplane-system."
  fi

  if ! helm -n kyverno status kyverno >/dev/null 2>&1; then
    helm repo add kyverno https://kyverno.github.io/kyverno/ >/dev/null 2>&1 || true
    helm repo update kyverno >/dev/null
    helm upgrade --install kyverno kyverno/kyverno \
      --namespace kyverno --create-namespace \
      --version 3.10.0 --wait --timeout 5m
  else
    echo "OK: Kyverno já instalado em kyverno."
  fi

  if ! helm -n argocd status argocd >/dev/null 2>&1; then
    helm repo add argo https://argoproj.github.io/argo-helm >/dev/null 2>&1 || true
    helm repo update argo >/dev/null
    helm upgrade --install argocd argo/argo-cd \
      --namespace argocd --create-namespace \
      --version 10.20.12 --wait --timeout 5m
  else
    echo "OK: Argo CD já instalado em argocd."
  fi
else
  log "1/8 Pulando verificação Helm (--skip-helm)"
fi

# ----------------------------------------------------------------------------
# 2. MRAP Curado (ANTES dos providers para evitar explosão de CRDs EC2!)
# ----------------------------------------------------------------------------
log "2/8 Aplicando ManagedResourceActivationPolicy curada (Crossplane v2)"
kubectl wait --for=condition=Established crd/managedresourceactivationpolicies.apiextensions.crossplane.io --timeout=90s
kubectl apply -f "${ROOT_DIR}/crossplane/cloud/mrap-idp.yaml"

# ----------------------------------------------------------------------------
# 3. Crossplane Functions & Providers
# ----------------------------------------------------------------------------
log "3/8 Instalando Functions e Providers Crossplane"
cat <<'EOF' | kubectl apply -f -
apiVersion: pkg.crossplane.io/v1
kind: Function
metadata:
  name: function-go-templating
spec:
  package: xpkg.crossplane.io/crossplane-contrib/function-go-templating:v0.11.0
---
apiVersion: pkg.crossplane.io/v1
kind: Function
metadata:
  name: function-auto-ready
spec:
  package: xpkg.crossplane.io/crossplane-contrib/function-auto-ready:v0.5.0
---
apiVersion: pkg.crossplane.io/v1
kind: Provider
metadata:
  name: provider-kubernetes
spec:
  package: xpkg.crossplane.io/crossplane-contrib/provider-kubernetes:v1.2.0
EOF

kubectl apply \
  -f "${ROOT_DIR}/crossplane/cloud/function-environment-configs.yaml" \
  -f "${ROOT_DIR}/crossplane/floci/provider-aws-s3.yaml" \
  -f "${ROOT_DIR}/crossplane/cloud/provider-aws-rds.yaml" \
  -f "${ROOT_DIR}/crossplane/cloud/provider-aws-ec2.yaml"

if [ "$MODE" = "local" ]; then
  kubectl apply -f "${ROOT_DIR}/crossplane/cloud/provider-gcp-sql.yaml"
else
  cat <<'EOF' | kubectl apply -f -
apiVersion: pkg.crossplane.io/v1
kind: Provider
metadata:
  name: provider-gcp-sql
spec:
  package: xpkg.crossplane.io/crossplane-contrib/provider-gcp-sql:v3.2.0
EOF
fi

echo "Aguardando Functions e Providers ficarem Healthy..."
kubectl wait --for=condition=Healthy \
  function.pkg.crossplane.io/function-go-templating \
  function.pkg.crossplane.io/function-auto-ready \
  function.pkg.crossplane.io/function-environment-configs \
  --timeout=180s

kubectl wait --for=condition=Healthy \
  provider.pkg.crossplane.io/provider-kubernetes \
  provider.pkg.crossplane.io/provider-aws-s3 \
  provider.pkg.crossplane.io/provider-aws-rds \
  provider.pkg.crossplane.io/provider-aws-ec2 \
  provider.pkg.crossplane.io/provider-gcp-sql \
  --timeout=240s

# Concede permissão ao provider-kubernetes para gerenciar Secrets, NetworkPolicies e EnvironmentConfigs
PK_SA=$(kubectl -n crossplane-system get sa -o name | grep 'provider-kubernetes-' | head -n 1 | cut -d/ -f2 || true)
if [ -n "$PK_SA" ]; then
  cat <<EOF | kubectl apply -f -
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: provider-kubernetes-admin
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: cluster-admin
subjects:
  - kind: ServiceAccount
    name: ${PK_SA}
    namespace: crossplane-system
EOF
fi

# ----------------------------------------------------------------------------
# 4. Emuladores locais (somente --mode local) e ProviderConfigs
# ----------------------------------------------------------------------------
log "4/8 Configurando ProviderConfigs e emuladores (modo: ${MODE})"
kubectl apply -f "${ROOT_DIR}/crossplane/storage-bucket/provider-config-kubernetes.yaml"

if [ "$MODE" = "local" ]; then
  kubectl apply -f "${ROOT_DIR}/k8s/floci/floci.yaml"
  if command -v docker >/dev/null 2>&1 && command -v kind >/dev/null 2>&1; then
    CLUSTER_NAME=$(kubectl config current-context | sed 's/^kind-//')
    if kind get clusters 2>/dev/null | grep -qx "$CLUSTER_NAME"; then
      if ! docker image inspect idp/gcp-sql-emulator:local >/dev/null 2>&1; then
        docker build -t idp/gcp-sql-emulator:local "${ROOT_DIR}/k8s/gcp-emulator"
      fi
      kind load docker-image idp/gcp-sql-emulator:local --name "$CLUSTER_NAME" >/dev/null 2>&1 || true
    fi
  fi
  kubectl apply -f "${ROOT_DIR}/k8s/gcp-emulator/gcp-emulator.yaml"
  kubectl -n floci rollout status deploy/floci deploy/floci-ui --timeout=180s
  kubectl -n gcp-emulator rollout status deploy/gcp-sql-emulator --timeout=120s

  kubectl apply \
    -f "${ROOT_DIR}/crossplane/floci/provider-config-floci.yaml" \
    -f "${ROOT_DIR}/crossplane/cloud/provider-config-gcp-emulator.yaml"
else
  bash "${ROOT_DIR}/scripts/crossplane-cloud-auth.sh" --target-default
fi

# ----------------------------------------------------------------------------
# 5. XRDs, Compositions e Landing Zone de Rede
# ----------------------------------------------------------------------------
log "5/8 Aplicando XRDs, Compositions e Landing Zones de rede"
kubectl apply \
  -f "${ROOT_DIR}/crossplane/storage-bucket/definition.yaml" \
  -f "${ROOT_DIR}/crossplane/storage-bucket/composition.yaml" \
  -f "${ROOT_DIR}/crossplane/storage-bucket/composition-aws.yaml" \
  -f "${ROOT_DIR}/crossplane/relational-database/definition.yaml" \
  -f "${ROOT_DIR}/crossplane/relational-database/composition-aws-rds.yaml" \
  -f "${ROOT_DIR}/crossplane/relational-database/composition-gcp-cloudsql.yaml" \
  -f "${ROOT_DIR}/crossplane/network/definition.yaml" \
  -f "${ROOT_DIR}/crossplane/network/composition-aws-network.yaml" \
  -f "${ROOT_DIR}/crossplane/network/env-gcp-cloudsql.yaml"

kubectl wait --for=condition=Established \
  crd/storagebuckets.idp.rodevops.io \
  crd/relationaldatabases.idp.rodevops.io \
  crd/networklandingzones.idp.rodevops.io \
  --timeout=90s

if [ "$MODE" = "local" ]; then
  kubectl apply -f "${ROOT_DIR}/crossplane/network/landing-zones-aws.yaml"
  kubectl -n idp-network wait --for=condition=Ready networklandingzones.idp.rodevops.io --all --timeout=180s
else
  echo "Modo cloud: aplique seus EnvironmentConfigs de VPC existentes ou crossplane/network/landing-zones-aws.yaml."
fi

# ----------------------------------------------------------------------------
# 6. Guardrails Kyverno 1.20 (10 ValidatingPolicy CEL)
# ----------------------------------------------------------------------------
log "6/8 Aplicando RBAC e guardrails Kyverno (policies/)"
kubectl apply -k "${ROOT_DIR}/policies"
kubectl wait --for=jsonpath='{.status.conditionStatus.ready}'=true validatingpolicies.policies.kyverno.io --all --timeout=90s

# ----------------------------------------------------------------------------
# 7. RBAC Backstage + Argo CD Projects e ApplicationSet multi-repo
# ----------------------------------------------------------------------------
log "7/8 Aplicando RBAC do Backstage e configurações Argo CD"
kubectl apply \
  -f "${ROOT_DIR}/k8s/backstage-reader.yaml" \
  -f "${ROOT_DIR}/k8s/argocd/project-idp-infra.yaml" \
  -f "${ROOT_DIR}/k8s/argocd/project-idp-platform.yaml" \
  -f "${ROOT_DIR}/k8s/argocd/applicationset-infra.yaml"

if [ "$ENABLE_APP_OF_APPS" -eq 1 ]; then
  kubectl apply -f "${ROOT_DIR}/k8s/argocd/platform-app-of-apps.yaml"
fi

if [ -f "${ROOT_DIR}/.env" ]; then
  bash "${ROOT_DIR}/scripts/argocd-github-auth.sh" || true
else
  echo "Aviso: .env não encontrado; rode scripts/argocd-github-auth.sh após configurá-lo."
fi

# ----------------------------------------------------------------------------
# 8. Verificação final
# ----------------------------------------------------------------------------
log "8/8 Executando verificação de saúde da plataforma"
bash "${ROOT_DIR}/scripts/verify-cluster.sh" --mode "$MODE"
