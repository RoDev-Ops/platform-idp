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
  Link,
  TextField,
  Typography,
  makeStyles,
} from '@material-ui/core';
import DeleteOutlineIcon from '@material-ui/icons/DeleteOutline';
import NotificationsActiveOutlinedIcon from '@material-ui/icons/NotificationsActiveOutlined';
import OpenInNewIcon from '@material-ui/icons/OpenInNew';
import WarningIcon from '@material-ui/icons/Warning';
import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from '@backstage/core-plugin-api';
import { scmAuthApiRef } from '@backstage/integration-react';
import {
  DeleteResourceResult,
  deleteInfraResourceFromGitHub,
  notifyInfraDeletionPr,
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
  infoBox: {
    display: 'flex',
    gap: theme.spacing(1.25),
    alignItems: 'flex-start',
    padding: theme.spacing(1.25, 1.5),
    borderRadius: theme.shape.borderRadius,
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(59, 130, 246, 0.12)'
        : 'rgba(59, 130, 246, 0.08)',
    border: '1px solid rgba(59, 130, 246, 0.35)',
    marginTop: theme.spacing(2),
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
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);

  const [reason, setReason] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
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

  const confirmLabel = submitting ? 'Abrindo PR...' : 'Abrir PR de exclusão';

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
        reason,
      });

      const baseUrl = await discoveryApi.getBaseUrl('infra-notifications');
      const adminsNotified = await notifyInfraDeletionPr({
        baseUrl,
        fetchFn: fetchApi.fetch,
        resourceName: resource.name,
        resourceType: resource.type,
        namespace: resource.namespace,
        repoSlug: `${git.owner}/${git.repo}`,
        prUrl: result.url,
        prNumber: result.prNumber,
        reason,
      });

      onDeleted(resource, { ...result, adminsNotified });
    } catch (e) {
      setError((e as Error).message || 'Falha ao abrir PR de exclusão no GitHub.');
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
      <DialogTitle>Solicitar exclusão de recurso de infraestrutura</DialogTitle>
      <DialogContent dividers>
        <Box className={classes.warningBox}>
          <WarningIcon color="error" />
          <Box>
            <Typography variant="subtitle2" color="error">
              Exclusão GitOps via Pull Request (Argo CD + Crossplane)
            </Typography>
            <Typography variant="body2">
              Após a aprovação e merge do Pull Request na branch padrão, o{' '}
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
            (branch base <span className={classes.code}>{git.branch}</span>)
          </Typography>
        )}

        {git ? (
          <>
            <Box mt={1.5} mb={1.5}>
              <Typography variant="caption" color="textSecondary">
                Arquivos alvo para remoção no Pull Request (somente os
                existentes na branch serão apagados):
              </Typography>
              <ul className={classes.fileList}>
                {candidateFiles.map(file => (
                  <li key={file}>{file}</li>
                ))}
              </ul>
            </Box>

            <Divider />

            <Box className={classes.infoBox}>
              <NotificationsActiveOutlinedIcon
                color="primary"
                fontSize="small"
                style={{ marginTop: 2 }}
              />
              <Typography variant="body2">
                A exclusão é sempre realizada via{' '}
                <strong>Pull Request GitOps</strong> (commits diretos na branch
                padrão não são permitidos). Ao confirmar, os{' '}
                <strong>Platform Admins</strong> serão notificados
                automaticamente para revisar e fazer merge ou recusar o PR.
              </Typography>
            </Box>

            <Box mt={2}>
              <TextField
                label="Motivo da exclusão (opcional)"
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
