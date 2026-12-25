# Runbook: Migração de Emuladores Locais para AWS e GCP Reais

A arquitetura desacopla completamente o contrato dos desenvolvedores (`StorageBucket`, `RelationalDatabase`) do destino cloud real.

## 1. Bootstrap em cluster EKS / GKE (sem emuladores)

```bash
# Configure AWS_REAL_ACCESS_KEY_ID/AWS_REAL_SECRET_ACCESS_KEY e/ou
# GCP_PROJECT_ID/GCP_CREDENTIALS_FILE em .env (nunca commite!)
bash scripts/bootstrap-cluster.sh --mode cloud
```

Ou, em um cluster já em execução:

```bash
bash scripts/crossplane-cloud-auth.sh --target-default
```

> No GCP real, garanta que o `Provider/provider-gcp-sql` foi aplicado **sem** `runtimeConfigRef: gcp-sql-emulator-runtime` (feito automaticamente pelo `--mode cloud`).

## 2. Apontar para VPCs já existentes (Landing Zone de Produção)

Se sua conta AWS/GCP já possui VPCs gerenciadas via Terraform/Landing Zone corporativa:

1. **AWS:** aplique um `EnvironmentConfig` (`idp-network-aws-sa-east-1`) com seu `vpcId`, `dbSubnetGroupName` e `allowedAppCidrs` (sem `k8sDatabaseTargetNamespace`):
   ```yaml
   apiVersion: apiextensions.crossplane.io/v1beta1
   kind: EnvironmentConfig
   metadata:
     name: idp-network-aws-sa-east-1
     labels:
       idp.rodevops.io/scope: database-network
       idp.rodevops.io/provider: aws-rds
       idp.rodevops.io/region: sa-east-1
   data:
     vpcId: "vpc-0123456789abcdef0"
     vpcCidr: "10.50.0.0/16"
     dbSubnetGroupName: "corp-prod-db-subnets"
     allowedAppCidrs:
       - "10.50.10.0/24"
       - "10.50.11.0/24"
   ```
2. **GCP:** edite `crossplane/network/env-gcp-cloudsql.yaml` com o self-link real da VPC (`projects/<SEU-PROJETO>/global/networks/<SUA-VPC>`) e remova `k8sDatabaseTarget*`.

## 3. Ativar GitOps da Plataforma (App-of-Apps)

```bash
kubectl apply -f k8s/argocd/project-idp-platform.yaml
kubectl apply -f k8s/argocd/platform-app-of-apps.yaml
```
