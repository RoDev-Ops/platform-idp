# Arquitetura da Plataforma

## Fluxo Ponta a Ponta

```text
Desenvolvedor no Backstage (GitHub OAuth restrito à org + RBAC por time)
  │
  ├─ 1. Create → Software Template (App, StorageBucket, RelationalDatabase ou System)
  │     └─ Abre Pull Request no repo do projeto (token OAuth do próprio dev)
  │        + notifica Platform Admins (group:default/platform-admins)
  │
  ├─ 2. Shift-Left no PR (RoDev-Ops/validator-bot)
  │     └─ Valida YAML Crossplane, nome global S3, regras RelationalDatabase (*-prod) e Kyverno
  │
  ├─ 3. Merge → Argo CD (ApplicationSet multi-repo `idp-infra-resources`)
  │     └─ Descobre `crossplane/resources/<namespace>/` em qualquer repo da org
  │        e aplica apenas APIs `idp.rodevops.io/*` (AppProject `idp-infra`)
  │
  ├─ 4. Guardrails em Runtime (Kyverno 1.20 — 10 ValidatingPolicies CEL)
  │     └─ Governança, LGPD em *-prod, bloqueio de acesso público, bloqueio de bypass direto
  │        e bloqueio de Security Groups abertos (0.0.0.0/0 na porta 5432/3306)
  │
  ├─ 5. Provisionamento & Rede (Crossplane v2 + EnvironmentConfigs)
  │     ├─ Landing Zone (`idp-network`): VPCs não sobrepostas + subnets privadas + DB Subnet Groups
  │     ├─ AWS RDS: Security Group dedicado + regra restrita ao CIDR das apps + NetworkPolicy + Secret
  │     └─ GCP Cloud SQL: privateNetwork + allocatedIpRange + ENCRYPTED_ONLY + NetworkPolicy + Secret
  │
  └─ 6. Observabilidade & Ciclo de Vida no Backstage
        ├─ Catálogo + Grafo + TechDocs (/docs)
        ├─ Tela Infraestrutura (/infra): filtros por tipo/ambiente + exclusão PR-only com RBAC
        └─ Tela Kubernetes (/kubernetes): Pods, Deployments, alertas e logs ao vivo
```

## Separação de Responsabilidades (Control Plane vs. Workloads)

| Camada | AppProject Argo CD | Dono | O que gerencia |
| --- | --- | --- | --- |
| **Plataforma** | `idp-platform` | `platform-admins` | XRDs, Compositions, Landing Zones (`idp-network`), Policies Kyverno, RBAC |
| **Aplicações / Infra Self-Service** | `idp-infra` | Times de produto | `StorageBucket`, `RelationalDatabase` nos namespaces `{serviço}-{ambiente}` |
