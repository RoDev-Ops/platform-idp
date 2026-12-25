# Runbook: Troubleshooting

## 1. Login no Backstage falha com `unable to resolve user identity`
- **Causa provável 1:** backend iniciado sem `K8S_URL`/`K8S_SA_TOKEN` (versões antigas) ou `GITHUB_TOKEN` sem escopos `read:org` / `read:user`.
- **Solução:** inicie sempre via `yarn dev` (usa `scripts/start-dev.sh`, que carrega `.env` e `scripts/k8s-env.sh` automaticamente) e confirme se `user:default/<seu-login>` foi importado pelo `githubOrg` provider.

## 2. Erro `404 Not Found` ao abrir PR em repositório privado da org
- **Causa:** sessão OAuth antiga sem o escopo `repo` ou OAuth App não autorizada na organização GitHub.
- **Solução:** faça logout e login novamente no Backstage (os escopos `repo`, `read:org` e `workflow` já estão configurados em `app-config.yaml`) e confirme em **GitHub → Authorized OAuth Apps** que a org `Platform-Engineering-Project` tem **Grant** ativo.

## 3. Banco RDS criado, mas Floci UI exibe *"No DB instances yet"*
- **Causa:** o AWS RDS é regional. O Floci UI abre em `sa-east-1`, enquanto o banco pode ter sido criado em `us-east-1` ou `us-west-2`.
- **Solução:** altere o seletor de região no topo do Floci UI (`http://<NODE_IP>:30500`) para a mesma região de `spec.region`.

## 4. `kubectl get all -n <namespace>` não mostra o `StorageBucket` ou `RelationalDatabase`
- **Causa:** `kubectl get all` exibe apenas workloads core (`Pod`, `Service`, `Deployment`) e omite CRDs do Crossplane, `NetworkPolicy` e `Secret`.
- **Solução:**
  ```bash
  kubectl -n <namespace> get relationaldatabases,storagebuckets,instances.rds.aws.m.upbound.io,securitygroups.ec2.aws.m.upbound.io,networkpolicies,secrets
  ```

## 5. PR ou `kubectl apply` bloqueado pelo Kyverno em `*-prod`
- Em namespaces terminados em `-prod`, verifique os requisitos obrigatórios:
  - **StorageBucket:** `region: sa-east-1`, `versioning: true`, `publicAccess: false`.
  - **RelationalDatabase:** `highAvailability: true`, `deletionProtection: true`, `backupRetentionDays >= 7`, `storageGb >= 50`, `publicAccess: false`, `region: sa-east-1` (AWS) ou `southamerica-east1` (GCP).
