import {
  ANNOTATION_LOCATION,
  Entity,
  RELATION_DEPENDS_ON,
} from '@backstage/catalog-model';
import { extractComponentDeleteContext } from './componentAdminUtils';

describe('extractComponentDeleteContext', () => {
  it('extracts repoSlug, catalogPath, and linked Resource dependencies', () => {
    const entity: Entity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: {
        uid: 'uid-123',
        name: 'orders-api',
        namespace: 'default',
        annotations: {
          'github.com/project-slug': 'Platform-Engineering-Project/orders-api',
          [ANNOTATION_LOCATION]:
            'url:https://github.com/Platform-Engineering-Project/orders-api/blob/main/catalog-info.yaml',
        },
      },
      spec: {
        type: 'service',
        owner: 'group:default/pagamentos',
      },
      relations: [
        {
          type: RELATION_DEPENDS_ON,
          targetRef: 'resource:default/db-orders-api-dev-main',
        },
        {
          type: RELATION_DEPENDS_ON,
          targetRef: 'component:default/auth-api',
        },
      ],
    };

    expect(extractComponentDeleteContext(entity)).toEqual({
      uid: 'uid-123',
      name: 'orders-api',
      namespace: 'default',
      title: 'orders-api',
      repoSlug: 'Platform-Engineering-Project/orders-api',
      catalogPath: 'catalog-info.yaml',
      linkedResources: ['resource:default/db-orders-api-dev-main'],
      isProtected: false,
    });
  });

  it('marks core platform components as protected', () => {
    const platformEntity: Entity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: {
        uid: 'uid-platform',
        name: 'platform-idp',
        annotations: {
          'github.com/project-slug': 'RoDev-Ops/platform-idp',
        },
      },
    };

    const ctx = extractComponentDeleteContext(platformEntity);
    expect(ctx.isProtected).toBe(true);
  });
});
