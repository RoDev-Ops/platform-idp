# Runbook: Bootstrap e Emuladores Locais

## Subir toda a plataforma do zero (Kind local)

```bash
cd backstage-idp
bash scripts/bootstrap-cluster.sh --mode local
# ou: yarn bootstrap:local
```

O script é **idempotente** e executa na ordem segura:
1. Instala Crossplane `2.5.0`, Kyverno `3.10.0` (1.20) e Argo CD `10.20.12` via Helm (se ausentes).
2. Aplica a `ManagedResourceActivationPolicy` curada **antes** dos providers.
3. Instala Functions (`go-templating`, `auto-ready`, `environment-configs`) e Providers (`kubernetes`, `aws-s3`, `aws-rds`, `aws-ec2`, `gcp-sql`).
4. Sobe **Floci** (S3 + RDS DinD + EC2) e **gcp-sql-emulator** + `ClusterProviderConfig`s locais.
5. Aplica XRDs, Compositions, Landing Zones (`idp-network`), 10 policies Kyverno, RBAC `backstage-reader` e Argo CD.
6. Executa `scripts/verify-cluster.sh --mode local`.

## Portas e Interfaces Locais

```bash
NODE_IP=$(kubectl get nodes -o jsonpath='{.items[0].status.addresses[?(@.type=="InternalIP")].address}')
echo "Floci UI (S3 + RDS + EC2):  http://${NODE_IP}:30500"
echo "Floci AWS API:              http://${NODE_IP}:30566"
echo "GCP Cloud SQL Emulator UI:  http://${NODE_IP}:30510"
```

> **Dica Floci UI:** o RDS é regional (`DescribeDBInstances`). O Floci UI inicia em `sa-east-1`; se provisionou um banco em `us-east-1` ou `us-west-2`, troque a região no seletor do topo da tela.

## Verificação rápida de saúde

```bash
yarn verify:cluster
```
