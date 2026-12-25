import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Typography,
  makeStyles,
} from '@material-ui/core';
import DeleteForeverIcon from '@material-ui/icons/DeleteForever';
import SecurityIcon from '@material-ui/icons/Security';
import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from '@backstage/core-plugin-api';
import { useEntity } from '@backstage/plugin-catalog-react';
import { DeleteComponentDialog } from './DeleteComponentDialog';
import { extractComponentDeleteContext } from './componentAdminUtils';

const useStyles = makeStyles(theme => ({
  card: {
    border: `1px solid ${
      theme.palette.type === 'dark'
        ? 'rgba(244, 67, 54, 0.45)'
        : 'rgba(244, 67, 54, 0.35)'
    }`,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.spacing(1.5),
    gap: theme.spacing(1),
  },
  titleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(1),
  },
  adminChip: {
    backgroundColor: 'rgba(244, 67, 54, 0.16)',
    color: '#ff8a80',
    border: '1px solid rgba(244, 67, 54, 0.45)',
    fontWeight: 600,
  },
  deleteBtn: {
    backgroundColor: theme.palette.error.main,
    color: theme.palette.error.contrastText,
    '&:hover': {
      backgroundColor: theme.palette.error.dark,
    },
  },
  metaRow: {
    marginBottom: theme.spacing(2),
  },
}));

export const ComponentAdminDeleteCard = () => {
  const classes = useStyles();
  const { entity } = useEntity();
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);
  const navigate = useNavigate();

  const [isAdmin, setIsAdmin] = useState(false);
  const [checked, setChecked] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const context = useMemo(
    () => extractComponentDeleteContext(entity),
    [entity],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const baseUrl = await discoveryApi.getBaseUrl('component-admin');
        const res = await fetchApi.fetch(`${baseUrl}/access`);
        if (!res.ok) {
          if (active) setIsAdmin(false);
          return;
        }
        const data = (await res.json()) as { isAdmin?: boolean };
        if (active) {
          setIsAdmin(Boolean(data.isAdmin));
        }
      } catch {
        if (active) {
          setIsAdmin(false);
        }
      } finally {
        if (active) {
          setChecked(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [discoveryApi, fetchApi]);

  // Card completamente oculto para usuários não-admin
  if (!checked || !isAdmin) {
    return null;
  }

  return (
    <>
      <Card className={classes.card} variant="outlined">
        <CardContent>
          <Box className={classes.header}>
            <Box className={classes.titleRow}>
              <SecurityIcon color="error" fontSize="small" />
              <Typography variant="h6">Administração do Componente</Typography>
            </Box>
            <Chip
              size="small"
              label="Platform Admins"
              className={classes.adminChip}
            />
          </Box>

          <Box className={classes.metaRow}>
            <Typography variant="body2" color="textSecondary" paragraph>
              Exclusão definitiva ou desregistro gerenciado deste componente.
              Disponível exclusivamente para membros de{' '}
              <code>group:default/platform-admins</code>.
            </Typography>
            {context.repoSlug && (
              <Typography variant="caption" color="textSecondary" display="block">
                Repositório GitHub: <code>{context.repoSlug}</code>
              </Typography>
            )}
            {context.linkedResources.length > 0 && (
              <Typography
                variant="caption"
                display="block"
                style={{ color: '#ffd54f', marginTop: 4 }}
              >
                Possui {context.linkedResources.length} recurso(s) de
                infraestrutura vinculado(s).
              </Typography>
            )}
          </Box>

          {context.isProtected ? (
            <Typography variant="caption" color="textSecondary">
              Este componente faz parte do núcleo da plataforma e está protegido
              contra exclusão.
            </Typography>
          ) : (
            <Button
              variant="contained"
              size="small"
              className={classes.deleteBtn}
              startIcon={<DeleteForeverIcon />}
              onClick={() => setDialogOpen(true)}
            >
              Excluir Componente
            </Button>
          )}
        </CardContent>
      </Card>

      <DeleteComponentDialog
        open={dialogOpen}
        context={context}
        onClose={() => setDialogOpen(false)}
        onDeleted={() => {
          setDialogOpen(false);
          navigate('/catalog');
        }}
      />
    </>
  );
};
