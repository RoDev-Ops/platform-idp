# Internal Developer Platform (IdP) — Backstage + GitOps + Crossplane + Kyverno + Floci

Plataforma interna de desenvolvedor (*Self-Service IdP*) construída com **Backstage**, **GitHub (PR Guard / `validator-bot`)**, **Argo CD**, **Crossplane v2**, **Kyverno 1.20** e **Floci** (emulador AWS S3 local) sobre Kubernetes (`kind-platform`).

O objetivo é permitir que desenvolvedores com acesso aos seus próprios repositórios na organização **`Platform-Engineering-Project`** solicitem, visualizem no grafo do catálogo, inspecionem no cluster e removam recursos de infraestrutura (como buckets S3 e futuros recursos `idp.rodevops.io`) de forma padronizada, auditável e segura.

---

## Arquitetura Ponta a Ponta

```text
Dev no Backstage (OAuth GitHub restrito à org)
  │
  ├─ 1. Create → Software Template (Storage Bucket)
  │     └─ Abre PR no repo existente do projeto (usando o OAuth do próprio dev) com:
  │          • crossplane/resources/<namespace>/storage-buckets/<nome>/storage-bucket.yaml
  │          • catalog/resources/<namespace>/<nome>/catalog-info.yaml (kind: Resource)
  │
  ├─ 2. Shift-Left no PR (GitHub Actions — RoDev-Ops/validator-bot@v1)
  │     └─ Valida YAML Crossplane, disponibilidade global do nome no S3 e testes Kyverno
  │
  ├─ 3. Merge na branch padrão → Argo CD (ApplicationSet multi-repo)
  │     └─ Descobre crossplane/resources/<namespace>/ em qualquer repo da org,
  │        cria o namespace (se não existir) e aplica apenas APIs idp.rodevops.io/*
  │
  ├─ 4. Guardrails em Runtime (Kyverno 1.20 — ValidatingPolicy CEL)
  │     └─ Bloqueia bucket público sem aprovação, exige compliance em *-prod,
  │        valida governança/nome S3 e impede criação direta de Bucket AWS sem XR
  │
  ├─ 5. Provisionamento (Crossplane v2 + provider-aws-s3 v2.11.0 → Floci S3 / AWS)
  │     └─ Cria Bucket S3 real + Criptografia AES256 + PublicAccessBlock + Versioning/Policy
  │
  └─ 6. Observabilidade e Ciclo de Vida no Backstage
        ├─ Catálogo + Grafo (Owner → Resource ← Component / System)
        ├─ Aba Kubernetes (StorageBucket XR + Bucket S3 ao vivo)
        └─ Tela Infraestrutura (/infra): recursos agrupados por tipo + Exclusão GitOps
             └─ Remove XR + catalog-info.yaml via PR (ou commit direto) → Argo CD prune
```

---

## Estrutura do Repositório

```text
.
├── app-config.yaml                         # Configuração do Backstage (Auth GitHub, Catálogo, K8s)
├── packages/app/src/modules/
│   ├── auth/                               # Login exclusivo via GitHub OAuth (sem guest)
│   ├── home/                               # Página inicial customizada
│   ├── infra/                              # Tela /infra agrupada por tipo + exclusão GitOps
│   ├── k8s-dashboard/                      # Tela /kubernetes (Pods, Deployments, alertas e logs)
│   ├── nav/                                # Menu lateral (Home, Catálogo, Infraestrutura, Kubernetes, Create)
│   ├── scaffolder/                         # Campo customizado ProjectRepoPicker (dropdown de projetos reais)
│   └── theme/                              # Tema Dark Blue customizado (MUI + Backstage UI)
├── templates/storage-bucket/               # Cópia legada (fonte oficial centralizada em ../idp-templates)
├── crossplane/
│   ├── storage-bucket/
│   │   ├── definition.yaml                 # XRD v2 Namespaced (default: composition-aws)
│   │   ├── composition-aws.yaml            # Composition S3 real (provider-aws-s3 v2 / Floci / AWS)
│   │   ├── composition.yaml                # Composition mock em ConfigMap (referência/logs-app)
│   │   └── xr-example.yaml                 # Exemplo de XR
│   ├── relational-database/
│   │   ├── definition.yaml                 # XRD v2 Namespaced RelationalDatabase (aws-rds / gcp-cloudsql + status.network)
│   │   ├── composition-aws-rds.yaml        # Composition AWS RDS (EnvironmentConfig + SG dedicado + NetworkPolicy + Secret)
│   │   ├── composition-gcp-cloudsql.yaml   # Composition Google Cloud SQL (EnvironmentConfig + privateNetwork + NetworkPolicy + Secret)
│   │   └── examples/                       # XRs de exemplo (xr-aws-rds.yaml, xr-gcp-cloudsql.yaml)
│   ├── network/
│   │   ├── definition.yaml                 # XRD v2 NetworkLandingZone (VPC + Subnets privadas + DB Subnet Group)
│   │   ├── composition-aws-network.yaml    # Composition AWS Landing Zone (publica EnvironmentConfig automaticamente)
│   │   ├── landing-zones-aws.yaml          # Landing Zones AWS (sa-east-1, us-east-1, us-west-2 — CIDRs não sobrepostos)
│   │   └── env-gcp-cloudsql.yaml           # EnvironmentConfigs GCP Cloud SQL (southamerica-east1, us-central1)
│   ├── cloud/
│   │   ├── mrap-idp.yaml                   # ManagedResourceActivationPolicy curada (ativa apenas os CRDs usados no IdP)
│   │   ├── function-environment-configs.yaml # Function Crossplane para injeção automática de EnvironmentConfigs
│   │   ├── provider-aws-ec2.yaml           # Provider Upjet AWS EC2 v2.11.0 (VPC, Subnets, Security Groups)
│   │   ├── provider-aws-rds.yaml           # Provider Upjet AWS RDS v2.11.0
│   │   ├── provider-gcp-sql.yaml           # Provider Upjet GCP SQL v3.2.0 + DeploymentRuntimeConfig local
│   │   └── provider-config-gcp-emulator.yaml # ClusterProviderConfig/gcp-default para emulador local
│   └── floci/
│       ├── provider-aws-s3.yaml            # Provider Upjet AWS S3 v2.11.0
│       └── provider-config-floci.yaml      # Secret + ClusterProviderConfig apontando S3/RDS/EC2 para Floci
├── policies/                               # Guardrails Kyverno 1.20 (10 ValidatingPolicy CEL)
│   ├── kustomization.yaml                  # Aplica RBAC + todas as 10 policies (kubectl apply -k)
│   ├── rbac-kyverno-idp.yaml               # ClusterRole agregada para PolicyReports dos CRDs
│   ├── deny-public-bucket-without-approval/
│   ├── require-prod-compliance/
│   ├── require-idp-governance/
│   ├── validate-s3-bucket-naming/
│   ├── deny-direct-aws-buckets/
│   ├── deny-public-database-without-approval/
│   ├── require-prod-database-compliance/
│   ├── validate-database-provider-region/
│   ├── deny-direct-cloud-databases/
│   └── deny-open-db-security-group/
├── k8s/
│   ├── backstage-reader.yaml               # ServiceAccount/RBAC somente-leitura para o Backstage
│   ├── backstage/                          # Deploy de produção do Backstage (Deployment, Service, Ingress, Postgres opcional, secret.example)
│   ├── argocd/
│   │   ├── project-idp-infra.yaml          # AppProject restrito para repos de devs (apenas idp.rodevops.io/*; bloqueia idp-network)
│   │   ├── project-idp-platform.yaml       # AppProject exclusivo do control plane da plataforma
│   │   ├── platform-app-of-apps.yaml       # GitOps App-of-Apps da plataforma (policies, Crossplane APIs, Landing Zones)
│   │   └── applicationset-infra.yaml       # ApplicationSet multi-repo (scmProvider + git)
│   ├── floci/
│   │   └── floci.yaml                      # Floci S3+RDS+EC2 (+ DinD :4566 / 30566) + Floci UI (:4500 / 30500)
│   └── gcp-emulator/
│       ├── app.py                          # Emulador Cloud SQL Admin API v1beta4 + Console Web UI
│       ├── Dockerfile
│       └── gcp-emulator.yaml               # Deployment + Service NodePort 30510 (namespace gcp-emulator)
├── docs/                                   # TechDocs oficial da plataforma (Arquitetura, 4 ADRs e 3 Runbooks)
├── mkdocs.yml                              # Configuração TechDocs (techdocs-core)
├── Makefile                                # Atalhos padronizados (bootstrap-local/cloud, verify, policies, dev, test, build-prod)
├── scripts/
│   ├── bootstrap-cluster.sh                # Bootstrap idempotente completo (--mode local | --mode cloud)
│   ├── verify-cluster.sh                   # Smoke checks de saúde e governança da plataforma (22 verificações)
│   ├── start-dev.sh                        # Wrapper de desenvolvimento (carrega .env + scripts/k8s-env.sh)
│   ├── k8s-env.sh                          # Exporta K8S_URL e K8S_SA_TOKEN para o Backstage
│   ├── argocd-github-auth.sh               # Cria Secrets GitHub do Argo CD a partir do .env
│   └── crossplane-cloud-auth.sh            # Configura credenciais reais AWS/GCP fora do Git
├── catalog/
│   ├── logs-app.yaml                       # Exemplo local de Resource no catálogo
│   └── platform-admins.yaml                # Grupo group:default/platform-admins (RBAC + notificações de PRs)
├── catalog-info.yaml                       # Entidade oficial platform-idp com TechDocs habilitado
└── .github/workflows/pr-guard.yml          # Workflow do validation-bot (RoDev-Ops/validator-bot@v1)
```

---

## Pré-requisitos e Como Rodar Localmente

- **Node 24** (`nvm use 24`) e **Yarn 4**
- Cluster local **`kind`** chamado `platform` (contexto `kind-platform`) com:
  - **Crossplane `2.5.0`** (`crossplane-system`)
  - **Kyverno `1.20.0`** (`kyverno`)
  - **Argo CD `3.6.6`** (`argocd`)
  - **Floci `2.7.0` + Floci UI** (`floci`)

### 1. Variáveis de ambiente (`.env`)

Crie um arquivo `.env` na raiz (ignorado pelo git) com:

```dotenv
# Organização GitHub dos projetos e membros autorizados
GITHUB_ORG=Platform-Engineering-Project

# GitHub OAuth App (homepage: http://localhost:3000 | callback: http://localhost:7007/api/auth/github/handler/frame)
AUTH_GITHUB_CLIENT_ID=...
AUTH_GITHUB_CLIENT_SECRET=...

# PAT (Classic) com escopos: repo, read:org, read:user, user:email
GITHUB_TOKEN=...
```

> **Importante:**
> - O escopo **`repo`** é obrigatório para que o **Argo CD** e o **Backstage** consigam listar e ler repositórios privados da org `Platform-Engineering-Project`.
> - Os escopos **`read:org`**, **`read:user`** e **`user:email`** são obrigatórios para o `catalog.providers.githubOrg` importar os usuários e permitir o login.
> - Se a organização tiver *OAuth App access restrictions*, autorize a OAuth App na org.

### 2. Subir o Backstage

```bash
nvm use 24
yarn install
yarn dev   # carrega automaticamente .env + scripts/k8s-env.sh (K8S_URL / K8S_SA_TOKEN) e inicia o Backstage
```

*(Ou manualmente: `set -a; source .env; set +a && eval "$(scripts/k8s-env.sh)" && yarn start`.)*

Acesse **`http://localhost:3000`**.

---

## Login com GitHub (Restrito à Org)

- **Frontend:** `packages/app/src/modules/auth/` substitui a tela `guest` pelo login com GitHub.
- **Backend:** `plugin-auth-backend-module-github-provider` com o resolver `usernameMatchingUserEntityName`.
- **Restrição à org:** `catalog.providers.githubOrg` importa os membros de `GITHUB_ORG` como entidades `User`; apenas membros importados conseguem autenticar.

---

## Self-Service (Golden Paths) e Tela de Infraestrutura no Backstage

### Repositório Central de Software Templates (`Platform-Engineering-Project/idp-templates`)
Todos os Software Templates da plataforma são versionados no monorepo irmão `../idp-templates` (`Platform-Engineering-Project/idp-templates`) e descobertos automaticamente pelo provider `catalog.providers.github.idpTemplates` (`/templates/*/template.yaml`):

| Template | Pasta (`idp-templates`) | Tipo | Destaques |
| --- | --- | --- | --- |
| **Next.js (React + TypeScript)** | `templates/nextjs-app` | `website` | Next.js 15 (`output: 'standalone'`), React 19, `pg`/`mysql2`, testes `node:test` + `tsx` |
| **Python + FastAPI** | `templates/python-fastapi` | `service` | Python 3.12, FastAPI, SQLAlchemy 2 (`psycopg`/`pymysql`), `pytest` + `ruff` |
| **Golang + Gin** | `templates/go-gin` | `service` | Go 1.25, *Standard Go Project Layout*, `pgx`/`go-sql-driver/mysql`, *graceful shutdown* |
| **Java 21 + Spring Boot 3** | `templates/java-spring` | `service` | Spring Boot 3.4, Maven, conversão automática de `DATABASE_URL` URI → HikariCP JDBC, MockMvc |
| **Storage Bucket (Crossplane)** | `templates/storage-bucket` | `infrastructure` | Aloca `StorageBucket` via PR em repositório existente com `ProjectRepoPicker` e notificação aos Platform Admins |
| **Relational Database (RDS / Cloud SQL)** | `templates/relational-database` | `infrastructure` | Aloca `RelationalDatabase` (PostgreSQL/MySQL na AWS RDS ou Google Cloud SQL) via PR com `ProjectRepoPicker`, Secret `DATABASE_URL` e notificação aos Platform Admins |
| **Novo System (Catálogo)** | `templates/system` | `governance` | Cadastra `kind: System` 100% self-service via PR em `idp-templates/catalog/systems/` com notificação aos Platform Admins |

#### Contrato Unificado das Aplicações (Preparado para Argo CD + Crossplane)
Cada aplicação criada pelos 4 templates nasce pronta para futuros deploys automatizados em **Kubernetes**, **AWS ECS** e **Google Cloud Run**:
- **Porta HTTP:** `PORT` (padrão `8080`, bind `0.0.0.0`).
- **Probes:** `GET /health` (liveness, sempre `200 OK`) e `GET /ready` (readiness, executa `SELECT 1` via `DATABASE_URL` com timeout de 2s → `200` ou `503`, ou `200` quando `database=none`).
- **Observabilidade (Logs & Traces):** logs estruturados em **JSON** (`stdout`) correlacionados automaticamente com `trace_id`/`span_id`, tracing distribuído **OpenTelemetry** (W3C `traceparent`, `X-Trace-Id`/`X-Request-Id`, spans HTTP e `db.healthcheck`, exportação **OTLP/HTTP** via `OTEL_EXPORTER_OTLP_ENDPOINT`) e perfil local `observability` (Jaeger) no `docker-compose.yml`.
- **Container & Dev Local:** `Dockerfile` multi-stage não-root com `HEALTHCHECK`, `.dockerignore`, `.env.example` e `docker-compose.yml`.
- **Metadados, CI/CD & Governança:** `catalog-info.yaml` (`idp.rodevops.io/stack`, `database`, `deploy-target`, `deploy-manifest`), `deploy/idp-app.yaml` declarativo, `.github/workflows/ci-cd.yml` (testes/lint, *smoke test* `/health`, scan Trivy, push GHCR e atualização GitOps de `deploy/idp-app.yaml`) e `.github/workflows/pr-guard.yml` (`RoDev-Ops/validator-bot@v1`).

### Solicitar Recurso (`Create → Storage Bucket (Crossplane)`)
- **Template:** `idp-templates/templates/storage-bucket/template.yaml`.
- O dev escolhe o repositório existente do seu projeto na org `Platform-Engineering-Project` e preenche nome, namespace, time, região, versionamento, acesso público, `owner`, `system` e `dependencyOf` (*Consumido por*, que conecta o `Resource` aos `Component`s no **Catalog Graph**).
- O Pull Request é aberto usando o **token OAuth do próprio dev** (`USER_OAUTH_TOKEN`), garantindo que cada pessoa só consiga alocar infraestrutura em repositórios aos quais tem permissão no GitHub.
- Arquivos gerados no PR:
  - `crossplane/resources/<namespace>/storage-buckets/<nome>/storage-bucket.yaml`
  - `catalog/resources/<namespace>/<nome>/catalog-info.yaml` (`kind: Resource`, `spec.type: s3-bucket`, com annotations `idp.rodevops.io/xr-path`, `idp.rodevops.io/catalog-path`, `idp.rodevops.io/region` e `idp.rodevops.io/team`).

### Descoberta Automática no Catálogo (`app-config.yaml`)
- `catalog.providers.github.idpTemplates`: varre `/templates/*/template.yaml` no repositório `idp-templates` da org (a cada 2 min), mantendo a tela **Create** sempre sincronizada.
- `catalog.providers.github.idpProjects`: importa `/catalog-info.yaml` na raiz dos repos da org como `Component` (a cada 5 min).
- `catalog.providers.github.idpResources`: varre `/catalog/**/catalog-info.yaml` em todos os repos da org (a cada 2 min), importando novos `Resource`s automaticamente após o merge.

### Tela Infraestrutura (`/infra`) e Exclusão GitOps
- Implementada em `packages/app/src/modules/infra/` e acessível pelo menu lateral (**Infraestrutura**).
- Lista todos os `kind: Resource` do catálogo **agrupados automaticamente por `spec.type`** (ex.: *Buckets S3* hoje; *Bancos PostgreSQL*, *Caches Redis*, *Filas SQS*, etc. no futuro sem alterar o frontend), com cards de resumo, busca textual, filtro por tipo, links de `Owner`/`Consumido por` e atalho para a aba **Kubernetes**.
- **Exclusão GitOps (sempre via Pull Request):** o botão de lixeira abre um modal de confirmação (exigindo digitar o nome do recurso), cria uma branch dedicada removendo o XR + `catalog-info.yaml` em um único commit atômico via API GitHub (usando o OAuth do usuário logado), abre um **Pull Request** e notifica automaticamente os **Platform Admins** (`group:default/platform-admins`) via `POST /api/infra-notifications/pr-review` para revisarem (merge ou recusa). Commits diretos na branch padrão não são permitidos; ao aprovar e mergear o PR, o Argo CD faz `prune` do XR no cluster, o Crossplane apaga o bucket real e o Backstage limpa o catálogo.

### Notificações para Platform Admins (PRs de Infraestrutura)
- **Grupo oficial:** `catalog/platform-admins.yaml` (`group:default/platform-admins`, com `user:default/rodev-ops` como membro inicial — basta adicionar novos admins lá ou via `IDP_ADMIN_RECIPIENTS` no `.env`).
- **Criação via templates `type: infrastructure`:** o step `notification:send` em `storage-bucket/template.yaml` (e futuros templates de infra) envia alerta `severity: high` em tempo real no sininho de **Notifications** do Backstage com link direto ao PR no GitHub pedindo merge ou recusa.
- **Remoção via `/infra`:** o plugin backend `packages/backend/src/plugins/infraNotifications.ts` (`/api/infra-notifications/pr-review`) envia a mesma notificação em tempo real para `group:default/platform-admins` sempre que um PR de exclusão é aberto.

### Tela Kubernetes (`/kubernetes`)
- Implementada em `packages/app/src/modules/k8s-dashboard/` e exibida na barra lateral como **Kubernetes**.
- Consome diretamente o proxy autenticado do `@backstage/plugin-kubernetes-backend` (`/api/kubernetes/clusters` e `/api/kubernetes/proxy/*`) usando o ServiceAccount somente-leitura `backstage-reader` (incluindo leitura de `pods`, `pods/log`, `deployments`, `namespaces`, `nodes` e `events`).
- Exibe cards de saúde do cluster, painel destacado para pods em **`CrashLoopBackOff`**, **`ImagePullBackOff`**, **`OOMKilled`**, **`NotReady`**, **`Pending`** ou erro, abas de **Pods**, **Deployments** e **Eventos de Alerta (`Warning`)**, filtros por namespace/busca/problemas, auto-refresh e modal de inspeção com condições, containers, eventos e **logs ao vivo / `--previous`**.

---

## Validação Shift-Left nos PRs (`validation-bot`)

- Workflow: `.github/workflows/pr-guard.yml`, executando `RoDev-Ops/validator-bot@v1` (repositório irmão `../validation-bot`) em todo Pull Request.
- Valida automaticamente:
  - **Crossplane:** sintaxe YAML, campos obrigatórios de `Composition`/`XRD` e `crossplane render`.
  - **Nome do bucket S3:** formato (3–63 chars) e disponibilidade global no S3 para `StorageBucket` novos.
  - **Kyverno:** executa `kyverno test .` quando arquivos em `policies/` são alterados.
- Para ativar o `PR Guard` nos repositórios de projetos dos devs, inclua o mesmo `.github/workflows/pr-guard.yml` no repositório do projeto (ou configure um workflow reutilizável/ruleset na org).

---

## GitOps Multi-Repo com Argo CD

O Argo CD no cluster `kind-platform` reconcilia automaticamente recursos Crossplane de **qualquer repositório da org `Platform-Engineering-Project`** que contenha `crossplane/resources/<namespace>/...` na branch padrão:

- **`k8s/argocd/project-idp-infra.yaml`** (`AppProject/idp-infra`):
  - Restringe origens a `https://github.com/Platform-Engineering-Project/*`.
  - Bloqueia namespaces de sistema (`kube-*`, `argocd`, `crossplane-system`, `kyverno`, `backstage`).
  - Permite sincronizar **apenas** recursos `idp.rodevops.io/*` (+ `Namespace` para `CreateNamespace=true`).
- **`k8s/argocd/applicationset-infra.yaml`** (`ApplicationSet/idp-infra-resources`):
  - `matrix` de `scmProvider` (GitHub, `cloneProtocol: https`, `requeueAfterSeconds: 60`, `pathsExist: [crossplane/resources]`) + `git` directories (`crossplane/resources/*`).
  - Cria uma `Application` por `(repositório, namespace)` com `directory.recurse: true`, `CreateNamespace=true`, `prune: true` e `selfHeal: true`.
- **`scripts/argocd-github-auth.sh`**: cria/atualiza os Secrets `github-token` e `github-org-creds` no namespace `argocd` a partir do `.env` e alerta caso falte o escopo `repo`.

### Reaplicar e acessar o Argo CD

```bash
scripts/argocd-github-auth.sh
kubectl apply -f k8s/argocd/project-idp-infra.yaml
kubectl apply -f k8s/argocd/applicationset-infra.yaml

# Senha do usuário admin e acesso local em http://localhost:8080
kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d; echo
kubectl -n argocd port-forward svc/argocd-server 8080:80
```

---

## Provisionamento Real de S3 com Crossplane v2 + Floci

Em vez de simular buckets com `ConfigMap`, o cluster provisiona **buckets S3 reais** no **Floci** (`floci.io`), usando Managed Resources nativamente **namespaced** (`s3.aws.m.upbound.io/v1beta1`) compatíveis com Crossplane v2:

- **`k8s/floci/floci.yaml`**:
  - **Floci (API S3):** `http://floci.floci.svc.cluster.local:4566` (externo: `NodePort 30566`).
  - **Floci UI (Interface Web):** conectada ao Floci interno (externo: `NodePort 30500`).
- **`crossplane/floci/provider-aws-s3.yaml`**: `xpkg.crossplane.io/crossplane-contrib/provider-aws-s3:v2.11.0` (com `provider-family-aws:v2.11.0`).
- **`crossplane/floci/provider-config-floci.yaml`**: `ClusterProviderConfig/default` apontando `s3`, `s3control`, `sts` e `iam` para o Floci com `s3_use_path_style: true` e credenciais `test`/`test`. Em produção (AWS real), basta substituir apenas esse `ClusterProviderConfig`.
- **`crossplane/storage-bucket/composition-aws.yaml`**: Composition padrão do XRD (`defaultCompositionRef` em `definition.yaml`), criando:
  - `Bucket` (`forceDestroy: true`, `taggingAPI: S3`, tags `team`, `owner`, `managed-by: crossplane`)
  - `BucketServerSideEncryptionConfiguration` (`AES256`, `bucketKeyEnabled: true`)
  - `BucketPublicAccessBlock` (bloqueado por padrão)
  - `BucketVersioning` (quando `spec.versioning: true`)
  - `BucketPolicy` de leitura pública (quando `spec.publicAccess: true`)
- **`k8s/backstage-reader.yaml` + `app-config.yaml`**: RBAC e `customResources` incluem `storagebuckets` (`idp.rodevops.io/v1alpha1`) e `buckets` (`s3.aws.m.upbound.io/v1beta1`) na aba **Kubernetes**.

### Acessar Floci UI e API S3 localmente

```bash
NODE_IP=$(kubectl get nodes -o jsonpath='{.items[0].status.addresses[?(@.type=="InternalIP")].address}')

# Interface Web Floci UI (S3 + RDS):
echo "http://${NODE_IP}:30500"

# Interface Web GCP Cloud SQL Emulator:
echo "http://${NODE_IP}:30510"

# Listar buckets via AWS CLI / curl:
curl "http://${NODE_IP}:30566/"
AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_DEFAULT_REGION=sa-east-1 \
  aws --endpoint-url "http://${NODE_IP}:30566" s3 ls
```

---

## Governança e Guardrails com Kyverno 1.20

Todas as policies usam **`ValidatingPolicy` (`policies.kyverno.io/v1`) com CEL**, compatível com Kyverno 1.20 (que removeu `ClusterPolicy`), com `validationActions: [Deny]` e `evaluation.background.enabled: true` (gerando `PolicyReport` automaticamente).

| Policy | Alvo | O que garante |
| --- | --- | --- |
| `deny-public-bucket-without-approval` | `StorageBucket` | Bloqueia `spec.publicAccess=true` em `*-prod` (sem exceção) e fora de prod exige annotation `idp.rodevops.io/public-access-approved: "true"`. |
| `require-prod-compliance` | `StorageBucket` (`*-prod`) | Em produção, exige `spec.versioning=true` e `spec.region == "sa-east-1"` (LGPD). |
| `require-idp-governance` | `StorageBucket` / `RelationalDatabase` | Exige `spec.owner` preenchido, `spec.team` em formato DNS-1123 (`^[a-z0-9-]+$`), label `backstage.io/kubernetes-id` e proíbe namespaces reservados da plataforma. |
| `validate-s3-bucket-naming` | `StorageBucket` | Valida que `<namespace>-<name>` tem entre 3 e 63 caracteres válidos no S3. |
| `deny-direct-aws-buckets` | `Bucket` (`s3.aws.m.upbound.io`) | Bloqueia criação direta de `Bucket` AWS sem `ownerReferences` de um `StorageBucket` (`idp.rodevops.io`), impedindo bypass dos guardrails da plataforma. |
| `deny-public-database-without-approval` | `RelationalDatabase` | Bloqueia `spec.publicAccess=true` em `*-prod` sem exceção e exige `idp.rodevops.io/public-access-approved: "true"` fora de produção. |
| `require-prod-database-compliance` | `RelationalDatabase` (`*-prod`) | Em produção, exige `highAvailability=true`, `deletionProtection=true`, `backupRetentionDays >= 7`, `storageGb >= 50` e região Brasil (`sa-east-1` ou `southamerica-east1`). |
| `validate-database-provider-region` | `RelationalDatabase` | Garante consistência entre `spec.provider`, `spec.region` e `spec.crossplane.compositionSelector.matchLabels.provider`. |
| `deny-direct-cloud-databases` | `Instance` (RDS) / `DatabaseInstance` (Cloud SQL) | Bloqueia criação direta de instâncias RDS ou Cloud SQL sem `ownerReferences` de um `RelationalDatabase`. |
| `deny-open-db-security-group` | `SecurityGroupIngressRule` (`ec2.aws.m.upbound.io`) | Bloqueia abertura de portas de banco (`5432`/`3306`) ou protocolo irrestrito (`-1`) para `0.0.0.0/0` ou `::/0`. |

### Aplicar, inspecionar relatórios e testar policies

```bash
# Aplicar RBAC agregado (para PolicyReports) + todas as 10 policies
kubectl apply -k policies/

# Verificar status READY e relatórios de conformidade no cluster
kubectl get validatingpolicies
kubectl get policyreports -A

# Rodar os testes declarativos (usado também no CI pelo validation-bot)
kyverno test policies/
```

---

## Rede e Isolamento de Bancos de Dados (Landing Zone + EnvironmentConfig)

Para evitar que desenvolvedores precisem conhecer IDs de VPC, subnets ou Security Groups (e impedir que bancos caiam na *Default VPC*), a plataforma separa **fundação de rede** (gerenciada pelo time de Plataforma) de **solicitação de banco** (self-service pelo dev):

1. **ManagedResourceActivationPolicy curada (`crossplane/cloud/mrap-idp.yaml`):** ativa apenas os CRDs efetivamente usados pelas Compositions (S3, RDS, EC2 VPC/Subnet/SG, Cloud SQL e Kubernetes), evitando centenas de CRDs EC2 desnecessários no `kube-apiserver`.
2. **Landing Zone AWS (`crossplane/network/landing-zones-aws.yaml`):**
   - O XRD `NetworkLandingZone` provisiona, em cada região homologada (`sa-east-1`: `10.20.0.0/16`, `us-east-1`: `10.21.0.0/16`, `us-west-2`: `10.22.0.0/16`), uma **VPC dedicada**, **2 subnets privadas multi-AZ** (`mapPublicIpOnLaunch: false`), um **RDS DB Subnet Group** (`idp-db-<region>`) e publica automaticamente um **`EnvironmentConfig`** (`idp-network-aws-<region>`).
   - Em produção AWS com VPC já existente (ex.: Terraform), basta aplicar apenas o `EnvironmentConfig` com `vpcId`, `dbSubnetGroupName` e `allowedAppCidrs` — sem alterar nenhuma Composition nem manifesto de serviço.
3. **Landing Zone GCP (`crossplane/network/env-gcp-cloudsql.yaml`):** fornece os `EnvironmentConfig`s (`idp-network-gcp-southamerica-east1`, `idp-network-gcp-us-central1`) com `privateNetwork` (VPC com Private Services Access) e `allocatedIpRange`.
4. **Injeção automática nas Compositions (`function-environment-configs`):**
   - **AWS RDS:** anexa o `Instance` ao `dbSubnetGroupName` privado da Landing Zone e cria um **EC2 `SecurityGroup` dedicado** (`<ns>-<nome>-sg`) + **`SecurityGroupIngressRule`** liberando exclusivamente TCP `5432`/`3306` a partir de `allowedAppCidrs` (nunca `0.0.0.0/0`, reforçado pela policy `deny-open-db-security-group`).
   - **Google Cloud SQL:** injeta `privateNetwork`, `allocatedIpRange`, `ipv4Enabled: false` e `sslMode: ENCRYPTED_ONLY` no `DatabaseInstance`.
   - **Kubernetes `NetworkPolicy`:** ambas as Compositions geram `<ns>-<nome>-db-egress` no namespace do serviço (seletor opt-in `idp.rodevops.io/db-client: <nome>`), restringindo egress a DNS (`kube-system:53`) + CIDR privado da VPC na porta do banco (+ destino local Floci/emulador apenas quando definido no `EnvironmentConfig`).
   - **Observabilidade no status:** `RelationalDatabase.status.network` expõe `source`, `vpcId`, `subnetGroupName`, `securityGroupId` / `privateNetwork` e `networkPolicyName`.

---

## Evoluindo a Plataforma para Novos Recursos

Para adicionar um novo recurso de infraestrutura (ex.: `RedisCache`, `SqsQueue`):
1. Crie o XRD + Composition no API group **`idp.rodevops.io/v1alpha1`** (`scope: Namespaced`) e inclua eventuais novos CRDs cloud em `crossplane/cloud/mrap-idp.yaml`.
2. Crie o Software Template em `idp-templates/templates/<recurso>/` usando `ui:field: ProjectRepoPicker` (dropdown pesquisável restrita a projetos reais), seletor de ambiente (`dev` | `staging` | `prod` → namespace `{serviço}-{ambiente}`) e gravando o XR em `crossplane/resources/<namespace>/<tipo>/<nome>/` e o `Resource` em `catalog/resources/<namespace>/<nome>/catalog-info.yaml` (com `idp.rodevops.io/environment`, `idp.rodevops.io/xr-path` e `idp.rodevops.io/catalog-path`).
3. **Nenhuma mudança é necessária** no Argo CD (`ApplicationSet` + `AppProject`) nem na tela **Infraestrutura** (`/infra`): ambos descobrem, agrupam por tipo, filtram por ambiente, sincronizam e suportam exclusão GitOps com RBAC automaticamente.

---

## Prontidão para Produção (Bootstrap, Multi-Ambiente, RBAC, TechDocs & Deploy)

- **Bootstrap reproduzível:** execute `yarn bootstrap:local` (ou `bash scripts/bootstrap-cluster.sh --mode local`) no Kind, ou `--mode cloud` em EKS/GKE (sem emuladores locais). Valide a saúde completa com `yarn verify:cluster`.
- **Fluxo multi-ambiente (`dev` / `staging` / `prod`):** templates de infra derivam o namespace `{serviço}-{ambiente}`; recursos em `*-prod` acionam automaticamente as policies Kyverno de produção e o check Shift-Left `RelationalDatabase` do `validation-bot`. A tela `/infra` exibe badges (`PROD`/`STAGING`/`DEV`) e filtro por ambiente.
- **RBAC por time (`packages/backend/src/plugins/idpPermissionPolicy.ts`):** substitui `allow-all-policy` — `group:default/platform-admins` tem acesso total; desenvolvedores só podem excluir entidades não-`Component` do catálogo sob seu ownership (`isEntityOwner`), não podem apagar `Location`s globais e só conseguem abrir PR de exclusão em `/infra` para recursos do próprio time/owner.
- **Exclusão de Componentes exclusiva para Admins (`component-admin` + `packages/app/src/modules/component-admin/`):** exibe um card de administração na página de cada `kind: Component` **somente** para membros de `group:default/platform-admins` (validado server-side com `HTTP 403` para não-admins), protegendo componentes core (`platform-idp`, `idp-templates`), alertando sobre recursos de infra vinculados, suportando 3 modos (*apagar `catalog-info.yaml` no GitHub*, *excluir repositório no GitHub* ou *apenas catálogo*) e registrando auditoria via notificação.
- **TechDocs, ADRs e Runbooks:** a própria plataforma (`catalog-info.yaml` + `mkdocs.yml` + `docs/`) e todos os 4 templates de linguagem já incluem TechDocs nativo acessível em `/docs`.
- **Deploy containerizado de produção (`app-config.production.yaml` + `k8s/backstage/`):** sem `guest` e sem `embedded-postgres`, usando GitHub OAuth produção, PostgreSQL externo, ServiceAccount in-cluster (`backstage-reader`) e imagem Docker multi-stage não-root:
  ```bash
  yarn tsc && yarn build:backend
  yarn build-image
  kubectl apply -f k8s/backstage/deployment.yaml -f k8s/backstage/service.yaml -f k8s/backstage/ingress.yaml
  ```
