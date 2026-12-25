import { Entity } from '@backstage/catalog-model';

export interface GitHubRepoApiItem {
  id: number;
  name: string;
  full_name: string;
  owner?: {
    login?: string;
  };
  description: string | null;
  private: boolean;
  archived?: boolean;
  disabled?: boolean;
  language?: string | null;
  topics?: string[];
  default_branch?: string;
  updated_at?: string;
  permissions?: {
    admin?: boolean;
    maintain?: boolean;
    push?: boolean;
    triage?: boolean;
    pull?: boolean;
  };
}

export interface ProjectRepoOption {
  name: string;
  fullName: string;
  description: string;
  isPrivate: boolean;
  language?: string;
  topics: string[];
  defaultBranch?: string;
  inCatalog: boolean;
  catalogStack?: string;
  catalogTitle?: string;
}

export const DEFAULT_EXCLUDED_REPOS = ['idp-templates'];
export const DEFAULT_EXCLUDED_TOPICS = ['idp-templates', 'platform-templates'];

const verifiedReposCache = new Map<string, Set<string>>();

export function getVerifiedCacheKey(host: string, owner: string): string {
  return `${host.toLowerCase()}::${owner.toLowerCase()}`;
}

export function setVerifiedRepos(
  host: string,
  owner: string,
  repoNames: string[],
): void {
  verifiedReposCache.set(
    getVerifiedCacheKey(host, owner),
    new Set(repoNames.map(name => name.toLowerCase())),
  );
}

export function getVerifiedRepos(
  host: string,
  owner: string,
): Set<string> | undefined {
  return verifiedReposCache.get(getVerifiedCacheKey(host, owner));
}

export function clearVerifiedReposCache(): void {
  verifiedReposCache.clear();
}

export function formatProjectRepoUrl(
  host: string,
  owner: string,
  repo: string,
): string {
  const params = new URLSearchParams({ owner, repo });
  return `${host}?${params.toString()}`;
}

export function parseProjectRepoUrl(value?: string): {
  host: string;
  owner: string;
  repo: string;
} | null {
  if (!value || !value.trim()) {
    return null;
  }
  try {
    const url = new URL(`https://${value}`);
    const host = url.host;
    const owner = url.searchParams.get('owner') ?? '';
    const repo = url.searchParams.get('repo') ?? '';
    if (!host || !owner || !repo) {
      return null;
    }
    return { host, owner, repo };
  } catch {
    return null;
  }
}

export function indexCatalogComponentsBySlug(
  entities: Entity[],
): Map<string, { title: string; stack?: string }> {
  const index = new Map<string, { title: string; stack?: string }>();
  for (const entity of entities) {
    const slug = entity.metadata.annotations?.['github.com/project-slug'];
    if (!slug) {
      continue;
    }
    const stack =
      entity.metadata.annotations?.['idp.rodevops.io/stack'] ??
      (typeof entity.spec?.type === 'string' ? entity.spec.type : undefined);
    index.set(slug.toLowerCase(), {
      title: entity.metadata.title ?? entity.metadata.name,
      stack,
    });
  }
  return index;
}

export function buildProjectRepoOptions(params: {
  repos: GitHubRepoApiItem[];
  catalogEntities?: Entity[];
  excludedRepos?: string[];
  excludedTopics?: string[];
  onlyCatalogComponents?: boolean;
}): ProjectRepoOption[] {
  const excludedRepos = new Set(
    (params.excludedRepos ?? DEFAULT_EXCLUDED_REPOS).map(r => r.toLowerCase()),
  );
  const excludedTopics = new Set(
    (params.excludedTopics ?? DEFAULT_EXCLUDED_TOPICS).map(t =>
      t.toLowerCase(),
    ),
  );
  const catalogIndex = indexCatalogComponentsBySlug(
    params.catalogEntities ?? [],
  );

  const options: ProjectRepoOption[] = [];

  for (const repo of params.repos) {
    if (repo.archived || repo.disabled) {
      continue;
    }
    if (repo.permissions && repo.permissions.push === false) {
      continue;
    }
    if (excludedRepos.has(repo.name.toLowerCase())) {
      continue;
    }
    const topics = repo.topics ?? [];
    if (topics.some(t => excludedTopics.has(t.toLowerCase()))) {
      continue;
    }

    const catalogMatch = catalogIndex.get(repo.full_name.toLowerCase());
    if (params.onlyCatalogComponents && !catalogMatch) {
      continue;
    }

    options.push({
      name: repo.name,
      fullName: repo.full_name,
      description: repo.description ?? '',
      isPrivate: repo.private,
      language: repo.language ?? undefined,
      topics,
      defaultBranch: repo.default_branch,
      inCatalog: Boolean(catalogMatch),
      catalogStack: catalogMatch?.stack,
      catalogTitle: catalogMatch?.title,
    });
  }

  return options.sort((a, b) => {
    if (a.inCatalog !== b.inCatalog) {
      return a.inCatalog ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
}

export function matchesRepoQuery(
  option: ProjectRepoOption,
  rawQuery: string,
): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return true;
  }

  const haystacks = [
    option.name,
    option.description,
    option.language ?? '',
    option.catalogStack ?? '',
    option.catalogTitle ?? '',
    ...option.topics,
  ];
  return haystacks.some(item => item.toLowerCase().includes(query));
}

function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) {
    return null;
  }
  const parts = linkHeader.split(',');
  for (const part of parts) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (match) {
      return match[1];
    }
  }
  return null;
}

export function buildCatalogFallbackRepos(
  owner: string,
  catalogEntities: Entity[],
): GitHubRepoApiItem[] {
  const ownerLower = owner.toLowerCase();
  const seen = new Set<string>();
  const repos: GitHubRepoApiItem[] = [];
  let syntheticId = 1;

  for (const entity of catalogEntities) {
    const slug = entity.metadata.annotations?.['github.com/project-slug'];
    if (!slug) {
      continue;
    }
    const [slugOwner, slugRepo] = slug.split('/');
    if (!slugOwner || !slugRepo || slugOwner.toLowerCase() !== ownerLower) {
      continue;
    }
    const key = slugRepo.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    repos.push({
      id: syntheticId++,
      name: slugRepo,
      full_name: `${slugOwner}/${slugRepo}`,
      owner: { login: slugOwner },
      description: entity.metadata.description ?? null,
      private: true,
      archived: false,
      disabled: false,
      topics: entity.metadata.tags ?? [],
    });
  }

  return repos;
}

async function fetchPaginatedGitHubRepos(params: {
  initialUrl: string;
  token: string;
  maxPages: number;
  signal?: AbortSignal;
}): Promise<{
  ok: boolean;
  status: number;
  detail?: string;
  oauthScopes: string[] | null;
  items: GitHubRepoApiItem[];
}> {
  const collected: GitHubRepoApiItem[] = [];
  let nextUrl: string | null = params.initialUrl;
  let page = 0;
  let oauthScopes: string[] | null = null;

  while (nextUrl && page < params.maxPages) {
    page += 1;
    const response = await fetch(nextUrl, {
      headers: {
        Authorization: `Bearer ${params.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: params.signal,
    });

    if (oauthScopes === null) {
      const rawScopes = response.headers.get('x-oauth-scopes');
      if (rawScopes !== null) {
        oauthScopes = rawScopes
          .split(',')
          .map(s => s.trim().toLowerCase())
          .filter(Boolean);
      }
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return {
        ok: false,
        status: response.status,
        detail: detail.slice(0, 160),
        oauthScopes,
        items: collected,
      };
    }

    const batch = (await response.json()) as GitHubRepoApiItem[];
    if (Array.isArray(batch)) {
      collected.push(...batch);
    }
    nextUrl = parseNextLink(response.headers.get('link'));
  }

  return { ok: true, status: 200, oauthScopes, items: collected };
}

export interface FetchGitHubOrgReposResult {
  items: GitHubRepoApiItem[];
  oauthScopes: string[] | null;
  missingRepoScope: boolean;
}

export async function fetchGitHubOrgReposWithMeta(params: {
  owner: string;
  token: string;
  apiBaseUrl?: string;
  maxPages?: number;
  signal?: AbortSignal;
}): Promise<FetchGitHubOrgReposResult> {
  const apiBase = (params.apiBaseUrl ?? 'https://api.github.com').replace(
    /\/+$/,
    '',
  );
  const maxPages = params.maxPages ?? 5;
  const ownerLower = params.owner.toLowerCase();

  // Consulta tanto /user/repos (que retorna repos privados da org mesmo sem read:org
  // ou com membership privada) quanto /orgs/{owner}/repos, mesclando sem duplicatas.
  const [userResult, orgResult] = await Promise.all([
    fetchPaginatedGitHubRepos({
      initialUrl: `${apiBase}/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member`,
      token: params.token,
      maxPages,
      signal: params.signal,
    }),
    fetchPaginatedGitHubRepos({
      initialUrl: `${apiBase}/orgs/${encodeURIComponent(params.owner)}/repos?per_page=100&sort=updated&type=all`,
      token: params.token,
      maxPages,
      signal: params.signal,
    }),
  ]);

  if (!userResult.ok && !orgResult.ok) {
    const failed = orgResult.status !== 200 ? orgResult : userResult;
    throw new Error(
      `Falha ao listar repositórios de ${params.owner} no GitHub (HTTP ${failed.status})${failed.detail ? `: ${failed.detail}` : ''}`,
    );
  }

  const oauthScopes = userResult.oauthScopes ?? orgResult.oauthScopes;
  const missingRepoScope =
    oauthScopes !== null && !oauthScopes.includes('repo');

  const byFullName = new Map<string, GitHubRepoApiItem>();
  for (const repo of userResult.items) {
    const repoOwner =
      repo.owner?.login ?? repo.full_name.split('/')[0] ?? '';
    if (repoOwner.toLowerCase() === ownerLower) {
      byFullName.set(repo.full_name.toLowerCase(), repo);
    }
  }
  for (const repo of orgResult.items) {
    byFullName.set(repo.full_name.toLowerCase(), repo);
  }

  return {
    items: Array.from(byFullName.values()),
    oauthScopes,
    missingRepoScope,
  };
}

export async function fetchGitHubOrgRepos(params: {
  owner: string;
  token: string;
  apiBaseUrl?: string;
  maxPages?: number;
  signal?: AbortSignal;
}): Promise<GitHubRepoApiItem[]> {
  const result = await fetchGitHubOrgReposWithMeta(params);
  return result.items;
}
