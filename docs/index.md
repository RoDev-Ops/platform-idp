# Internal Developer Platform (IdP)

Bem-vindo à documentação viva (**TechDocs**) da Internal Developer Platform construída com **Backstage**, **GitHub (PR Guard / `validator-bot`)**, **Argo CD**, **Crossplane v2** e **Kyverno 1.20**.

## O que a plataforma oferece em Self-Service

- **Golden Paths de Aplicações (`idp-templates`):** Next.js (TypeScript), Python (FastAPI), Golang (Gin) e Java 21 (Spring Boot 3), todos com `/health`, `/ready` (`DATABASE_URL`), logs JSON estruturados + tracing **OpenTelemetry** (OTLP/HTTP), `Dockerfile` multi-stage não-root, CI/CD + Trivy e **TechDocs nativo**.
- **Infraestrutura Self-Service via Pull Request:**
  - **Storage Buckets** (`StorageBucket` — AWS S3 com AES-256 e bloqueio de acesso público).
  - **Bancos de Dados Relacionais Multi-Cloud** (`RelationalDatabase` — AWS RDS ou Google Cloud SQL, PostgreSQL/MySQL, com Secret `DATABASE_URL` e isolamento automático de rede).
- **Ambientes Isolados (`dev` / `staging` / `prod`):** namespaces `{serviço}-{ambiente}` com compliance progressiva aplicada pelo Kyverno (`*-prod` exige HA, Deletion Protection, backup ≥ 7 dias, disco ≥ 50 GiB, região Brasil LGPD e bloqueia acesso público).
- **Governança e Operação:** RBAC por time no Backstage (`IdpPermissionPolicy`), notificações em tempo real aos `Platform Admins` para revisão de PRs de criação e exclusão, e painel **Kubernetes** (`/kubernetes`) integrado.

## Começando rápido

1. Suba ou valide o cluster local: `bash scripts/bootstrap-cluster.sh --mode local` (ou `yarn bootstrap:local`).
2. Inicie o Backstage: `yarn dev` e acesse `http://localhost:3000`.
3. Solicite serviços ou recursos em **Create**, acompanhe em **Infraestrutura** (`/infra`) e inspecione workloads em **Kubernetes** (`/kubernetes`).
