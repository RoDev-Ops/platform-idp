import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControl,
  FormControlLabel,
  Grid,
  InputAdornment,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
  makeStyles,
} from '@material-ui/core';
import AppsIcon from '@material-ui/icons/Apps';
import CheckCircleOutlineIcon from '@material-ui/icons/CheckCircleOutline';
import ClearIcon from '@material-ui/icons/Clear';
import DnsIcon from '@material-ui/icons/Dns';
import ErrorOutlineIcon from '@material-ui/icons/ErrorOutline';
import RefreshIcon from '@material-ui/icons/Refresh';
import ReportProblemIcon from '@material-ui/icons/ReportProblem';
import SearchIcon from '@material-ui/icons/Search';
import SubjectIcon from '@material-ui/icons/Subject';
import WarningIcon from '@material-ui/icons/Warning';
import {
  Content,
  EmptyState,
  Header,
  Page,
  Progress,
  WarningPanel,
} from '@backstage/core-components';
import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from '@backstage/core-plugin-api';
import {
  ClusterInfo,
  ClusterSnapshot,
  fetchClusterSnapshot,
  listKubernetesClusters,
} from './k8sClient';
import {
  DeploymentSummary,
  HealthSeverity,
  PodSummary,
  analyzeDeployment,
  analyzePod,
  formatAge,
  getEventTimestamp,
  isNodeReady,
  severityRank,
} from './k8sHealth';
import { PodDetailsDialog } from './PodDetailsDialog';

const SYSTEM_NAMESPACES = new Set([
  'kube-system',
  'kube-public',
  'kube-node-lease',
  'local-path-storage',
]);

const useStyles = makeStyles(theme => ({
  kpiCard: {
    cursor: 'pointer',
    border: `1px solid ${theme.palette.divider}`,
    transition: 'border-color 0.15s ease, transform 0.15s ease',
    '&:hover': {
      borderColor: theme.palette.primary.main,
      transform: 'translateY(-1px)',
    },
  },
  kpiCardAlert: {
    borderColor: theme.palette.error.main,
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(244, 67, 54, 0.10)'
        : 'rgba(244, 67, 54, 0.05)',
  },
  kpiHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.spacing(0.5),
  },
  alertsPanel: {
    marginBottom: theme.spacing(3),
    border: `1px solid ${theme.palette.error.main}`,
    overflow: 'hidden',
  },
  alertsHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: theme.spacing(1.25, 2),
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(244, 67, 54, 0.18)'
        : 'rgba(244, 67, 54, 0.09)',
  },
  toolbar: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: theme.spacing(1.5),
    alignItems: 'center',
    marginBottom: theme.spacing(2),
  },
  searchField: {
    minWidth: 240,
    flex: 1,
  },
  chipError: {
    backgroundColor: theme.palette.error.main,
    color: theme.palette.error.contrastText,
    fontWeight: 600,
  },
  chipWarning: {
    backgroundColor: theme.palette.warning.main,
    color: '#000',
    fontWeight: 600,
  },
  chipHealthy: {
    backgroundColor: theme.palette.success.main,
    color: theme.palette.success.contrastText,
    fontWeight: 600,
  },
  mono: {
    fontFamily: 'monospace',
    fontSize: '0.82rem',
  },
  diagCell: {
    maxWidth: 340,
  },
  truncate: {
    display: '-webkit-box',
    WebkitLineClamp: 2,
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
  },
  headerControls: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(1),
    flexWrap: 'wrap',
  },
}));

export const KubernetesPage = () => {
  const classes = useStyles();
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);

  const [clusters, setClusters] = useState<ClusterInfo[]>([]);
  const [selectedCluster, setSelectedCluster] = useState('');
  const [snapshot, setSnapshot] = useState<ClusterSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [autoRefreshSec, setAutoRefreshSec] = useState<number>(0);

  const [activeTab, setActiveTab] = useState(0);
  const [namespaceFilter, setNamespaceFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [hideSystemNs, setHideSystemNs] = useState(false);
  const [selectedPod, setSelectedPod] = useState<PodSummary | null>(null);

  useEffect(() => {
    let active = true;
    listKubernetesClusters(discoveryApi, fetchApi)
      .then(items => {
        if (!active) return;
        setClusters(items);
        if (items.length > 0) {
          setSelectedCluster(items[0].name);
        } else {
          setLoading(false);
          setError(
            'Nenhum cluster Kubernetes configurado no app-config.yaml.',
          );
        }
      })
      .catch(e => {
        if (!active) return;
        setError((e as Error).message);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [discoveryApi, fetchApi]);

  const loadSnapshot = useCallback(async () => {
    if (!selectedCluster) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchClusterSnapshot(
        discoveryApi,
        fetchApi,
        selectedCluster,
      );
      setSnapshot(data);
      setLastUpdated(new Date());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [discoveryApi, fetchApi, selectedCluster]);

  useEffect(() => {
    if (selectedCluster) {
      loadSnapshot();
    }
  }, [selectedCluster, loadSnapshot]);

  useEffect(() => {
    if (!autoRefreshSec || !selectedCluster) return undefined;
    const timer = window.setInterval(() => {
      loadSnapshot();
    }, autoRefreshSec * 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshSec, selectedCluster, loadSnapshot]);

  const warningEventsByPod = useMemo(() => {
    const map = new Map<string, ClusterSnapshot['events']>();
    for (const ev of snapshot?.events ?? []) {
      if (ev.type !== 'Warning' || ev.involvedObject?.kind !== 'Pod') continue;
      const ns = ev.involvedObject.namespace || ev.metadata.namespace || '';
      const key = `${ns}/${ev.involvedObject.name}`;
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    return map;
  }, [snapshot]);

  const podSummaries = useMemo<PodSummary[]>(() => {
    if (!snapshot) return [];
    return snapshot.pods
      .map(pod => {
        const key = `${pod.metadata.namespace || 'default'}/${pod.metadata.name}`;
        return analyzePod(pod, warningEventsByPod.get(key) ?? []);
      })
      .sort((a, b) => {
        const diff = severityRank(a.severity) - severityRank(b.severity);
        if (diff !== 0) return diff;
        if (b.restarts !== a.restarts) return b.restarts - a.restarts;
        return `${a.namespace}/${a.name}`.localeCompare(
          `${b.namespace}/${b.name}`,
        );
      });
  }, [snapshot, warningEventsByPod]);

  const deploymentSummaries = useMemo<DeploymentSummary[]>(() => {
    if (!snapshot) return [];
    return snapshot.deployments
      .map(analyzeDeployment)
      .sort((a, b) => {
        const diff = severityRank(a.severity) - severityRank(b.severity);
        if (diff !== 0) return diff;
        return `${a.namespace}/${a.name}`.localeCompare(
          `${b.namespace}/${b.name}`,
        );
      });
  }, [snapshot]);

  const namespaces = useMemo(() => {
    const set = new Set<string>();
    (snapshot?.namespaces ?? []).forEach(n => set.add(n.metadata.name));
    podSummaries.forEach(p => set.add(p.namespace));
    deploymentSummaries.forEach(d => set.add(d.namespace));
    return [...set].sort();
  }, [snapshot, podSummaries, deploymentSummaries]);

  const matchesNamespace = useCallback(
    (ns: string) => {
      if (hideSystemNs && SYSTEM_NAMESPACES.has(ns)) return false;
      if (namespaceFilter !== 'all' && ns !== namespaceFilter) return false;
      return true;
    },
    [hideSystemNs, namespaceFilter],
  );

  const visiblePods = useMemo(() => {
    const q = search.trim().toLowerCase();
    return podSummaries.filter(p => {
      if (!matchesNamespace(p.namespace)) return false;
      if (onlyProblems && !p.isProblematic) return false;
      if (!q) return true;
      const haystack = [
        p.name,
        p.namespace,
        p.displayStatus,
        p.nodeName,
        p.diagnosticReason,
        p.diagnosticMessage,
        p.failingContainer,
        ...p.containers.map(c => `${c.name} ${c.image}`),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [podSummaries, matchesNamespace, onlyProblems, search]);

  const visibleDeployments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deploymentSummaries.filter(d => {
      if (!matchesNamespace(d.namespace)) return false;
      if (onlyProblems && !d.isProblematic) return false;
      if (!q) return true;
      const haystack = [
        d.name,
        d.namespace,
        d.displayStatus,
        d.diagnosticMessage,
        ...d.images,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [deploymentSummaries, matchesNamespace, onlyProblems, search]);

  const visibleWarningEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (snapshot?.events ?? []).filter(ev => {
      if (ev.type !== 'Warning') return false;
      const ns = ev.involvedObject?.namespace || ev.metadata.namespace || '';
      if (ns && !matchesNamespace(ns)) return false;
      if (!q) return true;
      const haystack = [
        ev.reason,
        ev.message,
        ev.involvedObject?.kind,
        ev.involvedObject?.name,
        ns,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [snapshot, matchesNamespace, search]);

  const scopePods = useMemo(
    () => podSummaries.filter(p => matchesNamespace(p.namespace)),
    [podSummaries, matchesNamespace],
  );
  const problematicPods = useMemo(
    () => scopePods.filter(p => p.isProblematic),
    [scopePods],
  );
  const healthyPodsCount = useMemo(
    () => scopePods.filter(p => p.severity === 'healthy').length,
    [scopePods],
  );
  const scopeDeployments = useMemo(
    () => deploymentSummaries.filter(d => matchesNamespace(d.namespace)),
    [deploymentSummaries, matchesNamespace],
  );
  const healthyDeploymentsCount = useMemo(
    () => scopeDeployments.filter(d => !d.isProblematic).length,
    [scopeDeployments],
  );
  const degradedDeploymentsCount =
    scopeDeployments.length - healthyDeploymentsCount;

  const nodes = snapshot?.nodes ?? [];
  const readyNodesCount = nodes.filter(isNodeReady).length;
  const k8sVersion = nodes[0]?.status?.nodeInfo?.kubeletVersion;

  const chipClass = (severity: HealthSeverity) => {
    if (severity === 'error') return classes.chipError;
    if (severity === 'warning') return classes.chipWarning;
    if (severity === 'healthy') return classes.chipHealthy;
    return undefined;
  };

  const inspectDeploymentPods = (dep: DeploymentSummary) => {
    setNamespaceFilter(dep.namespace);
    setSearch(dep.name);
    setOnlyProblems(false);
    setActiveTab(0);
  };

  return (
    <Page themeId="tool">
      <Header
        title="Kubernetes"
        subtitle={
          selectedCluster
            ? `Cluster: ${selectedCluster}${k8sVersion ? ` (${k8sVersion})` : ''}${
                lastUpdated
                  ? ` · Atualizado às ${lastUpdated.toLocaleTimeString()}`
                  : ''
              }`
            : 'Visão geral de Pods, Deployments e diagnóstico de saúde do cluster'
        }
      >
        <Box className={classes.headerControls}>
          {clusters.length > 1 && (
            <Select
              value={selectedCluster}
              onChange={e => setSelectedCluster(String(e.target.value))}
              style={{ color: '#fff', minWidth: 120 }}
            >
              {clusters.map(c => (
                <MenuItem key={c.name} value={c.name}>
                  {c.title || c.name}
                </MenuItem>
              ))}
            </Select>
          )}

          <Select
            value={autoRefreshSec}
            onChange={e => setAutoRefreshSec(Number(e.target.value))}
            style={{ color: '#fff', minWidth: 130 }}
            aria-label="Auto refresh"
          >
            <MenuItem value={0}>Auto-refresh: Off</MenuItem>
            <MenuItem value={15}>Auto-refresh: 15s</MenuItem>
            <MenuItem value={30}>Auto-refresh: 30s</MenuItem>
          </Select>

          <Button
            variant="outlined"
            color="inherit"
            startIcon={<RefreshIcon />}
            onClick={loadSnapshot}
            disabled={loading}
          >
            Atualizar
          </Button>
        </Box>
      </Header>

      <Content>
        {error && (
          <Box mb={3}>
            <WarningPanel
              title="Não foi possível conectar ao cluster Kubernetes"
              message={error}
            />
          </Box>
        )}

        {snapshot?.eventsWarning && (
          <Box mb={2}>
            <WarningPanel
              title="Eventos Kubernetes indisponíveis"
              message={`Os pods e deployments foram carregados, mas a leitura de Events falhou: ${snapshot.eventsWarning}`}
            />
          </Box>
        )}

        {loading && !snapshot && <Progress />}

        {snapshot && (
          <>
            {/* Cards de resumo de saúde do cluster */}
            <Box mb={3}>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={6} md={3}>
                  <Card
                    className={classes.kpiCard}
                    onClick={() => {
                      setOnlyProblems(false);
                      setActiveTab(0);
                    }}
                  >
                    <CardContent>
                      <Box className={classes.kpiHeader}>
                        <Typography variant="subtitle2" color="textSecondary">
                          Pods Saudáveis
                        </Typography>
                        <CheckCircleOutlineIcon style={{ color: '#4caf50' }} />
                      </Box>
                      <Typography variant="h4">
                        {healthyPodsCount} / {scopePods.length}
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        Running e Ready no escopo atual
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>

                <Grid item xs={12} sm={6} md={3}>
                  <Card
                    className={`${classes.kpiCard} ${
                      problematicPods.length > 0 ? classes.kpiCardAlert : ''
                    }`}
                    onClick={() => {
                      setOnlyProblems(prev => !prev);
                      setActiveTab(0);
                    }}
                  >
                    <CardContent>
                      <Box className={classes.kpiHeader}>
                        <Typography variant="subtitle2" color="textSecondary">
                          Pods com Problema
                        </Typography>
                        {problematicPods.length > 0 ? (
                          <ErrorOutlineIcon color="error" />
                        ) : (
                          <CheckCircleOutlineIcon style={{ color: '#4caf50' }} />
                        )}
                      </Box>
                      <Typography
                        variant="h4"
                        color={
                          problematicPods.length > 0 ? 'error' : 'textPrimary'
                        }
                      >
                        {problematicPods.length}
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        CrashLoop, ImagePull, NotReady, Pending
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>

                <Grid item xs={12} sm={6} md={3}>
                  <Card
                    className={`${classes.kpiCard} ${
                      degradedDeploymentsCount > 0 ? classes.kpiCardAlert : ''
                    }`}
                    onClick={() => setActiveTab(1)}
                  >
                    <CardContent>
                      <Box className={classes.kpiHeader}>
                        <Typography variant="subtitle2" color="textSecondary">
                          Deployments
                        </Typography>
                        <AppsIcon color="primary" />
                      </Box>
                      <Typography variant="h4">
                        {healthyDeploymentsCount} / {scopeDeployments.length}
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        {degradedDeploymentsCount > 0
                          ? `${degradedDeploymentsCount} degradado(s) ou atualizando`
                          : 'Todos disponíveis'}
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>

                <Grid item xs={12} sm={6} md={3}>
                  <Card
                    className={classes.kpiCard}
                    onClick={() => setActiveTab(2)}
                  >
                    <CardContent>
                      <Box className={classes.kpiHeader}>
                        <Typography variant="subtitle2" color="textSecondary">
                          Nodes / Alertas
                        </Typography>
                        <DnsIcon color="primary" />
                      </Box>
                      <Typography variant="h4">
                        {readyNodesCount}/{nodes.length || 1}
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        {visibleWarningEvents.length} evento(s) Warning no
                        cluster
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
              </Grid>
            </Box>

            {/* Painel destacado para pods em CrashLoopBackOff / NotReady / ImagePullBackOff */}
            {problematicPods.length > 0 && (
              <Paper className={classes.alertsPanel} elevation={0}>
                <Box className={classes.alertsHeader}>
                  <Box display="flex" alignItems="center" style={{ gap: 8 }}>
                    <ReportProblemIcon color="error" />
                    <Typography variant="subtitle1">
                      <strong>
                        Atenção: {problematicPods.length} pod(s) em estado
                        degradado ou não pronto
                      </strong>
                    </Typography>
                  </Box>
                  <Chip
                    size="small"
                    label="Clique em Inspecionar para ver logs e eventos"
                    variant="outlined"
                  />
                </Box>
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Pod</TableCell>
                        <TableCell>Namespace</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell>Ready / Restarts</TableCell>
                        <TableCell>Motivo / Último evento</TableCell>
                        <TableCell align="right">Ação</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {problematicPods.slice(0, 8).map(pod => (
                        <TableRow key={`${pod.namespace}/${pod.name}`} hover>
                          <TableCell>
                            <Typography
                              variant="body2"
                              className={classes.mono}
                            >
                              <strong>{pod.name}</strong>
                            </Typography>
                            {pod.failingContainer && (
                              <Typography
                                variant="caption"
                                color="textSecondary"
                              >
                                container: {pod.failingContainer}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell className={classes.mono}>
                            {pod.namespace}
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              label={pod.displayStatus}
                              className={chipClass(pod.severity)}
                            />
                          </TableCell>
                          <TableCell>
                            {pod.readyCount}/{pod.totalCount} · {pod.restarts}{' '}
                            restart(s)
                            {pod.lastExitCode !== undefined && (
                              <Typography
                                variant="caption"
                                color="error"
                                display="block"
                              >
                                exit code {pod.lastExitCode}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell className={classes.diagCell}>
                            <Typography
                              variant="caption"
                              className={classes.truncate}
                            >
                              {pod.diagnosticMessage ||
                                pod.warningEvents[0]?.message ||
                                '—'}
                            </Typography>
                          </TableCell>
                          <TableCell align="right">
                            <Button
                              size="small"
                              variant="outlined"
                              color="secondary"
                              startIcon={<SubjectIcon />}
                              onClick={() => setSelectedPod(pod)}
                            >
                              Inspecionar / Logs
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>
            )}

            {/* Barra de filtros */}
            <Box className={classes.toolbar}>
              <TextField
                className={classes.searchField}
                variant="outlined"
                size="small"
                placeholder="Filtrar por nome, namespace, imagem, status (ex.: CrashLoopBackOff) ou erro..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" color="action" />
                    </InputAdornment>
                  ),
                }}
              />

              <FormControl
                variant="outlined"
                size="small"
                style={{ minWidth: 200 }}
              >
                <InputLabel id="k8s-ns-filter-label">Namespace</InputLabel>
                <Select
                  labelId="k8s-ns-filter-label"
                  label="Namespace"
                  value={namespaceFilter}
                  onChange={e => setNamespaceFilter(String(e.target.value))}
                >
                  <MenuItem value="all">
                    Todos os namespaces ({namespaces.length})
                  </MenuItem>
                  {namespaces.map(ns => (
                    <MenuItem key={ns} value={ns}>
                      {ns}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <FormControlLabel
                control={
                  <Switch
                    color="secondary"
                    size="small"
                    checked={onlyProblems}
                    onChange={e => setOnlyProblems(e.target.checked)}
                  />
                }
                label="Somente com problemas"
              />

              <FormControlLabel
                control={
                  <Switch
                    color="primary"
                    size="small"
                    checked={hideSystemNs}
                    onChange={e => setHideSystemNs(e.target.checked)}
                  />
                }
                label="Ocultar kube-system"
              />

              {(search ||
                namespaceFilter !== 'all' ||
                onlyProblems ||
                hideSystemNs) && (
                <Button
                  size="small"
                  startIcon={<ClearIcon />}
                  onClick={() => {
                    setSearch('');
                    setNamespaceFilter('all');
                    setOnlyProblems(false);
                    setHideSystemNs(false);
                  }}
                >
                  Limpar
                </Button>
              )}
            </Box>

            {/* Abas principais */}
            <Paper variant="outlined">
              <Tabs
                value={activeTab}
                onChange={(_e, next) => setActiveTab(next)}
                indicatorColor="primary"
                textColor="primary"
              >
                <Tab label={`Pods (${visiblePods.length})`} />
                <Tab label={`Deployments (${visibleDeployments.length})`} />
                <Tab
                  label={`Eventos de Alerta (${visibleWarningEvents.length})`}
                />
              </Tabs>

              {/* ABA 1: PODS */}
              {activeTab === 0 && (
                <>
                  {visiblePods.length === 0 ? (
                    <Box p={3}>
                      <EmptyState
                        missing="data"
                        title="Nenhum pod encontrado"
                        description={
                          onlyProblems
                            ? 'Ótima notícia: nenhum pod em CrashLoopBackOff, NotReady ou erro nos filtros atuais.'
                            : 'Ajuste os filtros de namespace ou busca.'
                        }
                      />
                    </Box>
                  ) : (
                    <TableContainer>
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Pod</TableCell>
                            <TableCell>Namespace</TableCell>
                            <TableCell>Status</TableCell>
                            <TableCell>Ready</TableCell>
                            <TableCell>Restarts</TableCell>
                            <TableCell>Diagnóstico / Detalhes</TableCell>
                            <TableCell>Node</TableCell>
                            <TableCell>Idade</TableCell>
                            <TableCell align="right">Ações</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {visiblePods.map(pod => (
                            <TableRow
                              key={`${pod.namespace}/${pod.name}`}
                              hover
                            >
                              <TableCell>
                                <Typography
                                  variant="body2"
                                  className={classes.mono}
                                >
                                  <strong>{pod.name}</strong>
                                </Typography>
                                <Typography
                                  variant="caption"
                                  color="textSecondary"
                                >
                                  {pod.containers.length} container(s)
                                </Typography>
                              </TableCell>

                              <TableCell className={classes.mono}>
                                {pod.namespace}
                              </TableCell>

                              <TableCell>
                                <Chip
                                  size="small"
                                  label={pod.displayStatus}
                                  className={chipClass(pod.severity)}
                                  variant={
                                    pod.severity === 'neutral'
                                      ? 'outlined'
                                      : 'default'
                                  }
                                />
                              </TableCell>

                              <TableCell>
                                <Typography
                                  variant="body2"
                                  color={
                                    pod.readyCount < pod.totalCount &&
                                    pod.phase !== 'Succeeded'
                                      ? 'error'
                                      : 'textPrimary'
                                  }
                                >
                                  {pod.readyCount}/{pod.totalCount}
                                </Typography>
                              </TableCell>

                              <TableCell>
                                <Typography
                                  variant="body2"
                                  color={
                                    pod.restarts > 0 ? 'error' : 'textPrimary'
                                  }
                                >
                                  {pod.restarts}
                                </Typography>
                                {pod.lastExitCode !== undefined &&
                                  pod.restarts > 0 && (
                                    <Typography
                                      variant="caption"
                                      color="textSecondary"
                                      display="block"
                                    >
                                      {pod.diagnosticReason || 'exit'}{' '}
                                      ({pod.lastExitCode})
                                    </Typography>
                                  )}
                              </TableCell>

                              <TableCell className={classes.diagCell}>
                                {pod.diagnosticMessage ? (
                                  <Tooltip title={pod.diagnosticMessage}>
                                    <Typography
                                      variant="caption"
                                      color={
                                        pod.severity === 'error'
                                          ? 'error'
                                          : 'textSecondary'
                                      }
                                      className={classes.truncate}
                                    >
                                      {pod.diagnosticMessage}
                                    </Typography>
                                  </Tooltip>
                                ) : (
                                  <Typography
                                    variant="caption"
                                    color="textSecondary"
                                  >
                                    {pod.warningEvents.length > 0
                                      ? `${pod.warningEvents.length} warning(s)`
                                      : 'Saudável'}
                                  </Typography>
                                )}
                              </TableCell>

                              <TableCell className={classes.mono}>
                                {pod.nodeName}
                              </TableCell>

                              <TableCell>{formatAge(pod.createdAt)}</TableCell>

                              <TableCell align="right">
                                <Button
                                  size="small"
                                  variant="outlined"
                                  startIcon={<SubjectIcon />}
                                  onClick={() => setSelectedPod(pod)}
                                >
                                  Logs / Detalhes
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </>
              )}

              {/* ABA 2: DEPLOYMENTS */}
              {activeTab === 1 && (
                <>
                  {visibleDeployments.length === 0 ? (
                    <Box p={3}>
                      <EmptyState
                        missing="data"
                        title="Nenhum deployment encontrado"
                        description="Ajuste os filtros de namespace, busca ou problemas."
                      />
                    </Box>
                  ) : (
                    <TableContainer>
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Deployment</TableCell>
                            <TableCell>Namespace</TableCell>
                            <TableCell>Status</TableCell>
                            <TableCell>Ready</TableCell>
                            <TableCell>Up-to-date</TableCell>
                            <TableCell>Available</TableCell>
                            <TableCell>Condição / Mensagem</TableCell>
                            <TableCell>Idade</TableCell>
                            <TableCell align="right">Ações</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {visibleDeployments.map(dep => (
                            <TableRow
                              key={`${dep.namespace}/${dep.name}`}
                              hover
                            >
                              <TableCell>
                                <Typography
                                  variant="body2"
                                  className={classes.mono}
                                >
                                  <strong>{dep.name}</strong>
                                </Typography>
                                {dep.images[0] && (
                                  <Typography
                                    variant="caption"
                                    color="textSecondary"
                                    className={classes.mono}
                                    display="block"
                                  >
                                    {dep.images[0]}
                                  </Typography>
                                )}
                              </TableCell>

                              <TableCell className={classes.mono}>
                                {dep.namespace}
                              </TableCell>

                              <TableCell>
                                <Chip
                                  size="small"
                                  label={dep.displayStatus}
                                  className={chipClass(dep.severity)}
                                  variant={
                                    dep.severity === 'neutral'
                                      ? 'outlined'
                                      : 'default'
                                  }
                                />
                              </TableCell>

                              <TableCell>
                                <Typography
                                  variant="body2"
                                  color={
                                    dep.ready < dep.desired
                                      ? 'error'
                                      : 'textPrimary'
                                  }
                                >
                                  {dep.ready}/{dep.desired}
                                </Typography>
                              </TableCell>

                              <TableCell>{dep.updated}</TableCell>
                              <TableCell>{dep.available}</TableCell>

                              <TableCell className={classes.diagCell}>
                                <Typography
                                  variant="caption"
                                  color={
                                    dep.isProblematic
                                      ? 'error'
                                      : 'textSecondary'
                                  }
                                  className={classes.truncate}
                                >
                                  {dep.diagnosticMessage || 'OK'}
                                </Typography>
                              </TableCell>

                              <TableCell>{formatAge(dep.createdAt)}</TableCell>

                              <TableCell align="right">
                                <Button
                                  size="small"
                                  variant="outlined"
                                  onClick={() => inspectDeploymentPods(dep)}
                                >
                                  Ver Pods
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </>
              )}

              {/* ABA 3: EVENTOS DE ALERTA */}
              {activeTab === 2 && (
                <>
                  {visibleWarningEvents.length === 0 ? (
                    <Box p={3}>
                      <EmptyState
                        missing="data"
                        title="Nenhum evento Warning encontrado"
                        description="Nenhum alerta recente no cluster para os filtros selecionados."
                      />
                    </Box>
                  ) : (
                    <TableContainer>
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Reason</TableCell>
                            <TableCell>Objeto</TableCell>
                            <TableCell>Namespace</TableCell>
                            <TableCell>Mensagem</TableCell>
                            <TableCell>Qtd</TableCell>
                            <TableCell>Última vez</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {visibleWarningEvents.slice(0, 100).map(ev => (
                            <TableRow
                              key={
                                ev.metadata.uid ||
                                `${ev.metadata.namespace}-${ev.metadata.name}`
                              }
                              hover
                            >
                              <TableCell>
                                <Box
                                  display="flex"
                                  alignItems="center"
                                  style={{ gap: 6 }}
                                >
                                  <WarningIcon
                                    fontSize="small"
                                    style={{ color: '#ff9800' }}
                                  />
                                  <Typography variant="body2">
                                    <strong>{ev.reason || 'Warning'}</strong>
                                  </Typography>
                                </Box>
                              </TableCell>
                              <TableCell className={classes.mono}>
                                {ev.involvedObject?.kind}/
                                {ev.involvedObject?.name}
                              </TableCell>
                              <TableCell className={classes.mono}>
                                {ev.involvedObject?.namespace ||
                                  ev.metadata.namespace ||
                                  '—'}
                              </TableCell>
                              <TableCell>{ev.message || '—'}</TableCell>
                              <TableCell>{ev.count ?? 1}</TableCell>
                              <TableCell>
                                {formatAge(getEventTimestamp(ev))}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )}
                </>
              )}
            </Paper>

            <PodDetailsDialog
              clusterName={selectedCluster}
              summary={selectedPod}
              allEvents={snapshot.events}
              onClose={() => setSelectedPod(null)}
            />
          </>
        )}
      </Content>
    </Page>
  );
};
