#!/usr/bin/env bash
# Uso: eval "$(scripts/k8s-env.sh)"   (exporta K8S_URL e K8S_SA_TOKEN para o Backstage)
set -euo pipefail
CTX="${1:-kind-platform}"
url=$(kubectl --context "$CTX" config view --minify --context "$CTX" -o jsonpath='{.clusters[0].cluster.server}')
token=$(kubectl --context "$CTX" -n backstage get secret backstage-reader-token -o jsonpath='{.data.token}' | base64 -d)
echo "export K8S_URL='$url'"
echo "export K8S_SA_TOKEN='$token'"
