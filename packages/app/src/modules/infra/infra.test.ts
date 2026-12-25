import {
  ANNOTATION_LOCATION,
  Entity,
  RELATION_DEPENDENCY_OF,
} from '@backstage/catalog-model';
import {
  deleteInfraResourceFromGitHub,
  notifyInfraDeletionPr,
  removeResourceDocBlock,
} from './githubDelete';
import {
  canManageInfraResource,
  getTypeMeta,
  groupResourcesByType,
  parseGitSource,
  toInfraResourceInfo,
} from './resourceUtils';

const makeResource = (
  name: string,
  type: string,
  annotations: Record<string, string> = {},
): Entity => ({
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Resource',
  metadata: {
    name,
    namespace: 'default',
    description: `Desc ${name}`,
    tags: ['crossplane', 'sa-east-1'],
    annotations,
  },
  spec: {
    type,
    owner: 'user:default/rodev-ops',
  },
  relations: [
    {
      type: RELATION_DEPENDENCY_OF,
      targetRef: 'component:default/checkout-api',
    },
  ],
});

describe('resourceUtils', () => {
  it('parses explicit GitOps annotations from managed-by-location', () => {
    const entity = makeResource('time-pagamentos-logs-app', 's3-bucket', {
      [ANNOTATION_LOCATION]:
        'url:https://github.com/Platform-Engineering-Project/checkout-api/blob/main/catalog/resources/time-pagamentos/logs-app/catalog-info.yaml',
      'backstage.io/kubernetes-namespace': 'time-pagamentos',
      'idp.rodevops.io/xr-path':
        'crossplane/resources/time-pagamentos/storage-buckets/logs-app/storage-bucket.yaml',
      'idp.rodevops.io/catalog-path':
        'catalog/resources/time-pagamentos/logs-app/catalog-info.yaml',
    });

    const git = parseGitSource(entity);
    expect(git).toEqual({
      owner: 'Platform-Engineering-Project',
      repo: 'checkout-api',
      branch: 'main',
      repoSlug: 'Platform-Engineering-Project/checkout-api',
      repoUrl: 'https://github.com/Platform-Engineering-Project/checkout-api',
      catalogPath:
        'catalog/resources/time-pagamentos/logs-app/catalog-info.yaml',
      xrCandidates: [
        'crossplane/resources/time-pagamentos/storage-buckets/logs-app/storage-bucket.yaml',
      ],
    });
  });

  it('infers XR candidate paths for legacy resources without idp annotations', () => {
    const entity = makeResource('time-pagamentos-pix', 's3-bucket', {
      [ANNOTATION_LOCATION]:
        'url:https://github.com/Platform-Engineering-Project/pix-api/blob/master/catalog/time-pagamentos/pix/catalog-info.yaml',
      'backstage.io/kubernetes-namespace': 'time-pagamentos',
    });

    const git = parseGitSource(entity);
    expect(git?.xrCandidates).toContain(
      'crossplane/resources/time-pagamentos/storage-buckets/pix/storage-bucket.yaml',
    );
    expect(git?.xrCandidates).toContain(
      'crossplane/buckets/time-pagamentos/pix/storage-bucket.yaml',
    );
  });

  it('returns null gitSource for local file resources', () => {
    const entity = makeResource('logs-app', 's3-bucket', {
      [ANNOTATION_LOCATION]: 'file:/tmp/catalog/logs-app.yaml',
    });
    expect(parseGitSource(entity)).toBeNull();
  });

  it('groups resources by type with friendly labels and custom type fallback', () => {
    const items = [
      toInfraResourceInfo(makeResource('b-bucket', 's3-bucket')),
      toInfraResourceInfo(makeResource('a-bucket', 's3-bucket')),
      toInfraResourceInfo(makeResource('orders-db', 'postgres-database')),
      toInfraResourceInfo(makeResource('events-bus', 'kafka-topic')),
    ];

    const groups = groupResourcesByType(items);
    expect(groups.map(g => g.type)).toEqual([
      'postgres-database',
      's3-bucket',
      'kafka-topic',
    ]);
    expect(groups[1].items.map(i => i.name)).toEqual(['a-bucket', 'b-bucket']);
    expect(getTypeMeta('kafka-topic').label).toBe('Kafka Topic');
  });

  it('resolves environment from explicit annotation or namespace suffix', () => {
    const explicitProd = toInfraResourceInfo(
      makeResource('orders-api-prod-main', 'postgres-database', {
        'idp.rodevops.io/environment': 'prod',
        'backstage.io/kubernetes-namespace': 'orders-api-prod',
      }),
    );
    const inferredStaging = toInfraResourceInfo(
      makeResource('orders-api-staging-bucket', 's3-bucket', {
        'backstage.io/kubernetes-namespace': 'orders-api-staging',
      }),
    );
    const inferredDev = toInfraResourceInfo(
      makeResource('orders-api-dev-bucket', 's3-bucket', {
        'backstage.io/kubernetes-namespace': 'orders-api-dev',
      }),
    );
    const legacyUnassigned = toInfraResourceInfo(
      makeResource('legacy-bucket', 's3-bucket', {
        'backstage.io/kubernetes-namespace': 'legacy-app',
      }),
    );

    expect(explicitProd.environment).toBe('prod');
    expect(inferredStaging.environment).toBe('staging');
    expect(inferredDev.environment).toBe('dev');
    expect(legacyUnassigned.environment).toBeUndefined();
  });

  it('enforces team RBAC ownership rules in canManageInfraResource', () => {
    const paymentsDb = { owner: 'group:default/pagamentos' };
    const personalBucket = { owner: 'user:default/alice' };

    // Platform Admin can manage any team's resource
    expect(
      canManageInfraResource(paymentsDb, [
        'user:default/rodev-ops',
        'group:default/platform-admins',
      ]).allowed,
    ).toBe(true);

    // Team member can manage their own team's resource
    expect(
      canManageInfraResource(paymentsDb, [
        'user:default/alice',
        'group:default/pagamentos',
      ]).allowed,
    ).toBe(true);

    // Direct user owner can manage their own resource
    expect(
      canManageInfraResource(personalBucket, ['user:default/alice']).allowed,
    ).toBe(true);

    // Developer from another team is blocked with a clear reason
    const denied = canManageInfraResource(paymentsDb, [
      'user:default/bob',
      'group:default/checkout',
    ]);
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toContain('pagamentos');
  });
});

describe('deleteInfraResourceFromGitHub', () => {
  const makeMockFetch = (existingPaths: string[]) => {
    const calls: { url: string; method: string; body?: unknown }[] = [];

    const fetchFn = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });

      const jsonRes = (data: unknown, status = 200) =>
        ({
          ok: status >= 200 && status < 300,
          status,
          statusText: 'OK',
          json: async () => data,
        }) as Response;

      if (method === 'GET' && url.endsWith('/repos/Org/App')) {
        return jsonRes({ default_branch: 'main' });
      }
      if (method === 'GET' && url.includes('/git/ref/heads/main')) {
        return jsonRes({ object: { sha: 'base-commit-sha' } });
      }
      if (method === 'GET' && url.includes('/git/commits/base-commit-sha')) {
        return jsonRes({ tree: { sha: 'base-tree-sha' } });
      }
      if (method === 'GET' && url.includes('/git/trees/base-tree-sha')) {
        return jsonRes({
          tree: existingPaths.map(path => ({
            path,
            type: 'blob',
            sha: `sha-${path}`,
          })),
        });
      }
      if (method === 'POST' && url.endsWith('/git/trees')) {
        return jsonRes({ sha: 'new-tree-sha' }, 201);
      }
      if (method === 'POST' && url.endsWith('/git/commits')) {
        return jsonRes(
          {
            sha: 'new-commit-sha',
            html_url: 'https://github.com/Org/App/commit/new-commit-sha',
          },
          201,
        );
      }
      if (method === 'POST' && url.endsWith('/git/refs')) {
        return jsonRes({ ref: body.ref }, 201);
      }
      if (method === 'PATCH' && url.includes('/git/refs/heads/main')) {
        return jsonRes({ object: { sha: 'new-commit-sha' } });
      }
      if (method === 'POST' && url.endsWith('/pulls')) {
        return jsonRes(
          { number: 42, html_url: 'https://github.com/Org/App/pull/42' },
          201,
        );
      }

      return jsonRes({ message: 'Not Found' }, 404);
    });

    return { fetchFn: fetchFn as unknown as typeof fetch, calls };
  };

  it('always opens a GitOps deletion PR (never patches main directly) removing XR and catalog files atomically', async () => {
    const xr = 'crossplane/resources/ns/storage-buckets/logs/storage-bucket.yaml';
    const cat = 'catalog/resources/ns/logs/catalog-info.yaml';
    const { fetchFn, calls } = makeMockFetch([xr, cat]);

    const result = await deleteInfraResourceFromGitHub({
      token: 'gho_test',
      owner: 'Org',
      repo: 'App',
      candidateFiles: [xr, 'crossplane/buckets/ns/logs/storage-bucket.yaml', cat],
      resourceName: 'ns-logs',
      resourceType: 's3-bucket',
      namespace: 'ns',
      reason: 'Bucket obsoleto',
      fetchFn,
    });

    expect(result.prNumber).toBe(42);
    expect(result.url).toBe('https://github.com/Org/App/pull/42');
    expect(result.deletedFiles).toEqual([xr, cat]);
    expect(calls.some(c => c.method === 'PATCH')).toBe(false);
    expect(calls.some(c => c.url.endsWith('/pulls'))).toBe(true);

    const treePost = calls.find(
      c => c.method === 'POST' && c.url.endsWith('/git/trees'),
    );
    expect(treePost?.body).toEqual({
      base_tree: 'base-tree-sha',
      tree: [
        { path: xr, mode: '100644', type: 'blob', sha: null },
        { path: cat, mode: '100644', type: 'blob', sha: null },
      ],
    });
  });

  it('notifies platform admins after opening a deletion PR', async () => {
    const received: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchFn = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      received.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? '{}')),
      });
      return { ok: true, status: 200 } as Response;
    });

    const notified = await notifyInfraDeletionPr({
      baseUrl: 'http://localhost:7007/api/infra-notifications',
      fetchFn: fetchFn as unknown as typeof fetch,
      resourceName: 'go-test-api-uploads',
      resourceType: 's3-bucket',
      namespace: 'go-test-api',
      repoSlug: 'Platform-Engineering-Project/go-test-api',
      prUrl: 'https://github.com/Platform-Engineering-Project/go-test-api/pull/7',
      prNumber: 7,
      reason: 'Bucket não utilizado',
    });

    expect(notified).toBe(true);
    expect(received).toEqual([
      {
        url: 'http://localhost:7007/api/infra-notifications/pr-review',
        body: {
          action: 'delete',
          resourceName: 'go-test-api-uploads',
          resourceType: 's3-bucket',
          namespace: 'go-test-api',
          repoSlug: 'Platform-Engineering-Project/go-test-api',
          prUrl: 'https://github.com/Platform-Engineering-Project/go-test-api/pull/7',
          prNumber: 7,
          reason: 'Bucket não utilizado',
        },
      },
    ]);
  });

  it('throws a clear error when none of the target files exist in repo', async () => {
    const { fetchFn } = makeMockFetch(['README.md']);

    await expect(
      deleteInfraResourceFromGitHub({
        token: 'gho_test',
        owner: 'Org',
        repo: 'App',
        candidateFiles: ['catalog/resources/ns/logs/catalog-info.yaml'],
        resourceName: 'ns-logs',
        resourceType: 's3-bucket',
        fetchFn,
      }),
    ).rejects.toThrow(/Nenhum dos arquivos do recurso foi encontrado/);
  });

  it('removes only the target resource block from TechDocs docs/infrastructure.md', () => {
    const md = [
      '# Infraestrutura Alocada',
      '',
      '---',
      '',
      '<!-- idp-resource:start:storage-bucket:orders-dev-uploads -->',
      '### Storage Bucket: `orders-dev-uploads`',
      '<!-- idp-resource:end:storage-bucket:orders-dev-uploads -->',
      '',
      '<!-- idp-resource:start:relational-database:orders-dev-main -->',
      '### Relational Database: `orders-dev-main`',
      '<!-- idp-resource:end:relational-database:orders-dev-main -->',
      '',
    ].join('\n');

    const res = removeResourceDocBlock(md, 'db-orders-dev-main');
    expect(res.removed).toBe(true);
    expect(res.content).toContain('orders-dev-uploads');
    expect(res.content).not.toContain('orders-dev-main');
  });
});
