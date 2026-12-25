import fs from 'node:fs/promises';
import path from 'node:path';
import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import { Config } from '@backstage/config';
import {
  createTemplateAction,
  scaffolderActionsExtensionPoint,
} from '@backstage/plugin-scaffolder-node';

const GITHUB_API = 'https://api.github.com';

export interface ParsedGitHubRepo {
  owner: string;
  repo: string;
}

export function parseGitHubRepoUrl(repoUrl: string): ParsedGitHubRepo {
  const trimmed = repoUrl.trim();

  // Formato Backstage Scaffolder: github.com?owner=ORG&repo=REPO
  if (trimmed.includes('?')) {
    const query = trimmed.slice(trimmed.indexOf('?') + 1);
    const params = new URLSearchParams(query);
    const owner = params.get('owner')?.trim() ?? '';
    const repo = params.get('repo')?.trim().replace(/\.git$/i, '') ?? '';
    if (owner && repo) {
      return { owner, repo };
    }
  }

  // Fallback para URL HTTP(S) direta: https://github.com/ORG/REPO
  const match = trimmed.match(/github\.com\/([^/]+)\/([^/?#]+)/i);
  if (match) {
    return {
      owner: match[1],
      repo: match[2].replace(/\.git$/i, ''),
    };
  }

  throw new Error(
    `Não foi possível extrair owner/repo de repoUrl "${repoUrl}".`,
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildDefaultInfraDocHeader(repoName: string): string {
  return [
    '# Infraestrutura Alocada',
    '',
    `Esta página registra automaticamente os recursos de infraestrutura gerenciados via **Crossplane + Argo CD** alocados para \`${repoName}\` através dos Software Templates do Backstage.`,
    '',
    '> **Como funciona:** ao solicitar um recurso de infraestrutura (`StorageBucket`, `RelationalDatabase`, etc.) para este repositório no Backstage, uma seção resumida é anexada automaticamente no final desta página dentro do mesmo Pull Request.',
    '',
    '---',
    '',
  ].join('\n');
}

/**
 * Faz append idempotente de uma seção de documentação de recurso no final do arquivo
 * TechDocs (`docs/infrastructure.md`), delimitada por marcadores HTML invisíveis.
 * Se o mesmo `resourceId` já existir no documento, substitui o bloco no local sem duplicar.
 */
export function upsertResourceDocBlock(
  existingContent: string | null,
  resourceId: string,
  blockContent: string,
  repoName: string,
): string {
  const cleanId = resourceId.trim();
  const startMarker = `<!-- idp-resource:start:${cleanId} -->`;
  const endMarker = `<!-- idp-resource:end:${cleanId} -->`;
  const wrappedBlock = `${startMarker}\n${blockContent.trim()}\n${endMarker}`;

  const base =
    existingContent && existingContent.trim().length > 0
      ? existingContent.replace(/\r\n/g, '\n')
      : buildDefaultInfraDocHeader(repoName);

  const markerRegex = new RegExp(
    `${escapeRegExp(startMarker)}[\\s\\S]*?${escapeRegExp(endMarker)}`,
    'm',
  );

  if (markerRegex.test(base)) {
    return `${base.replace(markerRegex, wrappedBlock).trimEnd()}\n`;
  }

  return `${base.trimEnd()}\n\n${wrappedBlock}\n`;
}

/**
 * Garante que `mkdocs.yml` inclua a página de infraestrutura no menu `nav:`.
 * Em repositórios modernos criados pelos templates já existe a entrada e o arquivo não é alterado.
 * Em repositórios legados sem `mkdocs.yml` ou sem `infrastructure.md`, atualiza automaticamente.
 */
export function ensureMkdocsInfraNav(
  existingMkdocs: string | null,
  repoName: string,
  docNavFile = 'infrastructure.md',
): { content: string; changed: boolean } {
  if (!existingMkdocs || existingMkdocs.trim().length === 0) {
    const created = [
      `site_name: ${JSON.stringify(repoName)}`,
      '',
      'plugins:',
      '  - techdocs-core',
      '',
      'nav:',
      `  - Infraestrutura Alocada: ${docNavFile}`,
      '',
    ].join('\n');
    return { content: created, changed: true };
  }

  const normalized = existingMkdocs.replace(/\r\n/g, '\n');
  if (normalized.includes(docNavFile)) {
    return { content: normalized, changed: false };
  }

  if (/^nav:\s*$/m.test(normalized)) {
    return {
      content: `${normalized.trimEnd()}\n  - Infraestrutura Alocada: ${docNavFile}\n`,
      changed: true,
    };
  }

  return {
    content: `${normalized.trimEnd()}\n\nnav:\n  - Infraestrutura Alocada: ${docNavFile}\n`,
    changed: true,
  };
}

async function fetchGitHubFile(
  fetchFn: typeof fetch,
  token: string | undefined,
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
): Promise<string | null> {
  const encodedPath = filePath
    .split('/')
    .map(seg => encodeURIComponent(seg))
    .join('/');
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetchFn(
    `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
    { headers },
  );

  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error(
      `Falha ao ler ${filePath} em ${owner}/${repo}@${branch} (HTTP ${res.status}).`,
    );
  }

  const data = (await res.json()) as { content?: string; encoding?: string };
  if (typeof data.content !== 'string') {
    return null;
  }
  if (data.encoding === 'base64') {
    return Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString(
      'utf8',
    );
  }
  return data.content;
}

async function resolveDefaultBranch(
  fetchFn: typeof fetch,
  token: string | undefined,
  owner: string,
  repo: string,
): Promise<string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetchFn(
    `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { headers },
  );
  if (!res.ok) {
    throw new Error(
      `Falha ao consultar repositório ${owner}/${repo} no GitHub (HTTP ${res.status}).`,
    );
  }
  const data = (await res.json()) as { default_branch?: string };
  return data.default_branch || 'main';
}

function getFallbackGitHubToken(config: Config): string | undefined {
  const githubConfigs = config.getOptionalConfigArray('integrations.github');
  const first = githubConfigs?.[0];
  return first?.getOptionalString('token') || process.env.GITHUB_TOKEN;
}

export function createAppendTechDocsResourceAction(options: {
  config: Config;
  fetchFn?: typeof fetch;
}) {
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);

  return createTemplateAction({
    id: 'idp:techdocs:append-resource',
    description:
      'Anexa (append idempotente) a documentação de um recurso de infraestrutura alocado ao final do TechDocs (docs/infrastructure.md) do repositório de destino antes de abrir o Pull Request.',
    supportsDryRun: true,
    schema: {
      input: {
        repoUrl: z =>
          z.string({
            description:
              'URL de repositório no formato Scaffolder (github.com?owner=...&repo=...)',
          }),
        targetBranch: z =>
          z
            .string({
              description:
                'Branch base para leitura do TechDocs existente (padrão: default_branch do repo)',
            })
            .optional(),
        token: z =>
          z
            .string({
              description:
                'Token GitHub (OAuth do usuário) para ler o TechDocs existente',
            })
            .optional(),
        docPath: z =>
          z
            .string({
              description:
                'Caminho do arquivo TechDocs alvo (padrão: docs/infrastructure.md)',
            })
            .optional(),
        resourceId: z =>
          z.string({
            description:
              'Identificador único do bloco no documento (ex.: storage-bucket:app-dev-uploads)',
          }),
        sourceFile: z =>
          z
            .string({
              description:
                'Arquivo temporário renderizado no workspace cujo conteúdo será anexado e depois removido do workspace',
            })
            .optional(),
        content: z =>
          z
            .string({
              description:
                'Conteúdo Markdown inline a ser anexado (usado se sourceFile não for informado)',
            })
            .optional(),
      },
      output: {
        docPath: z =>
          z.string({
            description: 'Caminho do arquivo TechDocs atualizado no workspace',
          }),
        updatedMkdocs: z =>
          z.boolean({
            description: 'Indica se mkdocs.yml foi criado ou atualizado',
          }),
      },
    },
    async handler(ctx) {
      const { owner, repo } = parseGitHubRepoUrl(ctx.input.repoUrl);
      const docPath = (ctx.input.docPath || 'docs/infrastructure.md').replace(
        /^\/+/,
        '',
      );
      const token =
        ctx.input.token?.trim() || getFallbackGitHubToken(options.config);

      let blockContent = ctx.input.content ?? '';
      if (ctx.input.sourceFile) {
        const srcFull = path.resolve(ctx.workspacePath, ctx.input.sourceFile);
        blockContent = await fs.readFile(srcFull, 'utf8');
        await fs.rm(srcFull, { force: true });
      }

      if (!blockContent.trim()) {
        throw new Error(
          'Conteúdo da documentação do recurso está vazio (informe sourceFile ou content).',
        );
      }

      const branch =
        ctx.input.targetBranch?.trim() ||
        (await resolveDefaultBranch(fetchFn, token, owner, repo));

      ctx.logger.info(
        `[idp:techdocs:append-resource] Lendo ${docPath} de ${owner}/${repo}@${branch}`,
      );

      const existingDoc = await fetchGitHubFile(
        fetchFn,
        token,
        owner,
        repo,
        branch,
        docPath,
      );
      const updatedDoc = upsertResourceDocBlock(
        existingDoc,
        ctx.input.resourceId,
        blockContent,
        repo,
      );

      const outDocFull = path.resolve(ctx.workspacePath, docPath);
      await fs.mkdir(path.dirname(outDocFull), { recursive: true });
      await fs.writeFile(outDocFull, updatedDoc, 'utf8');

      // Garante entrada no mkdocs.yml se for repositório legado
      let updatedMkdocs = false;
      const docNavFile = docPath.replace(/^docs\//, '');
      const existingMkdocs = await fetchGitHubFile(
        fetchFn,
        token,
        owner,
        repo,
        branch,
        'mkdocs.yml',
      );
      const mkdocsRes = ensureMkdocsInfraNav(existingMkdocs, repo, docNavFile);
      if (mkdocsRes.changed) {
        const mkdocsOut = path.resolve(ctx.workspacePath, 'mkdocs.yml');
        await fs.writeFile(mkdocsOut, mkdocsRes.content, 'utf8');
        updatedMkdocs = true;
        ctx.logger.info(
          `[idp:techdocs:append-resource] mkdocs.yml atualizado para incluir ${docNavFile}`,
        );
      }

      ctx.output('docPath', docPath);
      ctx.output('updatedMkdocs', updatedMkdocs);
    },
  });
}

export const scaffolderModuleTechDocsAppend = createBackendModule({
  pluginId: 'scaffolder',
  moduleId: 'idp-techdocs-append',
  register(reg) {
    reg.registerInit({
      deps: {
        scaffolder: scaffolderActionsExtensionPoint,
        config: coreServices.rootConfig,
      },
      async init({ scaffolder, config }) {
        scaffolder.addActions(createAppendTechDocsResourceAction({ config }));
      },
    });
  },
});

export default scaffolderModuleTechDocsAppend;
