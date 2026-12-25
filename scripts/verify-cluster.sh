#!/usr/bin/env bash
# Smoke check completo da plataforma no cluster Kubernetes atual.
set -euo pipefail

MODE="local"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --mode)
      MODE="${2:-local}"
      shift 2
      ;;
    *)
      shift
      ;;
  esac
done

FAIL=0
pass() { printf '\033[0;32m[PASS]\033[0m %s\n' "$1"; }
fail() { printf '\033[0;31m[FAIL]\033[0m %s\n' "$1"; FAIL=1; }

echo "=== Verificação da Plataforma IdP (contexto: $(kubectl config current-context), modo: ${MODE}) ==="

# 1. Crossplane Functions & Providers
for fn in function-go-templating function-auto-ready function-environment-configs; do
  st=$(kubectl get function.pkg.crossplane.io "$fn" -o jsonpath='{.status.conditions[?(@.type=="Healthy")].status}' 2>/dev/null || echo "")
  if [ "$st" = "True" ]; then pass "Function ${fn} Healthy"; else fail "Function ${fn} não está Healthy (${st:-ausente})"; fi
done

for pr in provider-kubernetes provider-aws-s3 provider-aws-rds provider-aws-ec2 provider-gcp-sql; do
  st=$(kubectl get provider.pkg.crossplane.io "$pr" -o jsonpath='{.status.conditions[?(@.type=="Healthy")].status}' 2>/dev/null || echo "")
  if [ "$st" = "True" ]; then pass "Provider ${pr} Healthy"; else fail "Provider ${pr} não está Healthy (${st:-ausente})"; fi
done

# 2. XRDs & MRAP
for crd in storagebuckets.idp.rodevops.io relationaldatabases.idp.rodevops.io networklandingzones.idp.rodevops.io; do
  if kubectl get crd "$crd" >/dev/null 2>&1; then pass "CRD ${crd} presente"; else fail "CRD ${crd} ausente"; fi
done

MRAP_ITEMS=$(kubectl get mrap default -o jsonpath='{.spec.activate}' 2>/dev/null || echo "")
if echo "$MRAP_ITEMS" | grep -q 'vpcs.ec2.aws.m.upbound.io' && ! echo "$MRAP_ITEMS" | grep -q '"\*"'; then
  pass "MRAP default curado (sem wildcard '*')"
else
  fail "MRAP default ausente ou ainda usando wildcard '*'"
fi

# 3. EnvironmentConfigs & Landing Zones
ENV_COUNT=$(kubectl get environmentconfigs -l idp.rodevops.io/scope=database-network --no-headers 2>/dev/null | wc -l)
if [ "$ENV_COUNT" -ge 5 ]; then
  pass "EnvironmentConfigs de rede publicados (${ENV_COUNT})"
else
  fail "Esperado >= 5 EnvironmentConfigs de rede, encontrado ${ENV_COUNT}"
fi

if [ "$MODE" = "local" ]; then
  LZ_READY=$(kubectl -n idp-network get networklandingzones -o jsonpath='{range .items[*]}{.metadata.name}={.status.conditions[?(@.type=="Ready")].status}{"\n"}{end}' 2>/dev/null | grep -c '=True$' || true)
  if [ "$LZ_READY" -ge 3 ]; then
    pass "NetworkLandingZones AWS Ready (${LZ_READY}/3)"
  else
    fail "NetworkLandingZones AWS Ready insuficientes (${LZ_READY}/3)"
  fi
fi

# 4. Kyverno ValidatingPolicies (10 policies)
VPOL_TOTAL=$(kubectl get validatingpolicies --no-headers 2>/dev/null | wc -l)
VPOL_READY=$(kubectl get validatingpolicies -o jsonpath='{range .items[*]}{.status.conditionStatus.ready}{"\n"}{end}' 2>/dev/null | grep -c '^true$' || true)
if [ "$VPOL_TOTAL" -ge 10 ] && [ "$VPOL_READY" -eq "$VPOL_TOTAL" ]; then
  pass "Kyverno ValidatingPolicies (${VPOL_READY}/${VPOL_TOTAL} READY)"
else
  fail "Kyverno ValidatingPolicies incompletas (${VPOL_READY}/${VPOL_TOTAL} READY)"
fi

# 5. Argo CD Projects & ApplicationSet
for proj in idp-infra idp-platform; do
  if kubectl -n argocd get appproject "$proj" >/dev/null 2>&1; then
    pass "Argo CD AppProject/${proj} presente"
  else
    fail "Argo CD AppProject/${proj} ausente"
  fi
done
if kubectl -n argocd get applicationset idp-infra-resources >/dev/null 2>&1; then
  pass "Argo CD ApplicationSet/idp-infra-resources presente"
else
  fail "Argo CD ApplicationSet/idp-infra-resources ausente"
fi

# 6. Backstage RBAC
if kubectl -n backstage get sa backstage-reader >/dev/null 2>&1 && kubectl get clusterrole backstage-reader >/dev/null 2>&1; then
  pass "RBAC backstage-reader configurado"
else
  fail "RBAC backstage-reader ausente"
fi

# 7. Emuladores locais (modo local)
if [ "$MODE" = "local" ]; then
  for pair in "floci:floci" "floci:floci-ui" "gcp-emulator:gcp-sql-emulator"; do
    ns="${pair%%:*}"
    dep="${pair##*:}"
    avail=$(kubectl -n "$ns" get deploy "$dep" -o jsonpath='{.status.availableReplicas}' 2>/dev/null || echo "0")
    if [ "${avail:-0}" -ge 1 ]; then
      pass "Emulador ${ns}/${dep} disponível (${avail} réplica)"
    else
      fail "Emulador ${ns}/${dep} indisponível"
    fi
  done
fi

if [ "$FAIL" -ne 0 ]; then
  echo "RESULTADO: FALHA — verifique os itens marcados com [FAIL]." >&2
  exit 1
fi
echo "RESULTADO: 100% SAUDÁVEL!"
