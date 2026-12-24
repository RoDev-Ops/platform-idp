import ViewModuleIcon from '@material-ui/icons/ViewModule';
import {
  PageBlueprint,
  createFrontendPlugin,
  createRouteRef,
} from '@backstage/frontend-plugin-api';

const k8sDashboardRouteRef = createRouteRef();

const k8sDashboardPage = PageBlueprint.make({
  params: {
    path: '/kubernetes',
    title: 'Kubernetes',
    icon: <ViewModuleIcon fontSize="inherit" />,
    routeRef: k8sDashboardRouteRef,
    noHeader: true,
    loader: () => import('./KubernetesPage').then(m => <m.KubernetesPage />),
  },
});

export const k8sDashboardPlugin = createFrontendPlugin({
  pluginId: 'k8s-dashboard',
  title: 'Kubernetes',
  icon: <ViewModuleIcon />,
  extensions: [k8sDashboardPage],
  routes: {
    root: k8sDashboardRouteRef,
  },
});
