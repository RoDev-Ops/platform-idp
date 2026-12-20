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
