import { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Chip,
  CircularProgress,
  FormControl,
  FormHelperText,
  IconButton,
  Paper,
  Tooltip,
  Typography,
  makeStyles,
} from '@material-ui/core';
import CheckCircleOutlineIcon from '@material-ui/icons/CheckCircleOutline';
import ErrorOutlineIcon from '@material-ui/icons/ErrorOutline';
import RefreshIcon from '@material-ui/icons/Refresh';
import { useApi } from '@backstage/core-plugin-api';
import { scmAuthApiRef } from '@backstage/integration-react';
import {
  FieldExtensionComponentProps,
  makeFieldSchema,
  useTemplateSecrets,
} from '@backstage/plugin-scaffolder-react';
import { createFormField } from '@backstage/plugin-scaffolder-react/alpha';
import {
  formatProjectRepoUrl,
  parseProjectRepoUrl,
} from './projectRepoUtils';

const useStyles = makeStyles(theme => ({
  card: {
    padding: theme.spacing(2),
    borderRadius: theme.shape.borderRadius,
    border: `1px solid ${theme.palette.divider}`,
    backgroundColor:
      theme.palette.type === 'dark'
        ? 'rgba(15, 23, 42, 0.7)'
        : theme.palette.background.default,
  },
  cardError: {
    borderColor: theme.palette.error.main,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.spacing(1),
    gap: theme.spacing(1),
  },
  title: {
    fontWeight: 600,
    fontSize: '0.9rem',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing(1),
    marginTop: theme.spacing(0.75),
    flexWrap: 'wrap',
  },
  label: {
    fontSize: '0.8rem',
    color: theme.palette.text.secondary,
  },
  mono: {
    fontFamily: 'monospace',
    fontSize: '0.85rem',
    padding: '2px 6px',
    borderRadius: 4,
    backgroundColor: theme.palette.action.hover,
    color: theme.palette.text.primary,
  },
  okChip: {
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    color: '#6ee7b7',
    border: '1px solid rgba(16, 185, 129, 0.45)',
    fontWeight: 600,
  },
  conflictChip: {
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    color: '#fca5a5',
    border: '1px solid rgba(239, 68, 68, 0.45)',
    fontWeight: 600,
  },
}));

export interface ServiceRepoFieldUiOptions {
  host?: string;
  owner?: string;
  serviceNameField?: string;
  requestUserCredentials?: {
    secretsKey: string;
    additionalScopes?: {
      github?: string[];
    };
  };
}

export const ServiceRepoFieldSchema = makeFieldSchema({
  output: z => z.string(),
  uiOptions: z =>
    z.object({
      host: z.string().optional(),
      owner: z.string().optional(),
      serviceNameField: z.string().optional(),
      requestUserCredentials: z
        .object({
          secretsKey: z.string(),
          additionalScopes: z
            .object({
              github: z.array(z.string()).optional(),
            })
            .optional(),
        })
        .optional(),
    }),
});

type AvailabilityState = 'idle' | 'checking' | 'available' | 'taken' | 'error';

const takenRepoSet = new Set<string>();

export function markRepoAvailability(
  host: string,
  owner: string,
  repo: string,
  isTaken: boolean,
): void {
  const key = `${host.toLowerCase()}::${owner.toLowerCase()}::${repo.toLowerCase()}`;
  if (isTaken) {
    takenRepoSet.add(key);
  } else {
    takenRepoSet.delete(key);
  }
}

export function clearRepoAvailabilityCache(): void {
  takenRepoSet.clear();
}

export const serviceRepoFieldValidation = (
  value: string,
  validation: { addError: (message: string) => void },
  context: {
    formData?: Record<string, unknown>;
    uiSchema?: {
      'ui:options'?: ServiceRepoFieldUiOptions;
    };
  },
): void => {
  const uiOptions = context.uiSchema?.['ui:options'];
  const expectedHost = (uiOptions?.host ?? 'github.com').toLowerCase();
  const expectedOwner = (
    uiOptions?.owner ?? 'Platform-Engineering-Project'
  ).toLowerCase();
  const serviceNameKey = uiOptions?.serviceNameField ?? 'name';
  const expectedServiceName =
    typeof context.formData?.[serviceNameKey] === 'string'
      ? (context.formData[serviceNameKey] as string).trim().toLowerCase()
      : '';

  const parsed = parseProjectRepoUrl(value);
  if (!parsed) {
    validation.addError(
      'Nome do serviço inválido para gerar o repositório GitHub.',
    );
    return;
  }

  if (
    parsed.host.toLowerCase() !== expectedHost ||
    parsed.owner.toLowerCase() !== expectedOwner
  ) {
    validation.addError(
      `O repositório deve pertencer a ${expectedHost}/${uiOptions?.owner ?? 'Platform-Engineering-Project'}.`,
    );
    return;
  }

  if (
    expectedServiceName &&
    parsed.repo.toLowerCase() !== expectedServiceName
  ) {
    validation.addError(
      `O nome do repositório (${parsed.repo}) deve ser idêntico ao Nome do serviço (${expectedServiceName}).`,
    );
    return;
  }

  const key = `${parsed.host.toLowerCase()}::${parsed.owner.toLowerCase()}::${parsed.repo.toLowerCase()}`;
  if (takenRepoSet.has(key)) {
    validation.addError(
      `O repositório "${parsed.owner}/${parsed.repo}" já existe no GitHub. Volte e escolha outro Nome do serviço.`,
    );
  }
};

export const ServiceRepoFieldComponent = (
  props: FieldExtensionComponentProps<string, ServiceRepoFieldUiOptions>,
) => {
  const { onChange, formData, formContext, uiSchema, rawErrors, schema } =
    props;
  const classes = useStyles();
  const scmAuthApi = useApi(scmAuthApiRef);
  const { setSecrets } = useTemplateSecrets();

  const uiOptions = uiSchema?.['ui:options'];
  const host = uiOptions?.host ?? 'github.com';
  const owner = uiOptions?.owner ?? 'Platform-Engineering-Project';
  const serviceNameField = uiOptions?.serviceNameField ?? 'name';
  const secretsKey = uiOptions?.requestUserCredentials?.secretsKey;
  const additionalScopes = uiOptions?.requestUserCredentials?.additionalScopes;

  const rawServiceName = (
    formContext?.formData as Record<string, unknown> | undefined
  )?.[serviceNameField];
  const serviceName =
    typeof rawServiceName === 'string' ? rawServiceName.trim() : '';

  const [availability, setAvailability] = useState<AvailabilityState>('idle');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [recheckNonce, setRecheckNonce] = useState(0);

  useEffect(() => {
    if (!serviceName) {
      if (formData) {
        onChange(undefined as unknown as string);
      }
      return;
    }
    const derivedUrl = formatProjectRepoUrl(host, owner, serviceName);
    if (formData !== derivedUrl) {
      onChange(derivedUrl);
    }
  }, [serviceName, host, owner, formData, onChange]);

  const checkAvailability = useCallback(
    async (signal?: AbortSignal) => {
      if (!serviceName) {
        setAvailability('idle');
        setStatusError(null);
        return;
      }

      setAvailability('checking');
      setStatusError(null);

      try {
        const { token } = await scmAuthApi.getCredentials({
          url: `https://${host}`,
          additionalScope: {
            repoWrite: true,
            customScopes: additionalScopes,
          },
        });

        if (secretsKey) {
          setSecrets({ [secretsKey]: token });
        }

        const response = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(serviceName)}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/vnd.github+json',
              'X-GitHub-Api-Version': '2022-11-28',
            },
            signal,
          },
        );

        if (signal?.aborted) {
          return;
        }

        if (response.status === 404) {
          markRepoAvailability(host, owner, serviceName, false);
          setAvailability('available');
        } else if (response.ok) {
          markRepoAvailability(host, owner, serviceName, true);
          setAvailability('taken');
          setStatusError(
            `O repositório ${owner}/${serviceName} já existe. Volte à etapa anterior e informe outro Nome do serviço.`,
          );
        } else {
          markRepoAvailability(host, owner, serviceName, false);
          setAvailability('error');
          setStatusError(
            `Não foi possível verificar disponibilidade no GitHub (HTTP ${response.status}).`,
          );
        }
      } catch (err) {
        if (signal?.aborted) {
          return;
        }
        setAvailability('error');
        setStatusError(
          err instanceof Error
            ? err.message
            : 'Falha ao autenticar com o GitHub.',
        );
      }
    },
    [scmAuthApi, setSecrets, host, owner, serviceName, secretsKey, additionalScopes],
  );

  useEffect(() => {
    const controller = new AbortController();
    checkAvailability(controller.signal);
    return () => controller.abort();
  }, [checkAvailability, recheckNonce]);

  const hasError =
    availability === 'taken' ||
    availability === 'error' ||
    Boolean(rawErrors?.length);

  let statusChip: JSX.Element | null = null;
  if (availability === 'checking') {
    statusChip = <CircularProgress size={16} />;
  } else if (availability === 'available') {
    statusChip = (
      <Chip
        size="small"
        icon={<CheckCircleOutlineIcon style={{ color: '#6ee7b7' }} />}
        label="Disponível"
        className={classes.okChip}
      />
    );
  } else if (availability === 'taken') {
    statusChip = (
      <Chip
        size="small"
        icon={<ErrorOutlineIcon style={{ color: '#fca5a5' }} />}
        label="Já existe"
        className={classes.conflictChip}
      />
    );
  }

  let helperMessage =
    (uiSchema?.['ui:description'] as string | undefined) ??
    schema.description ??
    'O repositório GitHub e o namespace Kubernetes são definidos automaticamente pelo Nome do serviço.';
  if (statusError) {
    helperMessage = statusError;
  } else if (rawErrors && rawErrors.length > 0) {
    helperMessage = rawErrors[0];
  }

  return (
    <FormControl fullWidth margin="normal" error={hasError}>
      <Paper
        variant="outlined"
        className={`${classes.card} ${hasError ? classes.cardError : ''}`}
      >
        <Box className={classes.header}>
          <Typography className={classes.title}>
            {(uiSchema?.['ui:title'] as string | undefined) ??
              schema.title ??
              'Repositório e Namespace (automático)'}
          </Typography>
          <Box display="flex" alignItems="center" style={{ gap: 6 }}>
            {statusChip}
            <Tooltip title="Revalidar disponibilidade no GitHub">
              <IconButton
                size="small"
                aria-label="Revalidar disponibilidade"
                onClick={() => setRecheckNonce(n => n + 1)}
              >
                <RefreshIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>
        </Box>

        <Box className={classes.row}>
          <Typography className={classes.label}>Repositório GitHub</Typography>
          <span className={classes.mono}>
            {serviceName ? `${owner}/${serviceName}` : '—'}
          </span>
        </Box>

        <Box className={classes.row}>
          <Typography className={classes.label}>
            Namespace Kubernetes
          </Typography>
          <span className={classes.mono}>{serviceName || '—'}</span>
        </Box>
      </Paper>
      <FormHelperText>{helperMessage}</FormHelperText>
    </FormControl>
  );
};

export const ServiceRepoField = createFormField({
  name: 'ServiceRepoField',
  component: ServiceRepoFieldComponent,
  validation: serviceRepoFieldValidation,
  schema: ServiceRepoFieldSchema,
});
