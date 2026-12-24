import { createApp } from '@backstage/frontend-defaults';
import catalogPlugin from '@backstage/plugin-catalog/alpha';
import { navModule } from './modules/nav';
import { homeModule } from './modules/home';
import { authModule } from './modules/auth';
import { themeModule } from './modules/theme';
import { scaffolderFieldsModule } from './modules/scaffolder';
import { infraPlugin } from './modules/infra';
import { k8sDashboardPlugin } from './modules/k8s-dashboard';

export default createApp({
  features: [
    catalogPlugin,
    navModule,
    homeModule,
    authModule,
    themeModule,
    scaffolderFieldsModule,
    infraPlugin,
    k8sDashboardPlugin,
  ],
});
