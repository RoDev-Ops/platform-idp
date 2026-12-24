# [Backstage](https://backstage.io)

This is your newly scaffolded Backstage App, Good Luck!

To start the app, run:

```sh
yarn install
yarn start
```

---

## Login com GitHub (restrito à org)

- **Frontend:** `packages/app/src/modules/auth/` troca a página de login `guest` pelo botão GitHub.
- **Backend:** `plugin-auth-backend-module-github-provider` com o resolver `usernameMatchingUserEntityName`.
- **Restrição à org:** `catalog.providers.githubOrg` importa os membros da org (`GITHUB_ORG`) como `User`;
  só quem existe no catálogo consegue entrar.

### Configuração
1. Crie uma **OAuth App** na org (Settings → Developer settings → OAuth Apps) com
   callback `http://localhost:7007/api/auth/github/handler/frame` e homepage `http://localhost:3000`.
2. Crie um **PAT (Classic)** com escopos `repo`, `read:org`, `read:user`, `user:email` (usado pelo catálogo do Backstage e pelo Argo CD para listar/ler repositórios privados e membros da org).
3. `cp .env.example .env`, preencha e carregue: `set -a; source .env; set +a`.
4. Use **Node 24** (`nvm use 24`) e rode `yarn install && yarn start`.

Se a org tiver *OAuth App access restrictions*, autorize a OAuth App na org.

---

## Self-Service de StorageBucket (Software Template)

- **Template:** `templates/storage-bucket/template.yaml` (registrado em `catalog.locations`).
- **Fluxo GitOps multi-repo (por projeto):** ao preencher **Create → Storage Bucket (Crossplane)**, o dev escolhe o repositório existente do seu projeto na org `Platform-Engineering-Project` (o PR é aberto com o token OAuth do próprio dev, respeitando as permissões de acesso do GitHub) e o Backstage gera:
  - `crossplane/resources/<namespace>/storage-buckets/<nome>/storage-bucket.yaml` (XR Crossplane `StorageBucket`)
  - `catalog/resources/<namespace>/<nome>/catalog-info.yaml` (entidade `kind: Resource`, `spec.type: s3-bucket`)
- **Descoberta automática no catálogo:**
  - `catalog.providers.github.idpProjects` importa os projetos da org (`/catalog-info.yaml`) como `Component`.
  - `catalog.providers.github.idpResources` varre `catalog/**/catalog-info.yaml` na org (`GITHUB_ORG`) a cada 2 minutos, importando os novos recursos após o merge do PR.
  - Se o repositório de destino for **privado**, o `GITHUB_TOKEN` (PAT) precisa do escopo `repo` para o catálogo e o Argo CD lerem os arquivos.
- **Validação automática nos PRs:** `.github/workflows/pr-guard.yml` executa `RoDev-Ops/validator-bot@v1` nos PRs, validando manifestos Crossplane, disponibilidade do nome do bucket no S3 e políticas Kyverno.
  - Para ativar o `PR Guard` nos repositórios de projetos dos devs, adicione o mesmo `.github/workflows/pr-guard.yml` no repositório do projeto (ou configure um workflow reutilizável/ruleset na org).
  - Se o repositório `RoDev-Ops/validator-bot` for privado, habilite em *Settings → Actions → General → Access* a opção **Accessible from repositories in the 'RoDev-Ops' organization**.

---

## GitOps multi-repo com Argo CD

O cluster `kind-platform` roda **Argo CD** configurado para descobrir automaticamente recursos Crossplane em **qualquer repositório da org `Platform-Engineering-Project`** que possua `crossplane/resources/<namespace>/...` na branch padrão:

- **`k8s/argocd/project-idp-infra.yaml`**: `AppProject` (`idp-infra`) que restringe os repositórios a `https://github.com/Platform-Engineering-Project/*`, bloqueia namespaces de sistema (`kube-*`, `argocd`, `crossplane-system`, `kyverno`, `backstage`) e permite sincronizar **apenas** recursos da API da plataforma (`idp.rodevops.io/*`) + criação automática de `Namespace` (`CreateNamespace=true`).
- **`k8s/argocd/applicationset-infra.yaml`**: `ApplicationSet` (`matrix` de `scmProvider` GitHub + `git` directories `crossplane/resources/*`) que cria automaticamente uma `Application` por `(repositório, namespace)` com `directory.recurse: true` e `CreateNamespace=true` — pronto para evoluir para novos tipos (bancos, filas, caches) dentro de `crossplane/resources/<namespace>/`.
- **`scripts/argocd-github-auth.sh`**: cria os Secrets `github-token` e `github-org-creds` no namespace `argocd` a partir do `.env`.

### Reaplicar / acessar a UI do Argo CD

```bash
scripts/argocd-github-auth.sh
kubectl apply -f k8s/argocd/project-idp-infra.yaml
kubectl apply -f k8s/argocd/applicationset-infra.yaml

# Senha inicial do admin e acesso local em http://localhost:8080
kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d; echo
kubectl -n argocd port-forward svc/argocd-server 8080:80
```

---

## Provisionamento real de S3 com Floci (Crossplane v2)

O cluster `kind-platform` roda o **Floci** (`floci.io`, emulador AWS leve na porta `4566`) integrado ao `provider-aws-s3` v2 (`s3.aws.m.upbound.io`, Managed Resources namespaced):

- **`k8s/floci/floci.yaml`**: implanta o Floci no namespace `floci` (`http://floci.floci.svc.cluster.local:4566`).
- **`crossplane/floci/provider-aws-s3.yaml`**: instala o provider Upjet AWS S3 v2 (`v2.11.0`, com suporte a `taggingAPI: S3` para emuladores S3 como Floci).
- **`crossplane/floci/provider-config-floci.yaml`**: `ClusterProviderConfig/default` apontando `s3`/`s3control`/`sts`/`iam` para o Floci com `s3_use_path_style: true` e credenciais fictícias (`test`/`test`). Em produção (AWS real), basta trocar esse `ClusterProviderConfig` sem alterar a Composition nem os XRs.
- **`crossplane/storage-bucket/composition-aws.yaml`**: Composition padrão do `StorageBucket` (`defaultCompositionRef` em `definition.yaml`), que cria `Bucket` (com `forceDestroy: true` e tags), `BucketServerSideEncryptionConfiguration` (`AES256`), `BucketPublicAccessBlock`, e opcionalmente `BucketVersioning` e `BucketPolicy`.

### Inspecionar buckets S3 no Floci localmente

```bash
kubectl -n floci port-forward svc/floci 4566:4566

# Em outro terminal (qualquer credencial fictícia é aceita pelo Floci):
AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_DEFAULT_REGION=sa-east-1 \
  aws --endpoint-url http://localhost:4566 s3 ls
```
