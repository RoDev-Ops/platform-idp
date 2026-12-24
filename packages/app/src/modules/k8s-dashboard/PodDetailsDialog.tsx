import { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  MenuItem,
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
  Typography,
  makeStyles,
} from '@material-ui/core';
import CloseIcon from '@material-ui/icons/Close';
import RefreshIcon from '@material-ui/icons/Refresh';
import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from '@backstage/core-plugin-api';
import { fetchPodLogs } from './k8sClient';
import {
  HealthSeverity,
  K8sEvent,
  PodSummary,
  formatAge,
  getEventTimestamp,
} from './k8sHealth';

const useStyles = makeStyles(theme => ({
  titleRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing(1),
  },
  metaGrid: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: theme.spacing(2),
    marginBottom: theme.spacing(2),
    padding: theme.spacing(1.5),
    borderRadius: theme.shape.borderRadius,
    backgroundColor: theme.palette.action.hover,
  },
  diagBannerError: {
    padding: theme.spacing(1.5),
    marginBottom: theme.spacing(2),
    borderRadius: theme.shape.borderRadius,
    border: `1px solid ${theme.palette.error.main}`,
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(244, 67, 54, 0.14)'
        : 'rgba(244, 67, 54, 0.08)',
  },
  diagBannerWarning: {
    padding: theme.spacing(1.5),
    marginBottom: theme.spacing(2),
    borderRadius: theme.shape.borderRadius,
    border: `1px solid ${theme.palette.warning.main}`,
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(255, 152, 0, 0.14)'
        : 'rgba(255, 152, 0, 0.08)',
  },
  mono: {
    fontFamily: 'monospace',
    fontSize: '0.82rem',
    wordBreak: 'break-all',
  },
  logsToolbar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing(2),
    marginBottom: theme.spacing(1.5),
  },
  logsBox: {
    backgroundColor: '#11161c',
    color: '#e6edf3',
    fontFamily: 'monospace',
    fontSize: '0.78rem',
    lineHeight: 1.5,
    padding: theme.spacing(1.5),
    borderRadius: theme.shape.borderRadius,
    maxHeight: 380,
    overflow: 'auto',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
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
}));

export interface PodDetailsDialogProps {
  clusterName: string;
  summary: PodSummary | null;
  allEvents: K8sEvent[];
  onClose: () => void;
}

export const PodDetailsDialog = ({
  clusterName,
  summary,
  allEvents,
  onClose,
}: PodDetailsDialogProps) => {
  const classes = useStyles();
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);

  const [tab, setTab] = useState(0);
  const [selectedContainer, setSelectedContainer] = useState('');
  const [previousLogs, setPreviousLogs] = useState(false);
  const [logs, setLogs] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);

  useEffect(() => {
    if (!summary) return;
    setTab(0);
    const defaultContainer =
      summary.failingContainer || summary.containers[0]?.name || '';
    setSelectedContainer(defaultContainer);
    setPreviousLogs(
      summary.displayStatus === 'CrashLoopBackOff' && summary.restarts > 0,
    );
    setLogs('');
    setLogsError(null);
  }, [summary]);

  const loadLogs = useCallback(async () => {
    if (!summary || !selectedContainer) return;
    setLogsLoading(true);
    setLogsError(null);
    try {
      const content = await fetchPodLogs({
        discoveryApi,
        fetchApi,
        clusterName,
        namespace: summary.namespace,
        podName: summary.name,
        container: selectedContainer,
        previous: previousLogs,
        tailLines: 200,
      });
      setLogs(content || '(sem saída de log)');
    } catch (e) {
      setLogs('');
      setLogsError((e as Error).message);
    } finally {
      setLogsLoading(false);
    }
  }, [
    summary,
    selectedContainer,
    previousLogs,
    discoveryApi,
    fetchApi,
    clusterName,
  ]);

  useEffect(() => {
    if (tab === 2 && summary && selectedContainer) {
      loadLogs();
    }
  }, [tab, summary, selectedContainer, previousLogs, loadLogs]);

  if (!summary) {
    return null;
  }

  const podEvents = allEvents.filter(
    ev =>
      ev.involvedObject?.kind === 'Pod' &&
      ev.involvedObject?.name === summary.name &&
      (ev.involvedObject?.namespace || ev.metadata.namespace) ===
        summary.namespace,
  );

  const conditions = summary.pod.status?.conditions ?? [];

  const statusChipClass = (sev: HealthSeverity) => {
    if (sev === 'error') return classes.chipError;
    if (sev === 'warning') return classes.chipWarning;
    if (sev === 'healthy') return classes.chipHealthy;
    return undefined;
  };

  return (
    <Dialog open={Boolean(summary)} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle disableTypography className={classes.titleRow}>
        <Box display="flex" alignItems="center" style={{ gap: 10 }}>
          <Typography variant="h6">{summary.name}</Typography>
          <Chip
            size="small"
            label={summary.displayStatus}
            className={statusChipClass(summary.severity)}
          />
        </Box>
        <IconButton size="small" onClick={onClose} aria-label="Fechar">
          <CloseIcon />
        </IconButton>
      </DialogTitle>

      <DialogContent dividers>
        <Box className={classes.metaGrid}>
          <Box>
            <Typography variant="caption" color="textSecondary" display="block">
              Namespace
            </Typography>
            <Typography variant="body2" className={classes.mono}>
              {summary.namespace}
            </Typography>
          </Box>
          <Box>
            <Typography variant="caption" color="textSecondary" display="block">
              Node
            </Typography>
            <Typography variant="body2" className={classes.mono}>
              {summary.nodeName}
            </Typography>
          </Box>
          <Box>
            <Typography variant="caption" color="textSecondary" display="block">
              Pod IP
            </Typography>
            <Typography variant="body2" className={classes.mono}>
              {summary.pod.status?.podIP || '—'}
            </Typography>
          </Box>
          <Box>
            <Typography variant="caption" color="textSecondary" display="block">
              Ready / Restarts
            </Typography>
            <Typography variant="body2">
              {summary.readyCount}/{summary.totalCount} · {summary.restarts}{' '}
              restart(s)
            </Typography>
          </Box>
          <Box>
            <Typography variant="caption" color="textSecondary" display="block">
              Idade / QoS
            </Typography>
            <Typography variant="body2">
              {formatAge(summary.createdAt)} ·{' '}
              {summary.pod.status?.qosClass || '—'}
            </Typography>
          </Box>
        </Box>

        {summary.isProblematic && summary.diagnosticMessage && (
          <Box
            className={
              summary.severity === 'error'
                ? classes.diagBannerError
                : classes.diagBannerWarning
            }
          >
            <Typography variant="subtitle2">
              Diagnóstico: {summary.diagnosticReason || summary.displayStatus}
              {summary.failingContainer
                ? ` (container: ${summary.failingContainer})`
                : ''}
              {summary.lastExitCode !== undefined
                ? ` · exit code ${summary.lastExitCode}`
                : ''}
            </Typography>
            <Typography variant="body2">{summary.diagnosticMessage}</Typography>
          </Box>
        )}

        <Tabs
          value={tab}
          onChange={(_e, next) => setTab(next)}
          indicatorColor="primary"
          textColor="primary"
          style={{ marginBottom: 16 }}
        >
          <Tab label={`Containers & Condições (${summary.containers.length})`} />
          <Tab label={`Eventos (${podEvents.length})`} />
          <Tab label="Logs" />
        </Tabs>

        {tab === 0 && (
          <>
            <Typography variant="subtitle2" gutterBottom>
              Containers
            </Typography>
            <TableContainer style={{ marginBottom: 20 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Container</TableCell>
                    <TableCell>Estado</TableCell>
                    <TableCell>Ready</TableCell>
                    <TableCell>Restarts</TableCell>
                    <TableCell>Última falha / Detalhes</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {summary.containers.map(c => (
                    <TableRow key={`${c.isInit ? 'init' : 'app'}-${c.name}`}>
                      <TableCell>
                        <Typography variant="body2">
                          <strong>{c.name}</strong>{' '}
                          {c.isInit && (
                            <Chip size="small" label="init" variant="outlined" />
                          )}
                        </Typography>
                        <Typography
                          variant="caption"
                          color="textSecondary"
                          className={classes.mono}
                        >
                          {c.image}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={c.stateLabel}
                          variant={c.ready ? 'default' : 'outlined'}
                        />
                      </TableCell>
                      <TableCell>{c.ready ? 'Sim' : 'Não'}</TableCell>
                      <TableCell>{c.restartCount}</TableCell>
                      <TableCell>
                        {c.message && (
                          <Typography variant="caption" display="block">
                            {c.message}
                          </Typography>
                        )}
                        {c.lastTerminatedReason && (
                          <Typography
                            variant="caption"
                            color="error"
                            display="block"
                          >
                            Último término: {c.lastTerminatedReason}
                            {c.lastExitCode !== undefined
                              ? ` (exit ${c.lastExitCode})`
                              : ''}
                            {c.lastTerminatedMessage
                              ? ` — ${c.lastTerminatedMessage}`
                              : ''}
                          </Typography>
                        )}
                        {!c.message && !c.lastTerminatedReason && '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>

            <Typography variant="subtitle2" gutterBottom>
              Condições do Pod
            </Typography>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Tipo</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Reason</TableCell>
                    <TableCell>Mensagem</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {conditions.map(cond => (
                    <TableRow key={cond.type}>
                      <TableCell>{cond.type}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={cond.status}
                          className={
                            cond.status === 'True'
                              ? classes.chipHealthy
                              : classes.chipWarning
                          }
                        />
                      </TableCell>
                      <TableCell>{cond.reason || '—'}</TableCell>
                      <TableCell>{cond.message || '—'}</TableCell>
                    </TableRow>
                  ))}
                  {conditions.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4}>
                        Nenhuma condição reportada.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </>
        )}

        {tab === 1 && (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Tipo</TableCell>
                  <TableCell>Reason</TableCell>
                  <TableCell>Mensagem</TableCell>
                  <TableCell>Qtd</TableCell>
                  <TableCell>Quando</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {podEvents.map(ev => (
                  <TableRow key={ev.metadata.uid || ev.metadata.name}>
                    <TableCell>
                      <Chip
                        size="small"
                        label={ev.type || 'Normal'}
                        className={
                          ev.type === 'Warning'
                            ? classes.chipWarning
                            : undefined
                        }
                        variant={ev.type === 'Warning' ? 'default' : 'outlined'}
                      />
                    </TableCell>
                    <TableCell>{ev.reason || '—'}</TableCell>
                    <TableCell>{ev.message || '—'}</TableCell>
                    <TableCell>{ev.count ?? 1}</TableCell>
                    <TableCell>{formatAge(getEventTimestamp(ev))}</TableCell>
                  </TableRow>
                ))}
                {podEvents.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5}>
                      Nenhum evento recente encontrado para este pod.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        )}

        {tab === 2 && (
          <Box>
            <Box className={classes.logsToolbar}>
              <FormControl
                variant="outlined"
                size="small"
                style={{ minWidth: 200 }}
              >
                <InputLabel id="pod-log-container-label">Container</InputLabel>
                <Select
                  labelId="pod-log-container-label"
                  label="Container"
                  value={selectedContainer}
                  onChange={e => setSelectedContainer(String(e.target.value))}
                >
                  {summary.containers.map(c => (
                    <MenuItem key={c.name} value={c.name}>
                      {c.name} {c.isInit ? '(init)' : ''}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <FormControlLabel
                control={
                  <Switch
                    color="primary"
                    size="small"
                    checked={previousLogs}
                    onChange={e => setPreviousLogs(e.target.checked)}
                  />
                }
                label="Logs anteriores (--previous)"
              />

              <Button
                variant="outlined"
                size="small"
                startIcon={<RefreshIcon />}
                onClick={loadLogs}
                disabled={logsLoading}
              >
                Recarregar logs
              </Button>
            </Box>

            {logsLoading && (
              <Box display="flex" justifyContent="center" py={4}>
                <CircularProgress size={28} />
              </Box>
            )}

            {!logsLoading && logsError && (
              <Box className={classes.diagBannerWarning}>
                <Typography variant="body2">{logsError}</Typography>
              </Box>
            )}

            {!logsLoading && !logsError && (
              <Box className={classes.logsBox}>{logs}</Box>
            )}
          </Box>
        )}
      </DialogContent>

      <DialogActions>
        <Button onClick={onClose}>Fechar</Button>
      </DialogActions>
    </Dialog>
  );
};
