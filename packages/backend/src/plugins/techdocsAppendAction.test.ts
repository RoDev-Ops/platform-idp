import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ConfigReader } from '@backstage/config';
import {
  createAppendTechDocsResourceAction,
  ensureMkdocsInfraNav,
  parseGitHubRepoUrl,
  upsertResourceDocBlock,
} from './techdocsAppendAction';

describe('techdocsAppendAction helpers', () => {
  it('parses Scaffolder repoUrl and HTTPS GitHub URLs', () => {
    expect(
      parseGitHubRepoUrl(
        'github.com?owner=Platform-Engineering-Project&repo=orders-api',
      ),
    ).toEqual({ owner: 'Platform-Engineering-Project', repo: 'orders-api' });

    expect(
      parseGitHubRepoUrl('https://github.com/Platform-Engineering-Project/orders-api.git'),
    ).toEqual({ owner: 'Platform-Engineering-Project', repo: 'orders-api' });
  });

  it('appends new resource blocks at the end and updates existing blocks idempotently', () => {
    const initial = upsertResourceDocBlock(
      null,
      'storage-bucket:orders-api-dev-uploads',
      '### Storage Bucket: `orders-api-dev-uploads`\nBucket de uploads.',
      'orders-api',
    );
    expect(initial).toContain('# Infraestrutura Alocada');
    expect(initial).toContain('<!-- idp-resource:start:storage-bucket:orders-api-dev-uploads -->');

    const withSecond = upsertResourceDocBlock(
      initial,
      'relational-database:orders-api-dev-main',
      '### Relational Database: `orders-api-dev-main`\nPostgreSQL 16.',
      'orders-api',
    );
    const idxBucket = withSecond.indexOf('storage-bucket:orders-api-dev-uploads');
    const idxDb = withSecond.indexOf('relational-database:orders-api-dev-main');
    expect(idxBucket).toBeGreaterThan(-1);
    expect(idxDb).toBeGreaterThan(idxBucket);

    // Re-running same resourceId updates in-place without duplicating
    const updatedFirst = upsertResourceDocBlock(
      withSecond,
      'storage-bucket:orders-api-dev-uploads',
      '### Storage Bucket: `orders-api-dev-uploads`\nBucket atualizado.',
      'orders-api',
    );
    expect(
      updatedFirst.match(/idp-resource:start:storage-bucket:orders-api-dev-uploads/g),
    ).toHaveLength(1);
    expect(updatedFirst).toContain('Bucket atualizado.');
    expect(updatedFirst).toContain('PostgreSQL 16.');
  });

  it('ensures mkdocs.yml nav includes infrastructure.md only when missing', () => {
    const alreadyPresent = ensureMkdocsInfraNav(
      'site_name: demo\nnav:\n  - Visão Geral: index.md\n  - Infraestrutura Alocada: infrastructure.md\n',
      'demo',
    );
    expect(alreadyPresent.changed).toBe(false);

    const legacyNav = ensureMkdocsInfraNav(
      'site_name: demo\nplugins:\n  - techdocs-core\nnav:\n  - Visão Geral: index.md\n',
      'demo',
    );
    expect(legacyNav.changed).toBe(true);
    expect(legacyNav.content).toContain('- Infraestrutura Alocada: infrastructure.md');

    const brandNew = ensureMkdocsInfraNav(null, 'legacy-repo');
    expect(brandNew.changed).toBe(true);
    expect(brandNew.content).toContain('site_name: "legacy-repo"');
    expect(brandNew.content).toContain('- techdocs-core');
  });
});

describe('createAppendTechDocsResourceAction handler', () => {
  let workspaceDir: string;

  beforeEach(async () => {
    workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'idp-td-'));
  });

  afterEach(async () => {
    await fs.rm(workspaceDir, { recursive: true, force: true });
  });

  it('fetches existing docs/infrastructure.md, appends sourceFile, deletes temp sourceFile, and skips unchanged mkdocs.yml', async () => {
    const existingDoc = '# Infraestrutura Alocada\n\n---\n\n<!-- idp-resource:start:storage-bucket:orders-dev-a -->\n### Bucket A\n<!-- idp-resource:end:storage-bucket:orders-dev-a -->\n';
    const existingMkdocs = 'site_name: orders\nplugins:\n  - techdocs-core\nnav:\n  - Visão Geral: index.md\n  - Infraestrutura Alocada: infrastructure.md\n';

    const mockFetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/repos/Org/orders')) {
        return { ok: true, status: 200, json: async () => ({ default_branch: 'main' }) } as Response;
      }
      if (url.includes('/contents/docs/infrastructure.md')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            encoding: 'base64',
            content: Buffer.from(existingDoc).toString('base64'),
          }),
        } as Response;
      }
      if (url.includes('/contents/mkdocs.yml')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            encoding: 'base64',
            content: Buffer.from(existingMkdocs).toString('base64'),
          }),
        } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    });

    const sourceFile = '.idp-resource-doc.md';
    await fs.writeFile(
      path.join(workspaceDir, sourceFile),
      '### Relational Database: `orders-dev-main`\nPostgreSQL 16 em sa-east-1.',
      'utf8',
    );

    const action = createAppendTechDocsResourceAction({
      config: new ConfigReader({}),
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const outputs: Record<string, unknown> = {};
    await action.handler({
      input: {
        repoUrl: 'github.com?owner=Org&repo=orders',
        resourceId: 'relational-database:orders-dev-main',
        sourceFile,
        token: 'gho_test',
      },
      workspacePath: workspaceDir,
      logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } as any,
      output: (k: string, v: unknown) => {
        outputs[k] = v;
      },
    } as any);

    expect(outputs).toEqual({
      docPath: 'docs/infrastructure.md',
      updatedMkdocs: false,
    });

    // Temp sourceFile removed so it is never committed to GitHub
    await expect(fs.stat(path.join(workspaceDir, sourceFile))).rejects.toThrow();

    const finalDoc = await fs.readFile(
      path.join(workspaceDir, 'docs/infrastructure.md'),
      'utf8',
    );
    expect(finalDoc).toContain('### Bucket A');
    expect(finalDoc).toContain('### Relational Database: `orders-dev-main`');
    expect(finalDoc.indexOf('Bucket A')).toBeLessThan(
      finalDoc.indexOf('orders-dev-main'),
    );
  });
});
