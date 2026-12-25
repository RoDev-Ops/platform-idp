import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import {
  catalogConditions,
  createCatalogConditionalDecision,
} from '@backstage/plugin-catalog-backend/alpha';
import {
  AuthorizeResult,
  PolicyDecision,
  isResourcePermission,
} from '@backstage/plugin-permission-common';
import {
  PermissionPolicy,
  PolicyQuery,
  PolicyQueryUser,
} from '@backstage/plugin-permission-node';
import { policyExtensionPoint } from '@backstage/plugin-permission-node/alpha';

export const DEFAULT_PLATFORM_ADMIN_REFS = ['group:default/platform-admins'];

const CATALOG_ENTITY_RESOURCE_TYPE = 'catalog-entity';
const CATALOG_ENTITY_DELETE_PERMISSION = 'catalog.entity.delete';
const CATALOG_LOCATION_DELETE_PERMISSION = 'catalog.location.delete';
const CATALOG_INGESTION_MANAGE_PERMISSION = 'catalog.ingestion.manage';

function normalizeRefs(refs: readonly string[] | undefined): Set<string> {
  return new Set(
    (refs ?? [])
      .map(ref => ref.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isPlatformAdmin(
  user: PolicyQueryUser | undefined,
  adminRefs: readonly string[] = DEFAULT_PLATFORM_ADMIN_REFS,
): boolean {
  if (!user) return false;
  const userRefs = normalizeRefs(user.info.ownershipEntityRefs);
  const admins = normalizeRefs(adminRefs);
  for (const ref of admins) {
    if (userRefs.has(ref)) {
      return true;
    }
  }
  return false;
}

/**
 * Política RBAC por time da Internal Developer Platform:
 * - Platform Admins (`group:default/platform-admins`): acesso total (`ALLOW`), incluindo
 *   exclusão de `Component`s e `Location`s.
 * - Usuários não autenticados: bloqueia qualquer mutação (`create`, `update`, `delete`).
 * - Desenvolvedores autenticados da org:
 *   - Leitura e uso de Software Templates (escrita no GitHub já protegida por OAuth + PR) → `ALLOW`.
 *   - Exclusão/unregister de entidades do catálogo (`catalog.entity.delete`) → `CONDITIONAL`,
 *     permitida apenas quando o usuário ou um de seus grupos é `owner` (`isEntityOwner`) **E**
 *     a entidade **não** é `kind: Component` (exclusão de componentes é exclusiva de `platform-admins`).
 *   - Exclusão global de `Location` ou gestão de ingestão (`catalog.location.delete`,
 *     `catalog.ingestion.manage`) → `DENY` (restrito a `platform-admins`).
 */
export class IdpPermissionPolicy implements PermissionPolicy {
  private readonly adminRefs: string[];

  constructor(adminRefs: readonly string[] = DEFAULT_PLATFORM_ADMIN_REFS) {
    this.adminRefs =
      adminRefs.length > 0 ? [...adminRefs] : [...DEFAULT_PLATFORM_ADMIN_REFS];
  }

  async handle(
    request: PolicyQuery,
    user?: PolicyQueryUser,
  ): Promise<PolicyDecision> {
    const { permission } = request;
    const action = permission.attributes?.action;

    if (!user) {
      if (action === 'delete' || action === 'create' || action === 'update') {
        return { result: AuthorizeResult.DENY };
      }
      return { result: AuthorizeResult.ALLOW };
    }

    if (isPlatformAdmin(user, this.adminRefs)) {
      return { result: AuthorizeResult.ALLOW };
    }

    if (
      permission.name === CATALOG_LOCATION_DELETE_PERMISSION ||
      permission.name === CATALOG_INGESTION_MANAGE_PERMISSION
    ) {
      return { result: AuthorizeResult.DENY };
    }

    if (
      permission.name === CATALOG_ENTITY_DELETE_PERMISSION &&
      isResourcePermission(permission, CATALOG_ENTITY_RESOURCE_TYPE)
    ) {
      return createCatalogConditionalDecision(permission, {
        allOf: [
          catalogConditions.isEntityOwner({
            claims: user.info.ownershipEntityRefs,
          }),
          {
            not: catalogConditions.isEntityKind({
              kinds: ['Component'],
            }),
          },
        ],
      });
    }

    return { result: AuthorizeResult.ALLOW };
  }
}

export const idpPermissionPolicyModule = createBackendModule({
  pluginId: 'permission',
  moduleId: 'idp-rbac-policy',
  register(reg) {
    reg.registerInit({
      deps: {
        policy: policyExtensionPoint,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
      },
      async init({ policy, config, logger }) {
        const fromConfig = config.getOptionalStringArray(
          'permission.idp.adminGroups',
        );
        const fromEnv = process.env.IDP_ADMIN_RECIPIENTS?.split(',')
          .map(v => v.trim())
          .filter(Boolean);
        const adminRefs =
          fromConfig && fromConfig.length > 0
            ? fromConfig
            : fromEnv && fromEnv.length > 0
              ? fromEnv
              : DEFAULT_PLATFORM_ADMIN_REFS;

        logger.info(
          `[idp-rbac] Política RBAC ativa (Platform Admins: ${adminRefs.join(', ')})`,
        );
        policy.setPolicy(new IdpPermissionPolicy(adminRefs));
      },
    });
  },
});

export default idpPermissionPolicyModule;
