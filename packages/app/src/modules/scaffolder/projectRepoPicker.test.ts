import { Entity } from '@backstage/catalog-model';
import { projectRepoPickerValidation } from './ProjectRepoPicker';
import {
  clearRepoAvailabilityCache,
  markRepoAvailability,
  serviceRepoFieldValidation,
} from './ServiceRepoField';
import {
  GitHubRepoApiItem,
  buildCatalogFallbackRepos,
  buildProjectRepoOptions,
  clearVerifiedReposCache,
  fetchGitHubOrgRepos,
  fetchGitHubOrgReposWithMeta,
  formatProjectRepoUrl,
  matchesRepoQuery,
  parseProjectRepoUrl,
  setVerifiedRepos,
} from './projectRepoUtils';

const sampleRepos: GitHubRepoApiItem[] = [
  {
    id: 1,
    name: 'idp-templates',
    full_name: 'Platform-Engineering-Project/idp-templates',
    description: 'Golden paths monorepo',
    private: true,
    archived: false,
    permissions: { push: true },
  },
  {
    id: 2,
    name: 'test-bucket-repo',
    full_name: 'Platform-Engineering-Project/test-bucket-repo',
    description: 'Legacy bucket test project',
    private: true,
    archived: false,
    permissions: { push: true },
  },
  {
    id: 3,
    name: 'go-test-api',
    full_name: 'Platform-Engineering-Project/go-test-api',
    description: 'Orders service in Go',
    private: true,
    archived: false,
    language: 'Go',
    topics: ['idp', 'golang', 'gin'],
    permissions: { push: true },
  },
  {
    id: 4,
    name: 'archived-app',
    full_name: 'Platform-Engineering-Project/archived-app',
    description: 'Old service',
    private: true,
    archived: true,
    permissions: { push: true },
  },
  {
    id: 5,
    name: 'readonly-repo',
    full_name: 'Platform-Engineering-Project/readonly-repo',
    description: 'No write access',
    private: true,
    archived: false,
    permissions: { pull: true, push: false },
  },
];

const sampleCatalogEntities: Entity[] = [
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Component',
    metadata: {
      name: 'go-test-api',
      title: 'Go Test API',
      annotations: {
        'github.com/project-slug': 'Platform-Engineering-Project/go-test-api',
        'idp.rodevops.io/stack': 'go-gin',
      },
    },
    spec: {
      type: 'service',
      owner: 'user:default/rodev-ops',
    },
  },
];

describe('ProjectRepoPicker helpers & validation', () => {
  afterEach(() => {
    clearVerifiedReposCache();
  });

  it('filters out platform repos, archived repos and read-only repos, sorting catalog components first', () => {
    const options = buildProjectRepoOptions({
      repos: sampleRepos,
      catalogEntities: sampleCatalogEntities,
    });

    expect(options.map(o => o.name)).toEqual([
      'go-test-api',
      'test-bucket-repo',
    ]);
    expect(options[0].inCatalog).toBe(true);
    expect(options[0].catalogStack).toBe('go-gin');
    expect(options[1].inCatalog).toBe(false);
  });

  it('supports restricting strictly to catalog components when onlyCatalogComponents is true', () => {
    const options = buildProjectRepoOptions({
      repos: sampleRepos,
      catalogEntities: sampleCatalogEntities,
      onlyCatalogComponents: true,
    });

    expect(options.map(o => o.name)).toEqual(['go-test-api']);
  });

  it('matches search queries across name, description, stack and topics', () => {
    const options = buildProjectRepoOptions({
      repos: sampleRepos,
      catalogEntities: sampleCatalogEntities,
    });

    expect(matchesRepoQuery(options[0], 'go-test')).toBe(true);
    expect(matchesRepoQuery(options[0], 'go-gin')).toBe(true);
    expect(matchesRepoQuery(options[0], 'orders')).toBe(true);
    expect(matchesRepoQuery(options[0], 'python')).toBe(false);
  });

  it('formats and parses Backstage repoUrl values cleanly', () => {
    const formatted = formatProjectRepoUrl(
      'github.com',
      'Platform-Engineering-Project',
      'go-test-api',
    );
    expect(formatted).toBe(
      'github.com?owner=Platform-Engineering-Project&repo=go-test-api',
    );
    expect(parseProjectRepoUrl(formatted)).toEqual({
      host: 'github.com',
      owner: 'Platform-Engineering-Project',
      repo: 'go-test-api',
    });
  });

  it('validates real project repositories and rejects non-existent or platform repos', () => {
    setVerifiedRepos('github.com', 'Platform-Engineering-Project', [
      'go-test-api',
      'test-bucket-repo',
    ]);

    const runValidation = (value: string) => {
      const errors: string[] = [];
      projectRepoPickerValidation(
        value,
        { addError: msg => errors.push(msg) },
        {
          uiSchema: {
            'ui:options': {
              host: 'github.com',
              owner: 'Platform-Engineering-Project',
              excludedRepos: ['idp-templates'],
            },
          },
        },
      );
      return errors;
    };

    expect(runValidation('')).toHaveLength(1);
    expect(
      runValidation(
        'github.com?owner=Platform-Engineering-Project&repo=idp-templates',
      ),
    ).toHaveLength(1);
    expect(
      runValidation(
        'github.com?owner=Platform-Engineering-Project&repo=fake-repo',
      ),
    ).toHaveLength(1);
    expect(
      runValidation('github.com?owner=other-org&repo=go-test-api'),
    ).toHaveLength(1);
    expect(
      runValidation(
        'github.com?owner=Platform-Engineering-Project&repo=go-test-api',
      ),
    ).toEqual([]);
  });

  it('merges /user/repos and /orgs/{org}/repos and deduplicates when /orgs returns empty', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/user/repos')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => [
            {
              id: 10,
              name: 'go-test-api',
              full_name: 'Platform-Engineering-Project/go-test-api',
              owner: { login: 'Platform-Engineering-Project' },
              description: 'Private org repo',
              private: true,
              permissions: { push: true },
            },
            {
              id: 11,
              name: 'personal-repo',
              full_name: 'RoDev-Ops/personal-repo',
              owner: { login: 'RoDev-Ops' },
              description: 'Personal repo (must be filtered out)',
              private: true,
              permissions: { push: true },
            },
          ],
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => [],
      } as Response;
    }) as typeof fetch;

    try {
      const repos = await fetchGitHubOrgRepos({
        owner: 'Platform-Engineering-Project',
        token: 'fake-token',
      });
      expect(repos.map(r => r.name)).toEqual(['go-test-api']);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('detects stale GitHub OAuth token missing repo scope via X-OAuth-Scopes header', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'x-oauth-scopes': 'read:user' }),
      json: async () => [],
    }) as Response) as typeof fetch;

    try {
      const result = await fetchGitHubOrgReposWithMeta({
        owner: 'Platform-Engineering-Project',
        token: 'stale-read-user-token',
      });
      expect(result.missingRepoScope).toBe(true);
      expect(result.oauthScopes).toEqual(['read:user']);
      expect(result.items).toEqual([]);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('builds fallback repository list from catalog Component entities', () => {
    const fallback = buildCatalogFallbackRepos(
      'Platform-Engineering-Project',
      sampleCatalogEntities,
    );
    expect(fallback).toHaveLength(1);
    expect(fallback[0].name).toBe('go-test-api');
    expect(fallback[0].full_name).toBe(
      'Platform-Engineering-Project/go-test-api',
    );
  });
});

describe('ServiceRepoField validation', () => {
  afterEach(() => {
    clearRepoAvailabilityCache();
  });

  it('enforces repository name equal to service name and blocks already-taken repos', () => {
    const run = (value: string, serviceName: string) => {
      const errors: string[] = [];
      serviceRepoFieldValidation(
        value,
        { addError: msg => errors.push(msg) },
        {
          formData: { name: serviceName },
          uiSchema: {
            'ui:options': {
              host: 'github.com',
              owner: 'Platform-Engineering-Project',
              serviceNameField: 'name',
            },
          },
        },
      );
      return errors;
    };

    expect(
      run(
        'github.com?owner=Platform-Engineering-Project&repo=orders-api',
        'orders-api',
      ),
    ).toEqual([]);

    expect(
      run(
        'github.com?owner=Platform-Engineering-Project&repo=different-name',
        'orders-api',
      ),
    ).toHaveLength(1);

    markRepoAvailability(
      'github.com',
      'Platform-Engineering-Project',
      'orders-api',
      true,
    );
    expect(
      run(
        'github.com?owner=Platform-Engineering-Project&repo=orders-api',
        'orders-api',
      ),
    ).toHaveLength(1);
  });
});
