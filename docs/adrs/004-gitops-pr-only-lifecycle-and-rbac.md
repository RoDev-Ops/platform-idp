# ADR-004: Ciclo de Vida PR-Only para Infraestrutura e RBAC por Time no Backstage

- **Status:** Aceito
- **Data:** 2026-12-25

## Contexto
Ações destrutivas diretas na branch principal ou em entidades de outros times no catálogo representam risco operacional e perda de trilha de auditoria.

## Decisão
1. **PR-Only:** criação (Scaffolder) e exclusão (`/infra`) de recursos de infraestrutura sempre abrem Pull Request usando o token OAuth do usuário logado (`USER_OAUTH_TOKEN`) e disparam notificação em tempo real para `group:default/platform-admins`.
2. **RBAC por Time (`IdpPermissionPolicy`):** substituir `allow-all-policy` por uma política real onde `platform-admins` têm acesso total, enquanto desenvolvedores só podem executar `catalog.entity.delete` em entidades sob seu ownership (`isEntityOwner`) e não podem excluir `Location`s globais. Na tela `/infra`, a exclusão GitOps também respeita o ownership do usuário/grupo.

## Consequências
- Toda criação e remoção de infraestrutura passa por revisão de PR, Shift-Left (`validator-bot`) e auditoria Git.
- Times não conseguem acidentalmente excluir recursos ou entidades pertencentes a outros times.
