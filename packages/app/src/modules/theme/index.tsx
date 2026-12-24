import DarkIcon from '@material-ui/icons/Brightness2';
import { createFrontendModule } from '@backstage/frontend-plugin-api';
import { ThemeBlueprint } from '@backstage/plugin-app-react';
import {
  UnifiedThemeProvider,
  createBaseThemeOptions,
  createUnifiedTheme,
  genPageTheme,
  palettes,
  shapes,
} from '@backstage/theme';

const darkBlueTheme = createUnifiedTheme({
  ...createBaseThemeOptions({
    palette: {
      ...palettes.dark,
      type: 'dark',
      primary: {
        main: '#3b82f6',
        light: '#60a5fa',
        dark: '#1d4ed8',
        contrastText: '#f8fafc',
      },
      secondary: {
        main: '#38bdf8',
        light: '#7dd3fc',
        dark: '#0284c7',
        contrastText: '#082f49',
      },
      background: {
        default: '#0a1220',
        paper: '#111d33',
      },
      text: {
        primary: '#f1f5f9',
        secondary: '#94a3b8',
      },
      divider: '#1e3354',
      link: '#60a5fa',
      linkHover: '#93c5fd',
      highlight: '#1e3a6d',
      border: '#1e3354',
      textContrast: '#ffffff',
      textVerySubtle: '#64748b',
      textSubtle: '#94a3b8',
      banner: {
        info: '#1d4ed8',
        error: '#dc2626',
        warning: '#d97706',
        text: '#f8fafc',
        link: '#93c5fd',
        closeButtonColor: '#f8fafc',
      },
      tabbar: {
        indicator: '#3b82f6',
      },
      status: {
        ok: '#22c55e',
        warning: '#f59e0b',
        error: '#ef4444',
        running: '#3b82f6',
        pending: '#60a5fa',
        aborted: '#64748b',
      },
      navigation: {
        background: '#060c18',
        indicator: '#3b82f6',
        color: '#94a3b8',
        selectedColor: '#f8fafc',
        navItem: {
          hoverBackground: 'rgba(59, 130, 246, 0.14)',
        },
        submenu: {
          background: '#0c172b',
        },
      },
    },
  }),
  defaultPageTheme: 'home',
  pageTheme: {
    home: genPageTheme({ colors: ['#0a162e', '#1d4ed8'], shape: shapes.wave }),
    documentation: genPageTheme({
      colors: ['#0a162e', '#1e40af'],
      shape: shapes.wave2,
    }),
    tool: genPageTheme({ colors: ['#081a34', '#0284c7'], shape: shapes.round }),
    service: genPageTheme({
      colors: ['#091731', '#2563eb'],
      shape: shapes.wave,
    }),
    website: genPageTheme({
      colors: ['#0a162e', '#2563eb'],
      shape: shapes.wave,
    }),
    library: genPageTheme({
      colors: ['#0b1933', '#1d4ed8'],
      shape: shapes.wave,
    }),
    other: genPageTheme({
      colors: ['#0a162e', '#1e3a8a'],
      shape: shapes.wave,
    }),
    app: genPageTheme({ colors: ['#091731', '#1d4ed8'], shape: shapes.wave }),
    apis: genPageTheme({
      colors: ['#081a34', '#0369a1'],
      shape: shapes.wave2,
    }),
  },
});

const darkBlueThemeExtension = ThemeBlueprint.make({
  name: 'dark',
  params: {
    theme: {
      id: 'dark',
      title: 'Dark Blue',
      variant: 'dark',
      icon: <DarkIcon />,
      Provider: ({ children }) => (
        <UnifiedThemeProvider theme={darkBlueTheme}>
          {children}
        </UnifiedThemeProvider>
      ),
    },
  },
});

export const themeModule = createFrontendModule({
  pluginId: 'app',
  extensions: [darkBlueThemeExtension],
});
