# ADR-002: Argo CD Multi-Repo via `ApplicationSet` (Matrix `scmProvider` + `git`)

- **Status:** Aceito
- **Data:** 2026-12-24

## Contexto
Cada equipe mantém seus próprios repositórios de serviço na organização `Platform-Engineering-Project`. Cadastrar manualmente cada repositório no Argo CD cria gargalo operacional e desacopla o código da infraestrutura do serviço.

## Decisão
Usar um único `ApplicationSet` (`k8s/argocd/applicationset-infra.yaml`) com gerador `matrix`:
- `scmProvider` (GitHub HTTPS com `pathsExist: [crossplane/resources]`, re-sync a cada 60s).
- `git` directories (`crossplane/resources/*`), criando automaticamente uma `Application` por `(repositório, namespace)` com `prune: true`, `selfHeal: true` e `CreateNamespace=true`.
- Restringir o `AppProject/idp-infra` a apenas `idp.rodevops.io/*` e bloquear namespaces da plataforma (`kube-*`, `argocd`, `crossplane-system`, `kyverno`, `floci`, `gcp-emulator`, `idp-network`, `backstage`).

## Consequências
- Qualquer novo repositório ou novo ambiente (`{serviço}-dev`, `{serviço}-staging`, `{serviço}-prod`) é descoberto automaticamente sem intervenção manual.
- Devs nunca conseguem aplicar RBAC, CRDs ou recursos de sistema via seus repositórios.
