import CloudIcon from '@material-ui/icons/Cloud';
import {
  PageBlueprint,
  createFrontendPlugin,
  createRouteRef,
} from '@backstage/frontend-plugin-api';

const infraRouteRef = createRouteRef();

const infraPage = PageBlueprint.make({
  params: {
    path: '/infra',
    title: 'Infraestrutura',
    icon: <CloudIcon fontSize="inherit" />,
    routeRef: infraRouteRef,
    noHeader: true,
    loader: () => import('./InfraPage').then(m => <m.InfraPage />),
  },
});

export const infraPlugin = createFrontendPlugin({
  pluginId: 'infra',
  title: 'Infraestrutura',
  icon: <CloudIcon />,
  extensions: [infraPage],
  routes: {
    root: infraRouteRef,
  },
});
