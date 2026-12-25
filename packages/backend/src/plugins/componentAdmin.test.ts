import {
  executeAdminComponentDeletion,
  isProtectedComponentTarget,
  parseRepoSlug,
} from './componentAdmin';

describe('componentAdmin helpers & deletion flow', () => {
  it('protects platform core components and repositories from deletion', () => {
    expect(isProtectedComponentTarget('platform-idp')).toBe(true);
    expect(
      isProtectedComponentTarget('my-svc', 'Platform-Engineering-Project/idp-templates'),
    ).toBe(true);
    expect(
      isProtectedComponentTarget('orders-api', 'Platform-Engineering-Project/orders-api'),
    ).toBe(false);
  });

  it('parses valid owner/repo slugs', () => {
    expect(parseRepoSlug('Platform-Engineering-Project/orders-api')).toEqual({
      owner: 'Platform-Engineering-Project',
      repo: 'orders-api',
    });
    expect(parseRepoSlug('invalid-slug')).toBeNull();
  });

  it('rejects deleting protected platform components', async () => {
    await expect(
      executeAdminComponentDeletion({
        body: {
          entityUid: 'uid-1',
          componentName: 'platform-idp',
          mode: 'catalog-only',
        },
        performedBy: 'user:default/rodev-ops',
        allowedOrg: 'Platform-Engineering-Project',
        catalogBaseUrl: 'http://localhost:7007/api/catalog',
        catalogAuthToken: 'tok',
      }),
    ).rejects.toThrow(/protegido pela plataforma/i);
  });

  it('rejects GitHub operations outside the configured organization', async () => {
    await expect(
      executeAdminComponentDeletion({
        body: {
          entityUid: 'uid-2',
          componentName: 'external-svc',
          mode: 'remove-catalog-file',
          repoSlug: 'Another-Org/external-svc',
        },
        performedBy: 'user:default/rodev-ops',
        allowedOrg: 'Platform-Engineering-Project',
        backendGithubToken: 'ghp_test',
        catalogBaseUrl: 'http://localhost:7007/api/catalog',
        catalogAuthToken: 'tok',
      }),
    ).rejects.toThrow(/apenas para repositórios da organização/i);
  });

  it('removes catalog-info.yaml on GitHub and deletes the entity from catalog in remove-catalog-file mode', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const mockFetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method });

      if (method === 'GET' && url.includes('/contents/catalog-info.yaml')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ sha: 'file-sha-123' }),
        } as Response;
      }
      if (method === 'DELETE' && url.includes('/contents/catalog-info.yaml')) {
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }
      if (method === 'DELETE' && url.includes('/entities/by-uid/uid-orders')) {
        return { ok: true, status: 204, text: async () => '' } as Response;
      }
      return { ok: false, status: 404, text: async () => 'Not found' } as Response;
    });

    const outcome = await executeAdminComponentDeletion({
      body: {
        entityUid: 'uid-orders',
        componentName: 'orders-api',
        mode: 'remove-catalog-file',
        repoSlug: 'Platform-Engineering-Project/orders-api',
        reason: 'Serviço descontinuado',
      },
      performedBy: 'user:default/rodev-ops',
      allowedOrg: 'Platform-Engineering-Project',
      backendGithubToken: 'ghp_test',
      catalogBaseUrl: 'http://localhost:7007/api/catalog',
      catalogAuthToken: 'cat_tok',
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    expect(outcome).toEqual({
      ok: true,
      mode: 'remove-catalog-file',
      componentName: 'orders-api',
      catalogRemoved: true,
      githubAction:
        'catalog-info.yaml removido de Platform-Engineering-Project/orders-api',
      performedBy: 'user:default/rodev-ops',
    });
    expect(calls.map(c => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.github.com/repos/Platform-Engineering-Project/orders-api/contents/catalog-info.yaml',
      'DELETE https://api.github.com/repos/Platform-Engineering-Project/orders-api/contents/catalog-info.yaml',
      'DELETE http://localhost:7007/api/catalog/entities/by-uid/uid-orders',
    ]);
  });

  it('returns clear error when GitHub denies delete-repo due to missing delete_repo scope', async () => {
    const mockFetch = jest.fn(async () => ({
      ok: false,
      status: 403,
      text: async () => '{"message":"Must have admin rights to Repository."}',
    })) as unknown as typeof fetch;

    await expect(
      executeAdminComponentDeletion({
        body: {
          entityUid: 'uid-orders',
          componentName: 'orders-api',
          mode: 'delete-repo',
          repoSlug: 'Platform-Engineering-Project/orders-api',
        },
        performedBy: 'user:default/rodev-ops',
        allowedOrg: 'Platform-Engineering-Project',
        backendGithubToken: 'ghp_no_delete_scope',
        catalogBaseUrl: 'http://localhost:7007/api/catalog',
        catalogAuthToken: 'cat_tok',
        fetchFn: mockFetch,
      }),
    ).rejects.toThrow(/delete_repo/i);
  });

  it('deletes entity only from catalog in catalog-only mode without calling GitHub', async () => {
    const calls: string[] = [];
    const mockFetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return { ok: true, status: 204, text: async () => '' } as Response;
    }) as unknown as typeof fetch;

    const outcome = await executeAdminComponentDeletion({
      body: {
        entityUid: 'uid-local',
        componentName: 'demo-local',
        mode: 'catalog-only',
      },
      performedBy: 'user:default/rodev-ops',
      allowedOrg: 'Platform-Engineering-Project',
      catalogBaseUrl: 'http://localhost:7007/api/catalog',
      catalogAuthToken: 'cat_tok',
      fetchFn: mockFetch,
    });

    expect(outcome.catalogRemoved).toBe(true);
    expect(calls).toEqual([
      'DELETE http://localhost:7007/api/catalog/entities/by-uid/uid-local',
    ]);
  });
});
