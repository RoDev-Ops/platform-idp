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
2. Crie um **PAT** com escopos `read:org`, `read:user`, `user:email` (usado pelo catálogo).
3. `cp .env.example .env`, preencha e carregue: `set -a; source .env; set +a`.
4. Use **Node 24** (`nvm use 24`) e rode `yarn install && yarn start`.

Se a org tiver *OAuth App access restrictions*, autorize a OAuth App na org.

---

## Self-Service de StorageBucket (Software Template)

- **Template:** `templates/storage-bucket/template.yaml` (registrado em `catalog.locations`).
- **Fluxo GitOps:** ao preencher o formulário em **Create → Storage Bucket (Crossplane)**, o Backstage gera:
  - `crossplane/buckets/<namespace>/<nome>/storage-bucket.yaml` (XR Crossplane `StorageBucket`)
  - `catalog/<namespace>/<nome>/catalog-info.yaml` (entidade `kind: Resource`, `spec.type: s3-bucket`)
  e abre um **Pull Request** no repositório escolhido (padrão `RoDev-Ops/platform-idp`) usando o token OAuth do usuário logado.
- **Descoberta automática:** `catalog.providers.github.idpResources` varre `catalog/**/catalog-info.yaml` na org (`GITHUB_ORG`) a cada 2 minutos, importando os novos buckets automaticamente após o merge do PR.
  - Se o repositório de destino for **privado**, o `GITHUB_TOKEN` (PAT) também precisa do escopo `repo` para o catálogo ler os arquivos.
- **Validação automática nos PRs:** `.github/workflows/pr-guard.yml` executa `RoDev-Ops/validator-bot@v1` em todo Pull Request, validando manifestos Crossplane, disponibilidade do nome do bucket no S3 e políticas Kyverno.
  - Se o repositório `RoDev-Ops/validator-bot` for privado, habilite em *Settings → Actions → General → Access* a opção **Accessible from repositories in the 'RoDev-Ops' organization**.
