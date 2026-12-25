import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Chip,
  CircularProgress,
  FormControl,
  FormHelperText,
  IconButton,
  Link,
  TextField,
  Tooltip,
  Typography,
  makeStyles,
} from '@material-ui/core';
import Autocomplete from '@material-ui/lab/Autocomplete';
import RefreshIcon from '@material-ui/icons/Refresh';
import LockOutlinedIcon from '@material-ui/icons/LockOutlined';
import PublicIcon from '@material-ui/icons/Public';
import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from '@backstage/core-plugin-api';
import { scmAuthApiRef } from '@backstage/integration-react';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import {
  FieldExtensionComponentProps,
  makeFieldSchema,
  useTemplateSecrets,
} from '@backstage/plugin-scaffolder-react';
import { createFormField } from '@backstage/plugin-scaffolder-react/alpha';
import {
  DEFAULT_EXCLUDED_REPOS,
  DEFAULT_EXCLUDED_TOPICS,
  GitHubRepoApiItem,
  ProjectRepoOption,
  buildCatalogFallbackRepos,
  buildProjectRepoOptions,
  fetchGitHubOrgRepos,
  formatProjectRepoUrl,
  getVerifiedRepos,
  matchesRepoQuery,
  parseProjectRepoUrl,
  setVerifiedRepos,
} from './projectRepoUtils';

const useStyles = makeStyles(theme => ({
  optionRoot: {
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    padding: theme.spacing(0.5, 0),
  },
  optionHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing(1),
    flexWrap: 'wrap',
  },
  optionName: {
    fontWeight: 600,
    fontSize: '0.9rem',
    color: theme.palette.text.primary,
  },
  chipsRow: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(0.5),
  },
  catalogChip: {
    height: 20,
    fontSize: '0.7rem',
    fontWeight: 600,
    backgroundColor: 'rgba(59, 130, 246, 0.18)',
    color: '#93c5fd',
    border: '1px solid rgba(59, 130, 246, 0.4)',
  },
  visibilityChip: {
    height: 20,
    fontSize: '0.7rem',
    color: theme.palette.text.secondary,
    borderColor: theme.palette.divider,
  },
  optionDescription: {
    fontSize: '0.78rem',
    color: theme.palette.text.secondary,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  metaRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: theme.spacing(0.5),
  },
  errorBox: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: theme.spacing(0.5),
    gap: theme.spacing(1),
  },
}));

export const ProjectRepoPickerFieldSchema = makeFieldSchema({
  output: z => z.string(),
  uiOptions: z =>
    z.object({
      host: z
        .string()
        .optional()
        .describe('Host SCM (padrão: github.com)'),
      owner: z
        .string()
        .optional()
        .describe('Organização GitHub dos projetos (padrão: Platform-Engineering-Project)'),
      excludedRepos: z
        .array(z.string())
        .optional()
        .describe('Repositórios de plataforma excluídos da lista (ex.: idp-templates)'),
      excludedTopics: z
        .array(z.string())
        .optional()
        .describe('Tópicos GitHub que marcam repositórios não elegíveis'),
      onlyCatalogComponents: z
        .boolean()
        .optional()
        .describe('Se true, exibe apenas repositórios já registrados como Component no catálogo'),
      requestUserCredentials: z
        .object({
          secretsKey: z.string(),
          additionalScopes: z
            .object({
              github: z.array(z.string()).optional(),
            })
            .optional(),
        })
        .optional()
        .describe('Configuração de credencial OAuth do usuário'),
    }),
});

export interface ProjectRepoPickerUiOptions {
  host?: string;
  owner?: string;
  excludedRepos?: string[];
  excludedTopics?: string[];
  onlyCatalogComponents?: boolean;
  requestUserCredentials?: {
    secretsKey: string;
    additionalScopes?: {
      github?: string[];
    };
  };
}

export const projectRepoPickerValidation = (
  value: string,
  validation: { addError: (message: string) => void },
  context: {
    uiSchema?: {
      'ui:options'?: ProjectRepoPickerUiOptions;
    };
  },
): void => {
  const uiOptions = context.uiSchema?.['ui:options'];
  const expectedHost = (uiOptions?.host ?? 'github.com').toLowerCase();
  const expectedOwner = uiOptions?.owner?.toLowerCase();
  const excludedRepos = new Set(
    (uiOptions?.excludedRepos ?? DEFAULT_EXCLUDED_REPOS).map((r: string) =>
      r.toLowerCase(),
    ),
  );

  const parsed = parseProjectRepoUrl(value);
  if (!parsed) {
    validation.addError('Selecione um repositório real de projeto na lista.');
    return;
  }

  if (parsed.host.toLowerCase() !== expectedHost) {
    validation.addError(`Host inválido: esperado ${expectedHost}.`);
    return;
  }

  if (expectedOwner && parsed.owner.toLowerCase() !== expectedOwner) {
    validation.addError(
      `Apenas repositórios da organização ${uiOptions?.owner} são permitidos.`,
    );
    return;
  }

  if (excludedRepos.has(parsed.repo.toLowerCase())) {
    validation.addError(
      `O repositório "${parsed.repo}" não é elegível para alocação de recursos de projeto.`,
    );
    return;
  }

  const verified = getVerifiedRepos(parsed.host, parsed.owner);
  if (verified && !verified.has(parsed.repo.toLowerCase())) {
    validation.addError(
      `Repositório "${parsed.repo}" não encontrado entre os projetos reais disponíveis.`,
    );
  }
};

function getHelperDescription(params: {
  loadError: string | null;
  rawErrors?: string[];
  description?: string;
  owner: string;
  loading: boolean;
  repoCount: number;
}): string {
  if (params.loadError) {
    return params.loadError;
  }
  if (params.rawErrors && params.rawErrors.length > 0) {
    return params.rawErrors[0];
  }
  if (params.loading) {
    return `Carregando repositórios reais da organização ${params.owner}...`;
  }
  const base =
    params.description ??
    'Selecione um repositório real existente. Comece a digitar para buscar.';
  return `${base} (Org: ${params.owner} · ${params.repoCount} projeto(s) disponível(is))`;
}

export const ProjectRepoPickerComponent = (
  props: FieldExtensionComponentProps<string, ProjectRepoPickerUiOptions>,
) => {
  const {
    onChange,
    rawErrors,
    required,
    formData,
    schema,
    uiSchema,
    disabled,
  } = props;

  const classes = useStyles();
  const scmAuthApi = useApi(scmAuthApiRef);
  const catalogApi = useApi(catalogApiRef);
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);
  const { setSecrets } = useTemplateSecrets();

  const uiOptions = uiSchema?.['ui:options'];
  const host = uiOptions?.host ?? 'github.com';
  const owner = uiOptions?.owner ?? 'Platform-Engineering-Project';
  const onlyCatalogComponents = uiOptions?.onlyCatalogComponents ?? false;
  const secretsKey = uiOptions?.requestUserCredentials?.secretsKey;
  const additionalScopes = uiOptions?.requestUserCredentials?.additionalScopes;

  const excludedReposKey = JSON.stringify(
    uiOptions?.excludedRepos ?? DEFAULT_EXCLUDED_REPOS,
  );
  const excludedTopicsKey = JSON.stringify(
    uiOptions?.excludedTopics ?? DEFAULT_EXCLUDED_TOPICS,
  );

  const excludedRepos = useMemo<string[]>(
    () => JSON.parse(excludedReposKey),
    [excludedReposKey],
  );
  const excludedTopics = useMemo<string[]>(
    () => JSON.parse(excludedTopicsKey),
    [excludedTopicsKey],
  );

  const [options, setOptions] = useState<ProjectRepoOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const hasOAuthTokenRef = useRef(false);

  const loadRepositories = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setLoadError(null);
      setFallbackNotice(null);

      try {
        const catalogPromise = catalogApi
          .getEntities({
            filter: { kind: 'Component' },
            fields: [
              'metadata.name',
              'metadata.title',
              'metadata.description',
              'metadata.tags',
              'metadata.annotations',
              'spec.type',
            ],
          })
          .catch(() => ({ items: [] }));

        let githubRepos: GitHubRepoApiItem[] = [];
        let oauthError: string | null = null;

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
          hasOAuthTokenRef.current = Boolean(token);

          githubRepos = await fetchGitHubOrgRepos({ owner, token, signal });
        } catch (err) {
          if (signal?.aborted) {
            return;
          }
          oauthError =
            err instanceof Error
              ? err.message
              : 'Falha ao autenticar com o GitHub.';
        }

        const catalogResponse = await catalogPromise;

        if (signal?.aborted) {
          return;
        }

        let built = buildProjectRepoOptions({
          repos: githubRepos,
          catalogEntities: catalogResponse.items,
          excludedRepos,
          excludedTopics,
          onlyCatalogComponents,
        });

        // Se o token OAuth do usuário não retornou repositórios privados da org
        // (ex.: OAuth App ainda sem aprovação na org), consulta via backend da plataforma
        // e, em último caso, via Components já importados no catálogo.
        if (built.length === 0) {
          let backendRepos: GitHubRepoApiItem[] = [];
          try {
            const baseUrl = await discoveryApi.getBaseUrl('infra-notifications');
            const backendResp = await fetchApi.fetch(
              `${baseUrl}/org-repos?owner=${encodeURIComponent(owner)}`,
              { signal },
            );
            if (backendResp.ok) {
              const payload = (await backendResp.json()) as {
                items?: GitHubRepoApiItem[];
              };
              backendRepos = Array.isArray(payload.items) ? payload.items : [];
            }
          } catch {
            // Ignora erro do fallback de backend e tenta catálogo
          }

          if (signal?.aborted) {
            return;
          }

          const fallbackSource =
            backendRepos.length > 0
              ? backendRepos
              : buildCatalogFallbackRepos(owner, catalogResponse.items);

          built = buildProjectRepoOptions({
            repos: fallbackSource,
            catalogEntities: catalogResponse.items,
            excludedRepos,
            excludedTopics,
            onlyCatalogComponents,
          });

          if (built.length > 0) {
            setFallbackNotice(
              oauthError
                ? `Lista carregada pela integração da plataforma (${oauthError}).`
                : `Lista carregada via integração da org ${owner}. Se a abertura do PR falhar por permissão, autorize o OAuth App nas configurações da organização no GitHub.`,
            );
          } else if (oauthError) {
            setLoadError(oauthError);
          }
        }

        setVerifiedRepos(
          host,
          owner,
          built.map(item => item.name),
        );
        setOptions(built);
      } catch (error) {
        if (signal?.aborted) {
          return;
        }
        const message =
          error instanceof Error
            ? error.message
            : 'Erro ao carregar repositórios do GitHub.';
        setLoadError(message);
        setOptions([]);
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [
      scmAuthApi,
      catalogApi,
      discoveryApi,
      fetchApi,
      setSecrets,
      host,
      owner,
      secretsKey,
      additionalScopes,
      excludedRepos,
      excludedTopics,
      onlyCatalogComponents,
    ],
  );

  useEffect(() => {
    const controller = new AbortController();
    loadRepositories(controller.signal);
    return () => controller.abort();
  }, [loadRepositories, reloadNonce]);

  const parsedValue = useMemo(
    () => parseProjectRepoUrl(formData),
    [formData],
  );

  const selectedOption = useMemo(() => {
    if (!parsedValue) {
      return null;
    }
    return (
      options.find(
        opt => opt.name.toLowerCase() === parsedValue.repo.toLowerCase(),
      ) ?? null
    );
  }, [options, parsedValue]);

  const hasError = Boolean(loadError) || Boolean(rawErrors?.length);
  const label =
    (uiSchema?.['ui:title'] as string | undefined) ??
    schema.title ??
    'Repositório do projeto';
  const description =
    (uiSchema?.['ui:description'] as string | undefined) ?? schema.description;

  const helperText = getHelperDescription({
    loadError,
    rawErrors,
    description,
    owner,
    loading,
    repoCount: options.length,
  });

  const handleRefreshClick = (event: React.MouseEvent) => {
    event.stopPropagation();
    setReloadNonce(n => n + 1);
  };

  return (
    <FormControl fullWidth margin="normal" required={required} error={hasError}>
      <Autocomplete<ProjectRepoOption, false, false, false>
        id="project-repo-picker"
        options={options}
        value={selectedOption}
        loading={loading}
        loadingText="Carregando repositórios..."
        noOptionsText="Nenhum projeto real encontrado com esse filtro"
        disabled={disabled}
        openOnFocus
        autoHighlight
        clearOnBlur
        handleHomeEndKeys
        getOptionLabel={option => option.name}
        getOptionSelected={(opt, val) => opt.name === val.name}
        filterOptions={(opts, state) =>
          opts.filter(opt => matchesRepoQuery(opt, state.inputValue))
        }
        onChange={(_, newValue) => {
          if (!newValue) {
            onChange(undefined as unknown as string);
            return;
          }
          onChange(formatProjectRepoUrl(host, owner, newValue.name));
          if (secretsKey && !hasOAuthTokenRef.current) {
            scmAuthApi
              .getCredentials({
                url: `https://${host}`,
                additionalScope: {
                  repoWrite: true,
                  customScopes: additionalScopes,
                },
              })
              .then(({ token }) => {
                if (token) {
                  setSecrets({ [secretsKey]: token });
                  hasOAuthTokenRef.current = true;
                }
              })
              .catch(() => {
                // O usuário ainda pode autorizar clicando no botão de recarregar
              });
          }
        }}
        renderOption={option => (
          <Box className={classes.optionRoot}>
            <Box className={classes.optionHeader}>
              <Typography className={classes.optionName}>
                {option.name}
              </Typography>
              <Box className={classes.chipsRow}>
                {option.inCatalog && (
                  <Chip
                    size="small"
                    label={
                      option.catalogStack
                        ? `Catálogo · ${option.catalogStack}`
                        : 'Catálogo'
                    }
                    className={classes.catalogChip}
                  />
                )}
                <Chip
                  size="small"
                  variant="outlined"
                  icon={
                    option.isPrivate ? (
                      <LockOutlinedIcon style={{ fontSize: 13 }} />
                    ) : (
                      <PublicIcon style={{ fontSize: 13 }} />
                    )
                  }
                  label={option.isPrivate ? 'Privado' : 'Público'}
                  className={classes.visibilityChip}
                />
              </Box>
            </Box>
            {option.description && (
              <Typography className={classes.optionDescription}>
                {option.description}
              </Typography>
            )}
          </Box>
        )}
        renderInput={params => (
          <TextField
            {...params}
            label={label}
            placeholder="Digite para buscar um projeto existente..."
            required={required}
            error={hasError}
            variant="outlined"
            InputProps={{
              ...params.InputProps,
              endAdornment: (
                <>
                  {loading ? (
                    <CircularProgress color="inherit" size={18} />
                  ) : (
                    <Tooltip title="Recarregar repositórios da organização">
                      <IconButton
                        size="small"
                        aria-label="Recarregar repositórios"
                        onClick={handleRefreshClick}
                        onMouseDown={e => e.stopPropagation()}
                      >
                        <RefreshIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                  {params.InputProps.endAdornment}
                </>
              ),
            }}
          />
        )}
      />
      <FormHelperText>{helperText}</FormHelperText>
      {fallbackNotice && !loadError && (
        <Box
          mt={1}
          p={1.25}
          borderRadius={4}
          style={{
            backgroundColor: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
          }}
        >
          <Typography variant="caption" style={{ color: '#fcd34d', display: 'block' }}>
            <strong>Atenção (OAuth GitHub na org {owner}):</strong> {fallbackNotice}{' '}
            Para evitar erro <code>404 Not Found</code> ao abrir o Pull Request em repositórios privados, autorize o OAuth App em{' '}
            <Link
              href={`https://github.com/organizations/${owner}/settings/oauth_application_policy`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: '#93c5fd', textDecoration: 'underline' }}
            >
              OAuth App access restrictions ({owner})
            </Link>{' '}
            ou clique em <strong>Grant</strong> em{' '}
            <Link
              href="https://github.com/settings/applications"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: '#93c5fd', textDecoration: 'underline' }}
            >
              GitHub Authorized OAuth Apps
            </Link>
            .
          </Typography>
        </Box>
      )}
      {selectedOption && (
        <FormHelperText style={{ marginTop: 2 }}>
          Namespace Kubernetes automático:{' '}
          <strong>{selectedOption.name.toLowerCase()}</strong>
        </FormHelperText>
      )}
    </FormControl>
  );
};

export const ProjectRepoPickerField = createFormField({
  name: 'ProjectRepoPicker',
  component: ProjectRepoPickerComponent,
  validation: projectRepoPickerValidation,
  schema: ProjectRepoPickerFieldSchema,
});
