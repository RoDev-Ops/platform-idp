import {
  AuthorizeResult,
  createPermission,
} from '@backstage/plugin-permission-common';
import { PolicyQueryUser } from '@backstage/plugin-permission-node';
import {
  IdpPermissionPolicy,
  isPlatformAdmin,
} from './idpPermissionPolicy';

const catalogEntityDeletePermission = createPermission({
  name: 'catalog.entity.delete',
  attributes: { action: 'delete' },
  resourceType: 'catalog-entity',
});

const catalogEntityReadPermission = createPermission({
  name: 'catalog.entity.read',
  attributes: { action: 'read' },
  resourceType: 'catalog-entity',
});

const catalogLocationDeletePermission = createPermission({
  name: 'catalog.location.delete',
  attributes: { action: 'delete' },
});

const scaffolderCreatePermission = createPermission({
  name: 'scaffolder.action.execute',
  attributes: { action: 'create' },
});

const makeUser = (
  userEntityRef: string,
  ownershipEntityRefs: string[],
): PolicyQueryUser =>
  ({
    credentials: {} as PolicyQueryUser['credentials'],
    info: {
      userEntityRef,
      ownershipEntityRefs,
    },
  }) as PolicyQueryUser;

describe('IdpPermissionPolicy', () => {
  const policy = new IdpPermissionPolicy(['group:default/platform-admins']);

  const adminUser = makeUser('user:default/rodev-ops', [
    'user:default/rodev-ops',
    'group:default/platform-admins',
  ]);
  const teamDev = makeUser('user:default/alice', [
    'user:default/alice',
    'group:default/pagamentos',
  ]);

  it('identifies platform admins case-insensitively', () => {
    expect(isPlatformAdmin(adminUser)).toBe(true);
    expect(isPlatformAdmin(teamDev)).toBe(false);
    expect(isPlatformAdmin(undefined)).toBe(false);
  });

  it('grants full ALLOW to platform admins for destructive catalog permissions', async () => {
    await expect(
      policy.handle({ permission: catalogEntityDeletePermission }, adminUser),
    ).resolves.toEqual({ result: AuthorizeResult.ALLOW });

    await expect(
      policy.handle({ permission: catalogLocationDeletePermission }, adminUser),
    ).resolves.toEqual({ result: AuthorizeResult.ALLOW });
  });

  it('restricts catalog.entity.delete to non-Component entity owners (CONDITIONAL) for regular developers', async () => {
    const decision = await policy.handle(
      { permission: catalogEntityDeletePermission },
      teamDev,
    );

    expect(decision.result).toBe(AuthorizeResult.CONDITIONAL);
    if (decision.result === AuthorizeResult.CONDITIONAL) {
      expect(decision.resourceType).toBe('catalog-entity');
      expect(decision.conditions).toEqual({
        allOf: [
          {
            rule: 'IS_ENTITY_OWNER',
            resourceType: 'catalog-entity',
            params: {
              claims: ['user:default/alice', 'group:default/pagamentos'],
            },
          },
          {
            not: {
              rule: 'IS_ENTITY_KIND',
              resourceType: 'catalog-entity',
              params: {
                kinds: ['Component'],
              },
            },
          },
        ],
      });
    }
  });

  it('denies global catalog.location.delete for non-admin developers', async () => {
    await expect(
      policy.handle({ permission: catalogLocationDeletePermission }, teamDev),
    ).resolves.toEqual({ result: AuthorizeResult.DENY });
  });

  it('allows read and scaffolder execution for authenticated org developers', async () => {
    await expect(
      policy.handle({ permission: catalogEntityReadPermission }, teamDev),
    ).resolves.toEqual({ result: AuthorizeResult.ALLOW });

    await expect(
      policy.handle({ permission: scaffolderCreatePermission }, teamDev),
    ).resolves.toEqual({ result: AuthorizeResult.ALLOW });
  });

  it('denies mutating actions for unauthenticated requests while keeping read open', async () => {
    await expect(
      policy.handle({ permission: catalogEntityDeletePermission }, undefined),
    ).resolves.toEqual({ result: AuthorizeResult.DENY });

    await expect(
      policy.handle({ permission: scaffolderCreatePermission }, undefined),
    ).resolves.toEqual({ result: AuthorizeResult.DENY });

    await expect(
      policy.handle({ permission: catalogEntityReadPermission }, undefined),
    ).resolves.toEqual({ result: AuthorizeResult.ALLOW });
  });
});
