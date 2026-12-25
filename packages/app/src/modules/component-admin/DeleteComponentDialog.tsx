import { useEffect, useState } from 'react';
import {
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  TextField,
  Typography,
  makeStyles,
} from '@material-ui/core';
import DeleteForeverIcon from '@material-ui/icons/DeleteForever';
import WarningIcon from '@material-ui/icons/Warning';
import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from '@backstage/core-plugin-api';
import { Link } from '@backstage/core-components';
import {
  ComponentDeleteContext,
  ComponentDeleteMode,
} from './componentAdminUtils';

const useStyles = makeStyles(theme => ({
  dangerBox: {
    display: 'flex',
    gap: theme.spacing(1.5),
    padding: theme.spacing(1.5),
    borderRadius: theme.shape.borderRadius,
    border: `1px solid ${theme.palette.error.main}`,
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(244, 67, 54, 0.14)'
        : 'rgba(244, 67, 54, 0.08)',
    marginBottom: theme.spacing(2),
  },
  warnBox: {
    padding: theme.spacing(1.5),
    borderRadius: theme.shape.borderRadius,
    border: `1px solid ${theme.palette.warning.main}`,
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(255, 193, 7, 0.12)'
        : 'rgba(255, 193, 7, 0.08)',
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
  modeOption: {
    marginBottom: theme.spacing(1),
    padding: theme.spacing(1, 1.5),
    borderRadius: theme.shape.borderRadius,
    border: `1px solid ${theme.palette.divider}`,
  },
  deleteBtn: {
    backgroundColor: theme.palette.error.main,
    color: theme.palette.error.contrastText,
    '&:hover': {
      backgroundColor: theme.palette.error.dark,
    },
  },
  code: {
    fontFamily: 'monospace',
    fontSize: '0.85em',
    padding: '1px 5px',
    borderRadius: 4,
    backgroundColor: theme.palette.action.hover,
  },
}));

export interface DeleteComponentDialogProps {
  open: boolean;
  context: ComponentDeleteContext;
  onClose: () => void;
  onDeleted: (summary: string) => void;
}

export const DeleteComponentDialog = ({
  open,
  context,
  onClose,
  onDeleted,
}: DeleteComponentDialogProps) => {
  const classes = useStyles();
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);

  const defaultMode: ComponentDeleteMode = context.repoSlug
    ? 'remove-catalog-file'
    : 'catalog-only';

  const [mode, setMode] = useState<ComponentDeleteMode>(defaultMode);
  const [reason, setReason] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [ackInfra, setAckInfra] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMode(context.repoSlug ? 'remove-catalog-file' : 'catalog-only');
      setReason('');
      setConfirmName('');
      setAckInfra(false);
      setSubmitting(false);
      setError(null);
    }
  }, [open, context.repoSlug]);

  const hasLinkedInfra = context.linkedResources.length > 0;
  const canConfirm =
    !submitting &&
    !context.isProtected &&
    Boolean(context.uid) &&
    confirmName.trim() === context.name &&
    (!hasLinkedInfra || ackInfra);

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const baseUrl = await discoveryApi.getBaseUrl('component-admin');
      const res = await fetchApi.fetch(`${baseUrl}/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityUid: context.uid,
          componentName: context.name,
          entityNamespace: context.namespace,
          mode,
          repoSlug: context.repoSlug ?? undefined,
          catalogPath: context.catalogPath,
          reason: reason.trim() || undefined,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        githubAction?: string;
      };

      if (!res.ok || !data.ok) {
        throw new Error(
          data.error || `Erro ao excluir componente (HTTP ${res.status}).`,
        );
      }

      onDeleted(data.githubAction || 'Componente removido do catálogo.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={submitting ? undefined : onClose}
      maxWidth="sm"
      fullWidth
    >
      <DialogTitle>
        Excluir Componente (Ação Exclusiva de Platform Admins)
      </DialogTitle>
      <DialogContent dividers>
        <Box className={classes.dangerBox}>
          <WarningIcon color="error" />
          <Box>
            <Typography variant="subtitle2">
              Você está prestes a excluir o componente{' '}
              <span className={classes.code}>{context.name}</span>.
            </Typography>
            <Typography variant="body2">
              Esta ação é validada no backend exclusivamente para{' '}
              <span className={classes.code}>group:default/platform-admins</span>{' '}
              e gera trilha de auditoria.
            </Typography>
          </Box>
        </Box>

        {hasLinkedInfra && (
          <Box className={classes.warnBox}>
            <Typography variant="subtitle2" gutterBottom>
              Atenção: {context.linkedResources.length} recurso(s) de
              infraestrutura vinculado(s)
            </Typography>
            <Typography variant="body2" paragraph style={{ marginBottom: 8 }}>
              Este componente possui dependências de infraestrutura no catálogo (
              {context.linkedResources.map(r => (
                <span key={r} className={classes.code} style={{ marginRight: 6 }}>
                  {r}
                </span>
              ))}
              ). Recomenda-se desalocar primeiro pela tela{' '}
              <Link to="/infra">Infraestrutura (/infra)</Link> para não deixar
              recursos órfãos no cluster.
            </Typography>
            <FormControlLabel
              control={
                <Checkbox
                  checked={ackInfra}
                  onChange={e => setAckInfra(e.target.checked)}
                  color="primary"
                />
              }
              label="Estou ciente dos recursos de infraestrutura vinculados e desejo prosseguir"
            />
          </Box>
        )}

        <Typography variant="subtitle2" gutterBottom>
          Modo de exclusão
        </Typography>

        <RadioGroup
          value={mode}
          onChange={e => setMode(e.target.value as ComponentDeleteMode)}
        >
          {context.repoSlug && (
            <Box className={classes.modeOption}>
              <FormControlLabel
                value="remove-catalog-file"
                control={<Radio color="primary" />}
                label={
                  <Box>
                    <Typography variant="body2">
                      <strong>
                        Remover do catálogo + apagar{' '}
                        <span className={classes.code}>
                          {context.catalogPath}
                        </span>{' '}
                        no GitHub (Recomendado)
                      </strong>
                    </Typography>
                    <Typography variant="caption" color="textSecondary">
                      Preserva o código no repositório{' '}
                      <code>{context.repoSlug}</code> e impede que o provider{' '}
                      <code>idpProjects</code> reimporte o componente
                      automaticamente.
                    </Typography>
                  </Box>
                }
              />
            </Box>
          )}

          {context.repoSlug && (
            <Box className={classes.modeOption}>
              <FormControlLabel
                value="delete-repo"
                control={<Radio color="secondary" />}
                label={
                  <Box>
                    <Typography variant="body2" color="error">
                      <strong>
                        Excluir repositório inteiro no GitHub + catálogo
                        (Irreversível)
                      </strong>
                    </Typography>
                    <Typography variant="caption" color="textSecondary">
                      Apaga permanentemente <code>{context.repoSlug}</code> no
                      GitHub (requer escopo <code>delete_repo</code> no token) e
                      remove a entidade do catálogo.
                    </Typography>
                  </Box>
                }
              />
            </Box>
          )}

          <Box className={classes.modeOption}>
            <FormControlLabel
              value="catalog-only"
              control={<Radio color="primary" />}
              label={
                <Box>
                  <Typography variant="body2">
                    <strong>Remover apenas do catálogo Backstage</strong>
                  </Typography>
                  <Typography variant="caption" color="textSecondary">
                    {context.repoSlug
                      ? `Atenção: se ${context.catalogPath} permanecer em ${context.repoSlug}, o catálogo reimportará o componente na próxima sincronização.`
                      : 'Remove imediatamente a entidade do catálogo do Backstage.'}
                  </Typography>
                </Box>
              }
            />
          </Box>
        </RadioGroup>

        <TextField
          fullWidth
          variant="outlined"
          size="small"
          margin="normal"
          label="Motivo da exclusão (opcional, registrado na auditoria)"
          placeholder="Ex.: Serviço descontinuado / migrado para outro domínio"
          value={reason}
          onChange={e => setReason(e.target.value)}
          disabled={submitting}
        />

        <TextField
          fullWidth
          variant="outlined"
          size="small"
          margin="normal"
          label={`Digite "${context.name}" para confirmar`}
          value={confirmName}
          onChange={e => setConfirmName(e.target.value)}
          disabled={submitting}
          helperText={`Confirmação obrigatória: ${context.name}`}
        />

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
          className={classes.deleteBtn}
          disabled={!canConfirm}
          onClick={handleConfirm}
          startIcon={
            submitting ? (
              <CircularProgress size={16} color="inherit" />
            ) : (
              <DeleteForeverIcon />
            )
          }
        >
          {submitting ? 'Excluindo...' : 'Confirmar Exclusão'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
