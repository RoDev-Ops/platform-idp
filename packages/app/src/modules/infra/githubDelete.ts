export interface DeleteResourceParams {
  token: string;
  owner: string;
  repo: string;
  branch?: string;
  candidateFiles: string[];
  resourceName: string;
  resourceType: string;
  namespace?: string;
  reason?: string;
  fetchFn?: typeof fetch;
}

export interface DeleteResourceResult {
  url: string;
  branch: string;
  prNumber: number;
  deletedFiles: string[];
  adminsNotified?: boolean;
}

export interface NotifyInfraDeletionPrParams {
  baseUrl: string;
  fetchFn: typeof fetch;
  resourceName: string;
  resourceType: string;
  namespace?: string;
  repoSlug: string;
  prUrl: string;
  prNumber: number;
  reason?: string;
}

interface GitHubTreeEntry {
  path: string;
  type: string;
  sha: string;
}

const GITHUB_API = 'https://api.github.com';

async function ghRequest<T>(
  fetchFn: typeof fetch,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetchFn(`${GITHUB_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (!res.ok) {
    let apiMessage = '';
    try {
      const body = (await res.json()) as { message?: string };
      apiMessage = body?.message ?? '';
    } catch {
      // ignore non-JSON error body
    }

    if (res.status === 401) {
      throw new Error(
        'Sessão GitHub expirada ou sem autorização. Refaça a autenticação e tente novamente.',
      );
    }
    if (res.status === 403) {
      throw new Error(
        `Sem permissão no repositório GitHub (${apiMessage || 'HTTP 403'}). Verifique se você tem acesso de escrita para abrir Pull Requests neste repositório.`,
      );
    }
    if (res.status === 404) {
      throw new Error(
        `Repositório ou branch não encontrado no GitHub (${apiMessage || 'HTTP 404'}).`,
      );
    }
    if (res.status === 422) {
      throw new Error(
        `GitHub recusou a operação (${apiMessage || 'HTTP 422'}). Verifique se já existe um PR/branch de remoção aberto.`,
      );
    }
    throw new Error(
      `Erro na API do GitHub (HTTP ${res.status}): ${apiMessage || res.statusText}`,
    );
  }

  return (await res.json()) as T;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Remove um bloco de documentação de recurso previamente anexado em `docs/infrastructure.md`
 * (delimitado por `<!-- idp-resource:start:<tipo>:<nome> --> ... <!-- idp-resource:end:... -->`).
 */
export function removeResourceDocBlock(
  markdown: string,
  resourceName: string,
): { content: string; removed: boolean } {
  const candidates = [
    resourceName.trim(),
    resourceName.trim().replace(/^db-/, ''),
  ].filter(Boolean);

  let updated = markdown.replace(/\r\n/g, '\n');
  let removed = false;

  for (const name of [...new Set(candidates)]) {
    const escaped = escapeRegExp(name);
    const re = new RegExp(
      `\\n*<!-- idp-resource:start:[^\\s>]*:${escaped} -->[\\s\\S]*?<!-- idp-resource:end:[^\\s>]*:${escaped} -->\\n*`,
      'g',
    );
    if (re.test(updated)) {
      updated = updated.replace(re, '\n\n');
      removed = true;
    }
  }

  return {
    content: `${updated.trimEnd()}\n`,
    removed,
  };
}

function sanitizeBranchSegment(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/**
 * Solicita a exclusão de um recurso de infraestrutura via GitOps abrindo sempre
 * um Pull Request no repositório GitHub de origem, deletando o manifesto Crossplane (XR)
 * e o catalog-info.yaml em um único commit atômico para revisão dos Platform Admins.
 */
export async function deleteInfraResourceFromGitHub(
  params: DeleteResourceParams,
): Promise<DeleteResourceResult> {
  const {
    token,
    owner,
    repo,
    candidateFiles,
    resourceName,
    resourceType,
    namespace,
    reason,
    fetchFn = globalThis.fetch.bind(globalThis),
  } = params;

  const repoPrefix = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  // 1. Resolve a branch base do repositório
  const repoInfo = await ghRequest<{ default_branch: string }>(
    fetchFn,
    token,
    repoPrefix,
  );
  const baseBranch = params.branch || repoInfo.default_branch;

  // 2. Obtém o commit e a tree atuais da branch base
  const refInfo = await ghRequest<{ object: { sha: string } }>(
    fetchFn,
    token,
    `${repoPrefix}/git/ref/heads/${encodeURIComponent(baseBranch)}`,
  );
  const baseCommitSha = refInfo.object.sha;

  const commitInfo = await ghRequest<{ tree: { sha: string } }>(
    fetchFn,
    token,
    `${repoPrefix}/git/commits/${baseCommitSha}`,
  );
  const baseTreeSha = commitInfo.tree.sha;

  // 3. Verifica quais arquivos candidatos existem na tree atual
  const treeInfo = await ghRequest<{ tree: GitHubTreeEntry[] }>(
    fetchFn,
    token,
    `${repoPrefix}/git/trees/${baseTreeSha}?recursive=1`,
  );
  const existingEntries = new Map(
    treeInfo.tree
      .filter(entry => entry.type === 'blob')
      .map(e => [e.path, e.sha]),
  );
  const filesToDelete = [...new Set(candidateFiles)].filter(p =>
    existingEntries.has(p),
  );

  if (filesToDelete.length === 0) {
    throw new Error(
      `Nenhum dos arquivos do recurso foi encontrado na branch '${baseBranch}' de ${owner}/${repo}. Talvez o recurso já tenha sido removido no Git e o catálogo ainda esteja sincronizando.`,
    );
  }

  // 3b. Se o repositório tiver `docs/infrastructure.md` com bloco deste recurso,
  // remove também a seção do TechDocs no mesmo commit atômico de exclusão.
  const treeUpdates: Array<{
    path: string;
    mode: string;
    type: string;
    sha?: string | null;
    content?: string;
  }> = filesToDelete.map(path => ({
    path,
    mode: '100644',
    type: 'blob',
    sha: null,
  }));

  const infraDocPath = 'docs/infrastructure.md';
  const infraDocSha = existingEntries.get(infraDocPath);
  let cleanedTechDocs = false;
  if (infraDocSha) {
    try {
      const blob = await ghRequest<{ content?: string; encoding?: string }>(
        fetchFn,
        token,
        `${repoPrefix}/git/blobs/${infraDocSha}`,
      );
      if (typeof blob.content === 'string') {
        const raw =
          blob.encoding === 'base64'
            ? atob(blob.content.replace(/\n/g, ''))
            : blob.content;
        // Decode UTF-8 safely from base64 bytes
        const decoded =
          blob.encoding === 'base64'
            ? new TextDecoder().decode(
                Uint8Array.from(raw, c => c.charCodeAt(0)),
              )
            : raw;
        const result = removeResourceDocBlock(decoded, resourceName);
        if (result.removed) {
          treeUpdates.push({
            path: infraDocPath,
            mode: '100644',
            type: 'blob',
            content: result.content,
          });
          cleanedTechDocs = true;
        }
      }
    } catch {
      // Falha ao limpar TechDocs não deve bloquear a exclusão do recurso
    }
  }

  // 4. Cria uma nova Git tree marcando os arquivos como deletados (sha: null) + TechDocs atualizado
  const newTree = await ghRequest<{ sha: string }>(
    fetchFn,
    token,
    `${repoPrefix}/git/trees`,
    {
      method: 'POST',
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeUpdates,
      }),
    },
  );

  // 5. Cria o commit atômico de remoção
  const trimmedReason = reason?.trim();
  const commitMessage = [
    `chore(infra): remover ${resourceType} ${resourceName}`,
    trimmedReason ? `\nMotivo: ${trimmedReason}` : '',
    `\nArquivos removidos:\n${filesToDelete.map(f => `- ${f}`).join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n');

  const newCommit = await ghRequest<{ sha: string; html_url: string }>(
    fetchFn,
    token,
    `${repoPrefix}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({
        message: commitMessage,
        tree: newTree.sha,
        parents: [baseCommitSha],
      }),
    },
  );

  // 6. Cria branch dedicada e abre Pull Request GitOps (nunca commita direto na main)
  const suffix = Date.now().toString(36).slice(-5);
  const headBranch = `idp/delete-${sanitizeBranchSegment(resourceName)}-${suffix}`;

  await ghRequest(fetchFn, token, `${repoPrefix}/git/refs`, {
    method: 'POST',
    body: JSON.stringify({
      ref: `refs/heads/${headBranch}`,
      sha: newCommit.sha,
    }),
  });

  const prBody = [
    `## Exclusão de Recurso de Infraestrutura (Self-Service IdP)`,
    '',
    `Solicitada pela tela **Infraestrutura** do Backstage. Os **Platform Admins** foram notificados para revisar e decidir pelo merge ou recusa.`,
    '',
    `| Campo | Valor |`,
    `| --- | --- |`,
    `| **Recurso** | \`${resourceName}\` |`,
    `| **Tipo** | \`${resourceType}\` |`,
    namespace ? `| **Namespace K8s** | \`${namespace}\` |` : null,
    trimmedReason ? `| **Motivo** | ${trimmedReason} |` : null,
    '',
    `### Arquivos removidos`,
    ...filesToDelete.map(f => `- \`${f}\``),
    cleanedTechDocs
      ? `\n### Documentação atualizada\n- \`${infraDocPath}\` (seção do recurso removida automaticamente do TechDocs)`
      : null,
    '',
    `> Após aprovação e merge deste PR:`,
    `> 1. O **Argo CD** (\`prune: true\`) removerá o XR do cluster Kubernetes e o **Crossplane** desalocará o recurso.`,
    `> 2. O **Backstage** removerá a entidade do catálogo automaticamente na próxima sincronização.`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const pr = await ghRequest<{ number: number; html_url: string }>(
    fetchFn,
    token,
    `${repoPrefix}/pulls`,
    {
      method: 'POST',
      body: JSON.stringify({
        title: `chore(infra): remover ${resourceType} ${resourceName}`,
        head: headBranch,
        base: baseBranch,
        body: prBody,
      }),
    },
  );

  return {
    branch: headBranch,
    prNumber: pr.number,
    url: pr.html_url,
    deletedFiles: filesToDelete,
  };
}

/**
 * Dispara a notificação de revisão de PR de exclusão para os Platform Admins no Backstage.
 */
export async function notifyInfraDeletionPr(
  params: NotifyInfraDeletionPrParams,
): Promise<boolean> {
  try {
    const res = await params.fetchFn(`${params.baseUrl}/pr-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'delete',
        resourceName: params.resourceName,
        resourceType: params.resourceType,
        namespace: params.namespace,
        repoSlug: params.repoSlug,
        prUrl: params.prUrl,
        prNumber: params.prNumber,
        reason: params.reason,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
