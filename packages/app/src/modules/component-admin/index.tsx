import { createFrontendModule } from '@backstage/frontend-plugin-api';
import { EntityCardBlueprint } from '@backstage/plugin-catalog-react/alpha';

const componentAdminDeleteCard = EntityCardBlueprint.make({
  name: 'admin-delete-component',
  params: {
    filter: 'kind:component',
    type: 'info',
    loader: () =>
      import('./ComponentAdminDeleteCard').then(m => (
        <m.ComponentAdminDeleteCard />
      )),
  },
});

export const catalogAdminModule = createFrontendModule({
  pluginId: 'catalog',
  extensions: [componentAdminDeleteCard],
});
