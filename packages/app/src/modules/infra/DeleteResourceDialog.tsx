import { useEffect, useState } from 'react';
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Link,
  Radio,
  RadioGroup,
  TextField,
  Typography,
  makeStyles,
} from '@material-ui/core';
import DeleteOutlineIcon from '@material-ui/icons/DeleteOutline';
import OpenInNewIcon from '@material-ui/icons/OpenInNew';
import WarningIcon from '@material-ui/icons/Warning';
import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from '@backstage/core-plugin-api';
import { scmAuthApiRef } from '@backstage/integration-react';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import {
  DeleteMode,
  DeleteResourceResult,
  deleteInfraResourceFromGitHub,
} from './githubDelete';
import { InfraResourceInfo } from './resourceUtils';

const useStyles = makeStyles(theme => ({
  warningBox: {
    display: 'flex',
    gap: theme.spacing(1.5),
    padding: theme.spacing(1.5),
    borderRadius: theme.shape.borderRadius,
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(244, 67, 54, 0.14)'
        : 'rgba(244, 67, 54, 0.08)',
    border: `1px solid ${theme.palette.error.main}`,
    marginBottom: theme.spacing(2),
  },
  errorBox: {
    padding: theme.spacing(1.5),
    borderRadius: theme.shape.borderRadius,
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(244, 67, 54, 0.16)'
        : 'rgba(244, 67, 54, 0.1)',
    color: theme.palette.error.main,
    marginTop: theme.spacing(2),
  },
  fileList: {
    margin: theme.spacing(0.5, 0, 0, 0),
    paddingLeft: theme.spacing(2.5),
    fontFamily: 'monospace',
    fontSize: '0.82rem',
    wordBreak: 'break-all',
  },
  code: {
    fontFamily: 'monospace',
    fontSize: '0.85em',
    padding: '1px 5px',
    borderRadius: 4,
    backgroundColor: theme.palette.action.hover,
  },
  deleteButton: {
    backgroundColor: theme.palette.error.main,
    color: theme.palette.error.contrastText,
    '&:hover': {
      backgroundColor: theme.palette.error.dark,
    },
  },
}));

export interface DeleteResourceDialogProps {
  resource: InfraResourceInfo | null;
  onClose: () => void;
  onDeleted: (
    resource: InfraResourceInfo,
    result: DeleteResourceResult,
  ) => void;
}

export const DeleteResourceDialog = ({
  resource,
  onClose,
  onDeleted,
}: DeleteResourceDialogProps) => {
  const classes = useStyles();
  const scmAuthApi = useApi(scmAuthApiRef);
  const catalogApi = useApi(catalogApiRef);
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);

  const [mode, setMode] = useState<DeleteMode>('pr');
  const [reason, setReason] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMode('pr');
    setReason('');
    setConfirmName('');
    setSubmitting(false);
    setError(null);
  }, [resource]);

  if (!resource) {
    return null;
  }

  const git = resource.gitSource;
  const candidateFiles = git
    ? [...new Set([...git.xrCandidates, git.catalogPath])]
    : [];
  const canConfirm =
    Boolean(git) && confirmName.trim() === resource.name && !submitting;

  let confirmLabel = 'Excluir agora';
  if (submitting) {
    confirmLabel = 'Processando...';
  } else if (mode === 'pr') {
    confirmLabel = 'Abrir PR de remoção';
  }

  const handleConfirm = async () => {
    if (!git) return;
    setSubmitting(true);
    setError(null);
    try {
      const { token } = await scmAuthApi.getCredentials({
        url: git.repoUrl,
        additionalScope: { repoWrite: true },
      });

      const result = await deleteInfraResourceFromGitHub({
        token,
        owner: git.owner,
        repo: git.repo,
        branch: git.branch,
        candidateFiles,
        resourceName: resource.name,
        resourceType: resource.type,
        namespace: resource.namespace,
        mode,
        reason,
      });

      if (mode === 'pr' && result.url) {
        try {
          const baseUrl = await discoveryApi.getBaseUrl('infra-notifications');
          await fetchApi.fetch(`${baseUrl}/pr-review`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'delete',
              resourceName: resource.name,
              resourceType: resource.type,
              namespace: resource.namespace,
              repoSlug: `${git.owner}/${git.repo}`,
              prUrl: result.url,
              prNumber: result.prNumber,
              reason,
            }),
          });
        } catch {
          // A notificação para admins é best-effort e não impede o sucesso do PR
        }
      } else if (mode === 'direct') {
        try {
          await catalogApi.refreshEntity(resource.entityRef);
        } catch {
          // O GithubEntityProvider sincronizará no próximo ciclo mesmo se refresh falhar
        }
      }

      onDeleted(resource, result);
    } catch (e) {
      setError((e as Error).message || 'Falha ao remover o recurso no GitHub.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={Boolean(resource)}
      onClose={submitting ? undefined : onClose}
      maxWidth="sm"
      fullWidth
    >
      <DialogTitle>Excluir recurso de infraestrutura</DialogTitle>
      <DialogContent dividers>
        <Box className={classes.warningBox}>
          <WarningIcon color="error" />
          <Box>
            <Typography variant="subtitle2" color="error">
              Ação de remoção GitOps (Argo CD + Crossplane)
            </Typography>
            <Typography variant="body2">
              Ao remover os manifestos da branch padrão, o{' '}
              <strong>Argo CD</strong> (<code>prune: true</code>) apagará o XR
              no cluster Kubernetes, o <strong>Crossplane</strong> desalocará
              o recurso e o <strong>Backstage</strong> removerá o item do
              catálogo.
            </Typography>
          </Box>
        </Box>

        <Typography variant="body2" gutterBottom>
          <strong>Recurso:</strong>{' '}
          <span className={classes.code}>{resource.name}</span> ({resource.type}
          )
        </Typography>
        {resource.namespace && (
          <Typography variant="body2" gutterBottom>
            <strong>Namespace K8s:</strong>{' '}
            <span className={classes.code}>{resource.namespace}</span>
          </Typography>
        )}
        {git && (
          <Typography variant="body2" gutterBottom>
            <strong>Repositório GitHub:</strong>{' '}
            <Link href={git.repoUrl} target="_blank" rel="noopener noreferrer">
              {git.repoSlug} <OpenInNewIcon style={{ fontSize: 13 }} />
            </Link>{' '}
            (branch <span className={classes.code}>{git.branch}</span>)
          </Typography>
        )}

        {git ? (
          <>
            <Box mt={1.5} mb={1.5}>
              <Typography variant="caption" color="textSecondary">
                Arquivos alvo para remoção (somente os existentes na branch
                serão apagados):
              </Typography>
              <ul className={classes.fileList}>
                {candidateFiles.map(file => (
                  <li key={file}>{file}</li>
                ))}
              </ul>
            </Box>

            <Divider />

            <Box mt={2}>
              <Typography variant="subtitle2" gutterBottom>
                Modo de remoção
              </Typography>
              <RadioGroup
                value={mode}
                onChange={e => setMode(e.target.value as DeleteMode)}
              >
                <FormControlLabel
                  value="pr"
                  control={<Radio color="primary" size="small" />}
                  label={
                    <Box>
                      <Typography variant="body2">
                        <strong>Abrir Pull Request GitOps (Recomendado)</strong>
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        Cria uma branch e abre PR removendo o XR e o
                        catalog-info.yaml para revisão antes de apagar no
                        cluster.
                      </Typography>
                    </Box>
                  }
                />
                <FormControlLabel
                  value="direct"
                  control={<Radio color="secondary" size="small" />}
                  label={
                    <Box>
                      <Typography variant="body2">
                        <strong>Remover direto na branch padrão</strong>
                      </Typography>
                      <Typography variant="caption" color="textSecondary">
                        Commita a remoção diretamente em{' '}
                        <span className={classes.code}>{git.branch}</span>{' '}
                        (requer permissão de push sem branch protection).
                      </Typography>
                    </Box>
                  }
                />
              </RadioGroup>
            </Box>

            <Box mt={2}>
              <TextField
                label="Motivo da remoção (opcional)"
                variant="outlined"
                size="small"
                fullWidth
                value={reason}
                onChange={e => setReason(e.target.value)}
                disabled={submitting}
                placeholder="Ex.: serviço descontinuado"
              />
            </Box>

            <Box mt={2}>
              <TextField
                label={`Digite "${resource.name}" para confirmar`}
                variant="outlined"
                size="small"
                fullWidth
                value={confirmName}
                onChange={e => setConfirmName(e.target.value)}
                disabled={submitting}
                placeholder={resource.name}
                autoComplete="off"
              />
            </Box>
          </>
        ) : (
          <Box mt={2} className={classes.errorBox}>
            <Typography variant="body2">
              Este recurso não está vinculado a um repositório GitHub (foi
              carregado de um arquivo local). Remova-o manualmente do disco ou
              do <code>app-config.yaml</code>.
            </Typography>
          </Box>
        )}

        {error && (
          <Box className={classes.errorBox}>
            <Typography variant="body2">{error}</Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={submitting}>
          Cancelar
        </Button>
        <Button
          variant="contained"
          className={classes.deleteButton}
          disabled={!canConfirm}
          onClick={handleConfirm}
          startIcon={
            submitting ? (
              <CircularProgress size={16} color="inherit" />
            ) : (
              <DeleteOutlineIcon />
            )
          }
        >
          {confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
