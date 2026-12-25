/*
 * Hi!
 *
 * Note that this is an EXAMPLE Backstage backend. Please check the README.
 *
 * Happy hacking!
 */

import { createBackend } from '@backstage/backend-defaults';

const backend = createBackend();

backend.add(import('@backstage/plugin-app-backend'));
backend.add(import('@backstage/plugin-proxy-backend'));

// scaffolder plugin
backend.add(import('@backstage/plugin-scaffolder-backend'));
backend.add(import('@backstage/plugin-scaffolder-backend-module-github'));
backend.add(
  import('@backstage/plugin-scaffolder-backend-module-notifications'),
);
backend.add(import('./plugins/techdocsAppendAction'));

// techdocs plugin
backend.add(import('@backstage/plugin-techdocs-backend'));

// auth plugin
backend.add(import('@backstage/plugin-auth-backend'));
// See https://backstage.io/docs/backend-system/building-backends/migrating#the-auth-plugin
backend.add(import('@backstage/plugin-auth-backend-module-github-provider'));

// catalog plugin
backend.add(import('@backstage/plugin-catalog-backend'));
backend.add(
  import('@backstage/plugin-catalog-backend-module-scaffolder-entity-model'),
);

// Importa usuários e times da org do GitHub como entidades User/Group
backend.add(import('@backstage/plugin-catalog-backend-module-github'));
backend.add(import('@backstage/plugin-catalog-backend-module-github-org'));

// See https://backstage.io/docs/features/software-catalog/configuration#subscribing-to-catalog-errors
backend.add(import('@backstage/plugin-catalog-backend-module-logs'));

// permission plugin (RBAC por time + Platform Admins)
backend.add(import('@backstage/plugin-permission-backend'));
backend.add(import('./plugins/idpPermissionPolicy'));

// search plugin
backend.add(import('@backstage/plugin-search-backend'));

// search engine
// See https://backstage.io/docs/features/search/search-engines
backend.add(import('@backstage/plugin-search-backend-module-pg'));

// search collators
backend.add(import('@backstage/plugin-search-backend-module-catalog'));
backend.add(import('@backstage/plugin-search-backend-module-techdocs'));

// kubernetes plugin: ativo localmente quando K8S_URL/K8S_SA_TOKEN estão definidos
// (`eval "$(scripts/k8s-env.sh)"`) OU automaticamente dentro de um Pod Kubernetes
// (onde kubelet injeta KUBERNETES_SERVICE_HOST + ServiceAccount token).
const hasK8sConfig = Boolean(
  (process.env.K8S_URL && process.env.K8S_SA_TOKEN) ||
    process.env.KUBERNETES_SERVICE_HOST,
);
if (hasK8sConfig) {
  backend.add(import('@backstage/plugin-kubernetes-backend'));
} else {
  // eslint-disable-next-line no-console
  console.warn(
    '[idp] K8S_URL/K8S_SA_TOKEN não definidos — plugin Kubernetes desabilitado nesta sessão. Rode `yarn dev` ou `eval "$(scripts/k8s-env.sh)"` antes de `yarn start` para habilitar /kubernetes.',
  );
}

// user settings plugin
backend.add(import('@backstage/plugin-user-settings-backend'));

// notifications and signals plugins
backend.add(import('@backstage/plugin-notifications-backend'));
backend.add(import('@backstage/plugin-signals-backend'));
backend.add(import('./plugins/infraNotifications'));
backend.add(import('./plugins/componentAdmin'));

// mcp actions plugin
backend.add(import('@backstage/plugin-mcp-actions-backend'));

backend.start();
