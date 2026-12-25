import express from 'express';
import {
  coreServices,
  createBackendPlugin,
} from '@backstage/backend-plugin-api';
import { notificationService } from '@backstage/plugin-notifications-node';

export const DEFAULT_ADMIN_RECIPIENTS = ['group:default/platform-admins'];

interface InfraPrNotificationBody {
  action?: 'create' | 'delete';
  resourceName?: string;
  resourceType?: string;
  namespace?: string;
  repoSlug?: string;
  prUrl?: string;
  prNumber?: number;
  reason?: string;
}

function getAdminRecipients(): string[] {
  const fromEnv = process.env.IDP_ADMIN_RECIPIENTS?.split(',')
    .map(v => v.trim())
    .filter(Boolean);
  return fromEnv && fromEnv.length > 0 ? fromEnv : DEFAULT_ADMIN_RECIPIENTS;
}

function isValidGitHubPullRequestUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'github.com' &&
      /^\/[^/]+\/[^/]+\/pull\/\d+(\/.*)?$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export const infraNotificationsPlugin = createBackendPlugin({
  pluginId: 'infra-notifications',
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        logger: coreServices.logger,
        config: coreServices.rootConfig,
        notifications: notificationService,
      },
      async init({ httpRouter, httpAuth, logger, config, notifications }) {
        const router = express.Router();
        router.use(express.json());

        router.get('/org-repos', async (req, res) => {
          await httpAuth.credentials(req, {
            allow: ['user'],
          });

          const requestedOwner = String(req.query.owner ?? '').trim();
          const defaultOrg =
            process.env.GITHUB_ORG?.trim() || 'Platform-Engineering-Project';
          const owner = requestedOwner || defaultOrg;

          if (!/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(owner)) {
            res.status(400).json({ error: 'Parâmetro owner inválido.' });
            return;
          }

          const ghConfigs =
            config.getOptionalConfigArray('integrations.github') ?? [];
          const ghConfig =
            ghConfigs.find(c => c.getOptionalString('host') === 'github.com') ??
            ghConfigs[0];
          const token =
            ghConfig?.getOptionalString('token')?.trim() ||
            process.env.GITHUB_TOKEN?.trim();

          if (!token) {
            res.status(503).json({
              error:
                'Integração GitHub sem token configurado no backend para listar repositórios da organização.',
            });
            return;
          }

          try {
            const collected: unknown[] = [];
            let nextUrl: string | null =
              `https://api.github.com/orgs/${encodeURIComponent(owner)}/repos?per_page=100&sort=updated&type=all`;
            let page = 0;

            while (nextUrl && page < 5) {
              page += 1;
              const response: globalThis.Response = await fetch(nextUrl, {
                headers: {
                  Authorization: `Bearer ${token}`,
                  Accept: 'application/vnd.github+json',
                  'X-GitHub-Api-Version': '2022-11-28',
                },
              });

              if (!response.ok) {
                const detail = await response.text().catch(() => '');
                logger.warn(
                  `Falha ao listar repositórios da org ${owner} via backend (HTTP ${response.status}): ${detail.slice(0, 160)}`,
                );
                res.status(response.status).json({
                  error: `Falha ao listar repositórios de ${owner} no GitHub (HTTP ${response.status}).`,
                });
                return;
              }

              const batch = (await response.json()) as unknown[];
              if (Array.isArray(batch)) {
                collected.push(...batch);
              }

              const linkHeader = response.headers.get('link');
              const match = linkHeader?.match(/<([^>]+)>;\s*rel="next"/);
              nextUrl = match ? match[1] : null;
            }

            res.status(200).json({ items: collected });
          } catch (error) {
            logger.error(
              `Erro inesperado ao consultar repositórios de ${owner}: ${error instanceof Error ? error.message : String(error)}`,
            );
            res.status(502).json({
              error: 'Erro ao consultar a API do GitHub pelo backend.',
            });
          }
        });

        router.post('/pr-review', async (req, res) => {
          const credentials = await httpAuth.credentials(req, {
            allow: ['user'],
          });
          const requester = credentials.principal.userEntityRef;
          const body = (req.body ?? {}) as InfraPrNotificationBody;

          const action = body.action === 'delete' ? 'delete' : 'create';
          const resourceName = (body.resourceName ?? '').trim();
          const resourceType = (body.resourceType ?? 'infrastructure').trim();
          const namespace = (body.namespace ?? '').trim();
          const repoSlug = (body.repoSlug ?? '').trim();
          const prUrl = (body.prUrl ?? '').trim();
          const reason = (body.reason ?? '').trim();

          if (!resourceName || !prUrl || !isValidGitHubPullRequestUrl(prUrl)) {
            res.status(400).json({
              error:
                'Campos obrigatórios inválidos: informe resourceName e uma prUrl válida de Pull Request no GitHub.',
            });
            return;
          }

          const actionTitle =
            action === 'delete'
              ? `Revisão de PR (Exclusão de Infra): ${resourceType} ${resourceName}`
              : `Revisão de PR (Nova Infra): ${resourceType} ${resourceName}`;

          const actionVerb =
            action === 'delete'
              ? 'abriu um Pull Request para EXCLUIR o'
              : 'solicitou a criação do';

          const details: string[] = [
            `${requester} ${actionVerb} recurso de infraestrutura "${resourceName}" (${resourceType})`,
          ];
          if (namespace) {
            details.push(`no namespace "${namespace}"`);
          }
          if (repoSlug) {
            details.push(`no repositório ${repoSlug}`);
          }
          if (body.prNumber) {
            details.push(`(PR #${body.prNumber})`);
          }
          const reasonSuffix = reason ? ` Motivo informado: "${reason}".` : '';
          const description = `${details.join(' ')}.${reasonSuffix} Revise o Pull Request no GitHub para fazer merge ou recusar.`;

          const recipients = getAdminRecipients();
          await notifications.send({
            recipients: {
              type: 'entity',
              entityRef: recipients,
            },
            payload: {
              title: actionTitle,
              description,
              link: prUrl,
              severity: 'high',
              topic: 'infra-pr-approval',
              scope: `infra-pr-${action}-${resourceName}`,
            },
          });

          logger.info(
            `Notificação de revisão de PR de infra (${action}) enviada para ${recipients.join(', ')} — ${prUrl}`,
          );
          res.status(200).json({ ok: true, recipients });
        });

        httpRouter.use(router);
      },
    });
  },
});

export default infraNotificationsPlugin;
