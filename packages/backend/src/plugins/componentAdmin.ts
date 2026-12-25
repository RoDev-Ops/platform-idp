import express from 'express';
import {
  coreServices,
  createBackendPlugin,
} from '@backstage/backend-plugin-api';
import { Config } from '@backstage/config';
import { notificationService } from '@backstage/plugin-notifications-node';
import {
  DEFAULT_PLATFORM_ADMIN_REFS,
  isPlatformAdmin,
} from './idpPermissionPolicy';

export type ComponentDeleteMode =
  | 'catalog-only'
  | 'remove-catalog-file'
  | 'delete-repo';

export interface DeleteComponentRequestBody {
  entityUid?: string;
  componentName?: string;
  entityNamespace?: string;
  mode?: ComponentDeleteMode;
  repoSlug?: string;
  catalogPath?: string;
  reason?: string;
  githubToken?: string;
}

export interface DeleteComponentOutcome {
  ok: true;
  mode: ComponentDeleteMode;
  componentName: string;
  catalogRemoved: boolean;
  githubAction: string;
  performedBy: string;
}

export const PROTECTED_COMPONENT_NAMES = new Set([
  'platform-idp',
  'idp-templates',
  'validator-bot',
  'validation-bot',
]);

const GITHUB_API = 'https://api.github.com';

export function resolveAdminRefs(config: Config): string[] {
  const fromConfig = config.getOptionalStringArray(
    'permission.idp.adminGroups',
  );
  if (fromConfig && fromConfig.length > 0) {
    return fromConfig;
  }
  const fromEnv = process.env.IDP_ADMIN_RECIPIENTS?.split(',')
    .map(v => v.trim())
    .filter(Boolean);
  if (fromEnv && fromEnv.length > 0) {
    return fromEnv;
  }
  return [...DEFAULT_PLATFORM_ADMIN_REFS];
}

export function resolveGitHubBackendToken(config: Config): string | undefined {
  const ghConfigs = config.getOptionalConfigArray('integrations.github') ?? [];
  const ghConfig =
    ghConfigs.find(c => c.getOptionalString('host') === 'github.com') ??
    ghConfigs[0];
  return (
    ghConfig?.getOptionalString('token')?.trim() ||
    process.env.GITHUB_TOKEN?.trim()
  );
}

export function isProtectedComponentTarget(
  componentName: string,
  repoSlug?: string,
): boolean {
  const normalizedName = componentName.trim().toLowerCase();
  if (PROTECTED_COMPONENT_NAMES.has(normalizedName)) {
    return true;
  }
  if (repoSlug) {
    const repo = repoSlug.trim().split('/').pop()?.toLowerCase() ?? '';
    if (PROTECTED_COMPONENT_NAMES.has(repo)) {
      return true;
    }
  }
  return false;
}

export function parseRepoSlug(
  repoSlug: string,
): { owner: string; repo: string } | null {
  const trimmed = repoSlug.trim().replace(/^\/+|\/+$/g, '');
  const match = trimmed.match(/^([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)$/);
  if (!match) return null;
  return { owner: match[1], repo: match[2].replace(/\.git$/i, '') };
}

async function deleteCatalogFileFromGitHub(options: {
  fetchFn: typeof fetch;
  token: string;
  owner: string;
  repo: string;
  catalogPath: string;
  componentName: string;
  performedBy: string;
  reason?: string;
}): Promise<string> {
  const {
    fetchFn,
    token,
    owner,
    repo,
    catalogPath,
    componentName,
    performedBy,
    reason,
  } = options;
  const cleanPath = catalogPath.replace(/^\/+/, '') || 'catalog-info.yaml';
  const encodedPath = cleanPath
    .split('/')
    .map(seg => encodeURIComponent(seg))
    .join('/');

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const getRes: globalThis.Response = await fetchFn(
    `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`,
    { headers },
  );

  if (getRes.status === 404) {
    return `${cleanPath} já não existia em ${owner}/${repo}`;
  }
  if (!getRes.ok) {
    const msg = await getRes.text().catch(() => '');
    throw Object.assign(
      new Error(
        `Falha ao localizar ${cleanPath} em ${owner}/${repo} (HTTP ${getRes.status}): ${msg.slice(0, 160)}`,
      ),
      { statusCode: getRes.status === 403 ? 403 : 502 },
    );
  }

  const fileData = (await getRes.json()) as { sha?: string };
  if (!fileData.sha) {
    throw Object.assign(
      new Error(`Resposta inesperada do GitHub ao ler ${cleanPath} (sem SHA).`),
      { statusCode: 502 },
    );
  }

  const commitMsg = [
    `chore(idp): remover ${cleanPath} do componente ${componentName}`,
    `Solicitado por admin ${performedBy}${reason ? ` — Motivo: ${reason}` : ''}`,
  ].join('\n\n');

  const delRes: globalThis.Response = await fetchFn(
    `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`,
    {
      method: 'DELETE',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: commitMsg,
        sha: fileData.sha,
      }),
    },
  );

  if (!delRes.ok) {
    const msg = await delRes.text().catch(() => '');
    throw Object.assign(
      new Error(
        `Falha ao remover ${cleanPath} de ${owner}/${repo} (HTTP ${delRes.status}): ${msg.slice(0, 160)}`,
      ),
      { statusCode: delRes.status === 403 ? 403 : 502 },
    );
  }

  return `${cleanPath} removido de ${owner}/${repo}`;
}

async function deleteGitHubRepository(options: {
  fetchFn: typeof fetch;
  token: string;
  owner: string;
  repo: string;
}): Promise<string> {
  const { fetchFn, token, owner, repo } = options;
  const res: globalThis.Response = await fetchFn(
    `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    },
  );

  if (res.status === 204 || res.status === 404) {
    return res.status === 204
      ? `Repositório ${owner}/${repo} excluído permanentemente no GitHub`
      : `Repositório ${owner}/${repo} já não existia no GitHub`;
  }

  const detail = await res.text().catch(() => '');
  if (res.status === 403) {
    throw Object.assign(
      new Error(
        `GitHub recusou a exclusão do repositório ${owner}/${repo} (HTTP 403). Para excluir repositórios permanentemente, o token GitHub precisa do escopo 'delete_repo' (ou use o modo "Remover catalog-info.yaml"). Detalhe: ${detail.slice(0, 140)}`,
      ),
      { statusCode: 403 },
    );
  }

  throw Object.assign(
    new Error(
      `Falha ao excluir repositório ${owner}/${repo} no GitHub (HTTP ${res.status}): ${detail.slice(0, 160)}`,
    ),
    { statusCode: 502 },
  );
}

export async function executeAdminComponentDeletion(options: {
  body: DeleteComponentRequestBody;
  performedBy: string;
  allowedOrg: string;
  backendGithubToken?: string;
  catalogBaseUrl: string;
  catalogAuthToken: string;
  fetchFn?: typeof fetch;
}): Promise<DeleteComponentOutcome> {
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  const { body, performedBy, allowedOrg } = options;

  const componentName = (body.componentName ?? '').trim();
  const entityUid = (body.entityUid ?? '').trim();
  const mode: ComponentDeleteMode =
    body.mode === 'delete-repo' ||
    body.mode === 'remove-catalog-file' ||
    body.mode === 'catalog-only'
      ? body.mode
      : 'catalog-only';
  const repoSlug = (body.repoSlug ?? '').trim();
  const catalogPath = (body.catalogPath ?? 'catalog-info.yaml').trim();
  const reason = (body.reason ?? '').trim();

  if (!componentName || !entityUid) {
    throw Object.assign(
      new Error('Campos obrigatórios ausentes: componentName e entityUid.'),
      { statusCode: 400 },
    );
  }

  if (isProtectedComponentTarget(componentName, repoSlug)) {
    throw Object.assign(
      new Error(
        `O componente/repositório "${componentName}" é protegido pela plataforma e não pode ser excluído por esta ação.`,
      ),
      { statusCode: 400 },
    );
  }

  let githubAction = 'Nenhuma alteração no GitHub (apenas catálogo)';

  if (mode === 'remove-catalog-file' || mode === 'delete-repo') {
    const parsed = parseRepoSlug(repoSlug);
    if (!parsed) {
      throw Object.assign(
        new Error(
          'Repositório GitHub (repoSlug no formato org/repo) é obrigatório para este modo de exclusão.',
        ),
        { statusCode: 400 },
      );
    }

    if (parsed.owner.toLowerCase() !== allowedOrg.toLowerCase()) {
      throw Object.assign(
        new Error(
          `Exclusão no GitHub permitida apenas para repositórios da organização "${allowedOrg}" (recebido: "${parsed.owner}").`,
        ),
        { statusCode: 403 },
      );
    }

    const token =
      body.githubToken?.trim() || options.backendGithubToken?.trim();
    if (!token) {
      throw Object.assign(
        new Error(
          'Token GitHub não disponível para executar a remoção no repositório.',
        ),
        { statusCode: 503 },
      );
    }

    if (mode === 'remove-catalog-file') {
      githubAction = await deleteCatalogFileFromGitHub({
        fetchFn,
        token,
        owner: parsed.owner,
        repo: parsed.repo,
        catalogPath,
        componentName,
        performedBy,
        reason,
      });
    } else {
      githubAction = await deleteGitHubRepository({
        fetchFn,
        token,
        owner: parsed.owner,
        repo: parsed.repo,
      });
    }
  }

  // Remove a entidade imediatamente do catálogo do Backstage
  let catalogRemoved = false;
  const catRes: globalThis.Response = await fetchFn(
    `${options.catalogBaseUrl}/entities/by-uid/${encodeURIComponent(entityUid)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${options.catalogAuthToken}`,
      },
    },
  );
  if (catRes.ok || catRes.status === 204 || catRes.status === 404) {
    catalogRemoved = true;
  } else {
    const detail = await catRes.text().catch(() => '');
    throw Object.assign(
      new Error(
        `Ação no GitHub concluída (${githubAction}), mas falhou ao remover a entidade do catálogo (HTTP ${catRes.status}): ${detail.slice(0, 140)}`,
      ),
      { statusCode: 502 },
    );
  }

  return {
    ok: true,
    mode,
    componentName,
    catalogRemoved,
    githubAction,
    performedBy,
  };
}

export const componentAdminPlugin = createBackendPlugin({
  pluginId: 'component-admin',
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        userInfo: coreServices.userInfo,
        auth: coreServices.auth,
        discovery: coreServices.discovery,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        notifications: notificationService,
      },
      async init({
        httpRouter,
        httpAuth,
        userInfo,
        auth,
        discovery,
        config,
        logger,
        notifications,
      }) {
        const router = express.Router();
        router.use(express.json());

        const adminRefs = resolveAdminRefs(config);
        const allowedOrg =
          process.env.GITHUB_ORG?.trim() || 'Platform-Engineering-Project';

        router.get('/access', async (req, res) => {
          const credentials = await httpAuth.credentials(req, {
            allow: ['user'],
          });
          const info = await userInfo.getUserInfo(credentials);
          const isAdmin = isPlatformAdmin({ credentials, info }, adminRefs);
          res.status(200).json({
            isAdmin,
            adminGroups: adminRefs,
            userEntityRef: info.userEntityRef,
          });
        });

        router.post('/delete', async (req, res) => {
          const credentials = await httpAuth.credentials(req, {
            allow: ['user'],
          });
          const info = await userInfo.getUserInfo(credentials);
          if (!isPlatformAdmin({ credentials, info }, adminRefs)) {
            logger.warn(
              `[component-admin] Tentativa bloqueada (403) de exclusão de componente por usuário não-admin: ${info.userEntityRef}`,
            );
            res.status(403).json({
              error:
                'Acesso negado: apenas administradores da plataforma (group:default/platform-admins) podem excluir componentes.',
            });
            return;
          }

          const body = (req.body ?? {}) as DeleteComponentRequestBody;

          try {
            const catalogBaseUrl = await discovery.getBaseUrl('catalog');
            const { token: catalogAuthToken } =
              await auth.getPluginRequestToken({
                onBehalfOf: credentials,
                targetPluginId: 'catalog',
              });

            const outcome = await executeAdminComponentDeletion({
              body,
              performedBy: info.userEntityRef,
              allowedOrg,
              backendGithubToken: resolveGitHubBackendToken(config),
              catalogBaseUrl,
              catalogAuthToken,
            });

            logger.info(
              `[component-admin] Componente "${outcome.componentName}" excluído por ${outcome.performedBy} (modo=${outcome.mode}; ${outcome.githubAction})`,
            );

            // Trilha de auditoria via notificação para Platform Admins
            try {
              const reasonPart = body.reason?.trim()
                ? ` Motivo: "${body.reason.trim()}".`
                : '';
              await notifications.send({
                recipients: {
                  type: 'entity',
                  entityRef: adminRefs,
                },
                payload: {
                  title: `Componente excluído (Admin): ${outcome.componentName}`,
                  description: `${outcome.performedBy} excluiu o componente "${outcome.componentName}" (modo: ${outcome.mode}). ${outcome.githubAction}.${reasonPart}`,
                  severity: 'normal',
                  topic: 'component-admin-audit',
                  scope: `component-delete-${outcome.componentName}`,
                },
              });
            } catch (notifyErr) {
              logger.warn(
                `[component-admin] Falha ao enviar notificação de auditoria: ${notifyErr instanceof Error ? notifyErr.message : String(notifyErr)}`,
              );
            }

            res.status(200).json(outcome);
          } catch (error) {
            const err = error as Error & { statusCode?: number };
            const status = err.statusCode ?? 500;
            logger.warn(
              `[component-admin] Erro ao excluir componente "${body.componentName ?? '?'}" (HTTP ${status}): ${err.message}`,
            );
            res.status(status).json({ error: err.message });
          }
        });

        httpRouter.use(router);
      },
    });
  },
});

export default componentAdminPlugin;
