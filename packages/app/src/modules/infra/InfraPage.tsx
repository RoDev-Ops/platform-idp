import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Collapse,
  FormControl,
  Grid,
  IconButton,
  InputAdornment,
  InputLabel,
  Link,
  MenuItem,
  Paper,
  Select,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
  makeStyles,
} from '@material-ui/core';
import AddIcon from '@material-ui/icons/Add';
import CloudIcon from '@material-ui/icons/Cloud';
import CloudQueueIcon from '@material-ui/icons/CloudQueue';
import DeleteOutlineIcon from '@material-ui/icons/DeleteOutline';
import ExpandLessIcon from '@material-ui/icons/ExpandLess';
import ExpandMoreIcon from '@material-ui/icons/ExpandMore';
import GitHubIcon from '@material-ui/icons/GitHub';
import LayersIcon from '@material-ui/icons/Layers';
import MemoryIcon from '@material-ui/icons/Memory';
import OpenInNewIcon from '@material-ui/icons/OpenInNew';
import RefreshIcon from '@material-ui/icons/Refresh';
import SearchIcon from '@material-ui/icons/Search';
import StorageIcon from '@material-ui/icons/Storage';
import ViewStreamIcon from '@material-ui/icons/ViewStream';
import {
  Content,
  EmptyState,
  Header,
  LinkButton,
  Page,
  Progress,
  WarningPanel,
} from '@backstage/core-components';
import { identityApiRef, useApi } from '@backstage/core-plugin-api';
import {
  EntityRefLink,
  EntityRefLinks,
  catalogApiRef,
} from '@backstage/plugin-catalog-react';
import { DeleteResourceDialog } from './DeleteResourceDialog';
import { DeleteResourceResult } from './githubDelete';
import {
  InfraResourceInfo,
  canManageInfraResource,
  groupResourcesByType,
  toInfraResourceInfo,
} from './resourceUtils';

const useStyles = makeStyles(theme => ({
  summaryCard: {
    cursor: 'pointer',
    transition: 'border-color 0.15s ease, transform 0.15s ease',
    border: `1px solid ${theme.palette.divider}`,
    '&:hover': {
      borderColor: theme.palette.primary.main,
      transform: 'translateY(-1px)',
    },
  },
  summaryCardActive: {
    borderColor: theme.palette.primary.main,
    borderWidth: 2,
  },
  summaryHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.spacing(0.5),
  },
  toolbar: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: theme.spacing(2),
    alignItems: 'center',
    marginBottom: theme.spacing(3),
  },
  searchField: {
    minWidth: 260,
    flex: 1,
  },
  typeSelect: {
    minWidth: 220,
  },
  groupPaper: {
    marginBottom: theme.spacing(3),
    overflow: 'hidden',
    border: `1px solid ${theme.palette.divider}`,
  },
  groupHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: theme.spacing(1.5, 2),
    backgroundColor: theme.palette.action.hover,
    cursor: 'pointer',
  },
  groupTitleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(1.5),
  },
  chipRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: theme.spacing(0.5),
    marginTop: theme.spacing(0.5),
  },
  repoLink: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: theme.spacing(0.5),
  },
  actionsCell: {
    whiteSpace: 'nowrap',
  },
  successBanner: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing(1.5),
    padding: theme.spacing(1.5, 2),
    marginBottom: theme.spacing(3),
    borderRadius: theme.shape.borderRadius,
    border: `1px solid ${theme.palette.success.main}`,
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(76, 175, 80, 0.14)'
        : 'rgba(76, 175, 80, 0.08)',
  },
  mono: {
    fontFamily: 'monospace',
    fontSize: '0.84rem',
  },
}));

function renderTypeIcon(type: string) {
  const normalized = type.toLowerCase();
  if (normalized.includes('bucket') || normalized.includes('storage')) {
    return <CloudQueueIcon color="primary" />;
  }
  if (
    normalized.includes('database') ||
    normalized.includes('postgres') ||
    normalized.includes('mysql') ||
    normalized.includes('sql')
  ) {
    return <StorageIcon color="primary" />;
  }
  if (normalized.includes('queue') || normalized.includes('topic')) {
    return <ViewStreamIcon color="primary" />;
  }
  if (normalized.includes('cache') || normalized.includes('redis')) {
    return <MemoryIcon color="primary" />;
  }
  if (normalized.includes('cluster')) {
    return <LayersIcon color="primary" />;
  }
  return <CloudIcon color="primary" />;
}

interface DeletionBannerState {
  resourceName: string;
  result: DeleteResourceResult;
}

export const InfraPage = () => {
  const classes = useStyles();
  const catalogApi = useApi(catalogApiRef);
  const identityApi = useApi(identityApiRef);

  const [resources, setResources] = useState<InfraResourceInfo[]>([]);
  const [ownershipRefs, setOwnershipRefs] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [search, setSearch] = useState('');
  const [selectedType, setSelectedType] = useState<string>('all');
  const [selectedEnv, setSelectedEnv] = useState<string>('all');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<InfraResourceInfo | null>(
    null,
  );
  const [lastDeletion, setLastDeletion] = useState<DeletionBannerState | null>(
    null,
  );

  const loadResources = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await catalogApi.getEntities({
        filter: { kind: 'Resource' },
      });
      setResources(response.items.map(toInfraResourceInfo));
    } catch (e) {
      setError(e as Error);
    } finally {
      setLoading(false);
    }
  }, [catalogApi]);

  useEffect(() => {
    loadResources();
  }, [loadResources]);

  useEffect(() => {
    let active = true;
    identityApi
      .getBackstageIdentity()
      .then(identity => {
        if (active) {
          setOwnershipRefs(identity.ownershipEntityRefs ?? []);
        }
      })
      .catch(() => {
        if (active) {
          setOwnershipRefs([]);
        }
      });
    return () => {
      active = false;
    };
  }, [identityApi]);

  const allGroups = useMemo(() => groupResourcesByType(resources), [resources]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matching = resources.filter(res => {
      if (selectedType !== 'all' && res.type.toLowerCase() !== selectedType) {
        return false;
      }
      if (selectedEnv !== 'all' && (res.environment || 'unassigned') !== selectedEnv) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        res.name,
        res.title,
        res.description,
        res.type,
        res.owner,
        res.namespace,
        res.environment,
        res.region,
        res.team,
        res.gitSource?.repoSlug,
        ...res.tags,
        ...res.consumers,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
    return groupResourcesByType(matching);
  }, [resources, search, selectedType, selectedEnv]);

  const toggleGroup = (type: string) => {
    setCollapsed(prev => ({ ...prev, [type]: !prev[type] }));
  };

  const handleDeleted = (
    resource: InfraResourceInfo,
    result: DeleteResourceResult,
  ) => {
    setDeleteTarget(null);
    setLastDeletion({ resourceName: resource.name, result });
  };

  return (
    <Page themeId="tool">
      <Header
        title="Infraestrutura"
        subtitle="Recursos provisionados via IdP (Crossplane + Argo CD) agrupados por tipo"
      >
        <Button
          variant="outlined"
          color="inherit"
          startIcon={<RefreshIcon />}
          onClick={loadResources}
          disabled={loading}
          style={{ marginRight: 8 }}
        >
          Atualizar
        </Button>
        <LinkButton
          variant="contained"
          color="secondary"
          startIcon={<AddIcon />}
          to="/create"
        >
          Solicitar recurso
        </LinkButton>
      </Header>

      <Content>
        {lastDeletion && (
          <Box className={classes.successBanner}>
            <Box>
              <Typography variant="subtitle2">
                {`Pull Request #${lastDeletion.result.prNumber} aberto para excluir "${lastDeletion.resourceName}"`}
                {lastDeletion.result.adminsNotified
                  ? ' — Platform Admins notificados para revisão (merge ou recusa).'
                  : '.'}
              </Typography>
              <Typography variant="body2">
                Arquivos removidos no PR:{' '}
                {lastDeletion.result.deletedFiles.map(f => (
                  <code key={f} style={{ marginRight: 8 }}>
                    {f}
                  </code>
                ))}
              </Typography>
            </Box>
            <Box display="flex" alignItems="center" style={{ gap: 8 }}>
              <Button
                variant="outlined"
                size="small"
                color="primary"
                href={lastDeletion.result.url}
                target="_blank"
                rel="noopener noreferrer"
                endIcon={<OpenInNewIcon />}
              >
                Abrir Pull Request
              </Button>
              <Button size="small" onClick={() => setLastDeletion(null)}>
                Fechar
              </Button>
            </Box>
          </Box>
        )}

        {error && (
          <Box mb={3}>
            <WarningPanel
              title="Erro ao carregar recursos de infraestrutura"
              message={error.message}
            />
          </Box>
        )}

        {/* Cards de resumo por tipo */}
        {!loading && allGroups.length > 0 && (
          <Box mb={3}>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={6} md={3}>
                <Card
                  className={`${classes.summaryCard} ${
                    selectedType === 'all' ? classes.summaryCardActive : ''
                  }`}
                  onClick={() => setSelectedType('all')}
                >
                  <CardContent>
                    <Box className={classes.summaryHeader}>
                      <Typography variant="subtitle2" color="textSecondary">
                        Total de Recursos
                      </Typography>
                      <CloudIcon color="primary" />
                    </Box>
                    <Typography variant="h4">{resources.length}</Typography>
                    <Typography variant="caption" color="textSecondary">
                      {allGroups.length} tipo(s) cadastrado(s)
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>

              {allGroups.map(group => (
                <Grid item xs={12} sm={6} md={3} key={group.type}>
                  <Card
                    className={`${classes.summaryCard} ${
                      selectedType === group.type
                        ? classes.summaryCardActive
                        : ''
                    }`}
                    onClick={() =>
                      setSelectedType(prev =>
                        prev === group.type ? 'all' : group.type,
                      )
                    }
                  >
                    <CardContent>
                      <Box className={classes.summaryHeader}>
                        <Typography variant="subtitle2" color="textSecondary">
                          {group.label}
                        </Typography>
                        {renderTypeIcon(group.type)}
                      </Box>
                      <Typography variant="h4">{group.items.length}</Typography>
                      <Typography variant="caption" color="textSecondary">
                        <code>{group.type}</code>
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>
          </Box>
        )}

        {/* Barra de busca e filtro */}
        <Box className={classes.toolbar}>
          <TextField
            className={classes.searchField}
            variant="outlined"
            size="small"
            placeholder="Filtrar por nome, repositório, namespace, time, região ou owner..."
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
            className={classes.typeSelect}
          >
            <InputLabel id="infra-type-filter-label">
              Tipo de recurso
            </InputLabel>
            <Select
              labelId="infra-type-filter-label"
              label="Tipo de recurso"
              value={selectedType}
              onChange={e => setSelectedType(String(e.target.value))}
            >
              <MenuItem value="all">
                Todos os tipos ({resources.length})
              </MenuItem>
              {allGroups.map(g => (
                <MenuItem key={g.type} value={g.type}>
                  {g.label} ({g.items.length})
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <FormControl
            variant="outlined"
            size="small"
            className={classes.typeSelect}
          >
            <InputLabel id="infra-env-filter-label">Ambiente</InputLabel>
            <Select
              labelId="infra-env-filter-label"
              label="Ambiente"
              value={selectedEnv}
              onChange={e => setSelectedEnv(String(e.target.value))}
            >
              <MenuItem value="all">Todos os ambientes</MenuItem>
              <MenuItem value="prod">Produção (prod)</MenuItem>
              <MenuItem value="staging">Homologação (staging)</MenuItem>
              <MenuItem value="dev">Desenvolvimento (dev)</MenuItem>
            </Select>
          </FormControl>

          {(search || selectedType !== 'all' || selectedEnv !== 'all') && (
            <Button
              size="small"
              onClick={() => {
                setSearch('');
                setSelectedType('all');
                setSelectedEnv('all');
              }}
            >
              Limpar filtros
            </Button>
          )}
        </Box>

        {loading && <Progress />}

        {!loading && resources.length === 0 && (
          <EmptyState
            missing="data"
            title="Nenhum recurso de infraestrutura encontrado"
            description="Ainda não existem entidades kind: Resource no catálogo. Use um Software Template para solicitar seu primeiro StorageBucket."
            action={
              <LinkButton
                variant="contained"
                color="primary"
                startIcon={<AddIcon />}
                to="/create"
              >
                Solicitar recurso
              </LinkButton>
            }
          />
        )}

        {!loading && resources.length > 0 && filteredGroups.length === 0 && (
          <EmptyState
            missing="data"
            title="Nenhum recurso corresponde aos filtros"
            description="Ajuste o termo de busca ou o filtro de tipo para ver os recursos existentes."
          />
        )}

        {!loading &&
          filteredGroups.map(group => {
            const isOpen = !collapsed[group.type];
            return (
              <Paper
                key={group.type}
                className={classes.groupPaper}
                elevation={0}
              >
                <Box
                  className={classes.groupHeader}
                  onClick={() => toggleGroup(group.type)}
                >
                  <Box className={classes.groupTitleRow}>
                    {renderTypeIcon(group.type)}
                    <Box>
                      <Box display="flex" alignItems="center" style={{ gap: 8 }}>
                        <Typography variant="h6">{group.label}</Typography>
                        <Chip
                          size="small"
                          label={group.type}
                          variant="outlined"
                        />
                        <Chip
                          size="small"
                          color="primary"
                          label={`${group.items.length} ${
                            group.items.length === 1 ? 'recurso' : 'recursos'
                          }`}
                        />
                      </Box>
                      <Typography variant="caption" color="textSecondary">
                        {group.description}
                      </Typography>
                    </Box>
                  </Box>
                  <IconButton size="small" aria-label="Expandir ou recolher">
                    {isOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                  </IconButton>
                </Box>

                <Collapse in={isOpen}>
                  <TableContainer>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell>Recurso</TableCell>
                          <TableCell>Projeto / Repo</TableCell>
                          <TableCell>Namespace K8s</TableCell>
                          <TableCell>Owner</TableCell>
                          <TableCell>Consumido por</TableCell>
                          <TableCell align="right">Ações</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {group.items.map(item => {
                          const entityNamespace =
                            item.entity.metadata.namespace || 'default';
                          const k8sPath = `/catalog/${encodeURIComponent(
                            entityNamespace,
                          )}/resource/${encodeURIComponent(
                            item.name,
                          )}/kubernetes`;

                          return (
                            <TableRow key={item.entityRef} hover>
                              <TableCell>
                                <Typography variant="subtitle2">
                                  <EntityRefLink
                                    entityRef={item.entity}
                                    title={item.title}
                                  />
                                </Typography>
                                {item.description && (
                                  <Typography
                                    variant="caption"
                                    color="textSecondary"
                                    display="block"
                                  >
                                    {item.description}
                                  </Typography>
                                )}
                                <Box className={classes.chipRow}>
                                  {item.environment && (
                                    <Chip
                                      size="small"
                                      label={item.environment.toUpperCase()}
                                      style={
                                        item.environment === 'prod'
                                          ? {
                                              backgroundColor:
                                                'rgba(244, 67, 54, 0.18)',
                                              color: '#ff8a80',
                                              border:
                                                '1px solid rgba(244, 67, 54, 0.5)',
                                              fontWeight: 700,
                                            }
                                          : item.environment === 'staging'
                                            ? {
                                                backgroundColor:
                                                  'rgba(255, 193, 7, 0.18)',
                                                color: '#ffd54f',
                                                border:
                                                  '1px solid rgba(255, 193, 7, 0.5)',
                                                fontWeight: 600,
                                              }
                                            : {
                                                backgroundColor:
                                                  'rgba(33, 150, 243, 0.16)',
                                                color: '#90caf9',
                                                border:
                                                  '1px solid rgba(33, 150, 243, 0.45)',
                                              }
                                      }
                                    />
                                  )}
                                  {item.region && (
                                    <Chip
                                      size="small"
                                      label={item.region}
                                      variant="outlined"
                                    />
                                  )}
                                  {item.team && (
                                    <Chip
                                      size="small"
                                      label={`team: ${item.team}`}
                                      variant="outlined"
                                    />
                                  )}
                                </Box>
                              </TableCell>

                              <TableCell>
                                {item.gitSource ? (
                                  <Link
                                    href={item.gitSource.repoUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={classes.repoLink}
                                  >
                                    <GitHubIcon fontSize="small" />
                                    <Typography variant="body2">
                                      {item.gitSource.repoSlug}
                                    </Typography>
                                  </Link>
                                ) : (
                                  <Chip
                                    size="small"
                                    label="Local (exemplo)"
                                    variant="outlined"
                                  />
                                )}
                              </TableCell>

                              <TableCell>
                                {item.namespace ? (
                                  <span className={classes.mono}>
                                    {item.namespace}
                                  </span>
                                ) : (
                                  <Typography
                                    variant="caption"
                                    color="textSecondary"
                                  >
                                    —
                                  </Typography>
                                )}
                              </TableCell>

                              <TableCell>
                                {item.owner ? (
                                  <EntityRefLink
                                    entityRef={item.owner}
                                    defaultKind="group"
                                  />
                                ) : (
                                  '—'
                                )}
                              </TableCell>

                              <TableCell>
                                {item.consumers.length > 0 ? (
                                  <EntityRefLinks
                                    entityRefs={item.consumers}
                                    defaultKind="component"
                                  />
                                ) : (
                                  <Typography
                                    variant="caption"
                                    color="textSecondary"
                                  >
                                    —
                                  </Typography>
                                )}
                              </TableCell>

                              <TableCell
                                align="right"
                                className={classes.actionsCell}
                              >
                                {item.kubernetesId && (
                                  <LinkButton
                                    size="small"
                                    variant="outlined"
                                    to={k8sPath}
                                    style={{ marginRight: 8 }}
                                  >
                                    Kubernetes
                                  </LinkButton>
                                )}

                                {(() => {
                                  const access = canManageInfraResource(
                                    item,
                                    ownershipRefs,
                                  );
                                  const canDelete =
                                    Boolean(item.gitSource) && access.allowed;
                                  const tooltipTitle = !item.gitSource
                                    ? 'Recurso local (não gerenciado via repositório GitHub)'
                                    : !access.allowed
                                      ? access.reason ??
                                        'Sem permissão para excluir este recurso'
                                      : 'Excluir recurso via GitOps (GitHub + Argo CD)';

                                  return (
                                    <Tooltip title={tooltipTitle}>
                                      <span>
                                        <IconButton
                                          size="small"
                                          aria-label={`Excluir ${item.name}`}
                                          disabled={!canDelete}
                                          onClick={() => setDeleteTarget(item)}
                                          style={
                                            canDelete
                                              ? { color: '#f44336' }
                                              : undefined
                                          }
                                        >
                                          <DeleteOutlineIcon fontSize="small" />
                                        </IconButton>
                                      </span>
                                    </Tooltip>
                                  );
                                })()}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Collapse>
              </Paper>
            );
          })}

        <DeleteResourceDialog
          resource={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDeleted={handleDeleted}
        />
      </Content>
    </Page>
  );
};
