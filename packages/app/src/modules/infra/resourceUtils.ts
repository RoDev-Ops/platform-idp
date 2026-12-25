import {
  ANNOTATION_LOCATION,
  ANNOTATION_SOURCE_LOCATION,
  Entity,
  RELATION_DEPENDENCY_OF,
  stringifyEntityRef,
} from '@backstage/catalog-model';

export interface GitSourceInfo {
  owner: string;
  repo: string;
  branch: string;
  repoSlug: string;
  repoUrl: string;
  catalogPath: string;
  xrCandidates: string[];
}

export interface InfraResourceInfo {
  entity: Entity;
  entityRef: string;
  name: string;
  title: string;
  description: string;
  type: string;
  owner: string;
  system?: string;
  namespace?: string;
  environment?: 'dev' | 'staging' | 'prod' | string;
  kubernetesId?: string;
  region?: string;
  team?: string;
  tags: string[];
  consumers: string[];
  gitSource: GitSourceInfo | null;
}

export interface InfraTypeMeta {
  type: string;
  label: string;
  description: string;
}

export interface InfraResourceGroup extends InfraTypeMeta {
  items: InfraResourceInfo[];
}

const KNOWN_TYPE_META: Record<string, { label: string; description: string }> =
  {
    's3-bucket': {
      label: 'Buckets S3',
      description: 'Armazenamento de objetos provisionado via Crossplane',
    },
    'storage-bucket': {
      label: 'Storage Buckets',
      description: 'Armazenamento de objetos provisionado via Crossplane',
    },
    database: {
      label: 'Bancos de Dados',
      description: 'Instâncias de banco de dados gerenciadas',
    },
    'postgres-database': {
      label: 'Bancos PostgreSQL',
      description: 'Instâncias PostgreSQL provisionadas via Crossplane',
    },
    'mysql-database': {
      label: 'Bancos MySQL',
      description: 'Instâncias MySQL provisionadas via Crossplane',
    },
    queue: {
      label: 'Filas de Mensageria',
      description: 'Filas assíncronas para integração entre serviços',
    },
    'sqs-queue': {
      label: 'Filas SQS',
      description: 'Filas Amazon SQS provisionadas via Crossplane',
    },
    cache: {
      label: 'Caches',
      description: 'Armazenamento em memória de baixa latência',
    },
    'redis-cache': {
      label: 'Caches Redis',
      description: 'Clusters Redis provisionados via Crossplane',
    },
    cluster: {
      label: 'Clusters',
      description: 'Clusters de computação / Kubernetes',
    },
    topic: {
      label: 'Tópicos Pub/Sub',
      description: 'Tópicos de eventos e streaming',
    },
  };

const AWS_REGION_REGEX = /^[a-z]{2}-[a-z]+-\d+$/;
const GITHUB_LOCATION_REGEX =
  /^url:https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|tree)\/([^/]+)\/(.+?)\/?$/;

export function getTypeMeta(rawType: string): InfraTypeMeta {
  const type = (rawType || 'outros').trim().toLowerCase();
  const known = KNOWN_TYPE_META[type];
  if (known) {
    return { type, ...known };
  }
  const label = type
    .split(/[-_]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
  return {
    type,
    label: label || 'Outros Recursos',
    description: `Recursos de infraestrutura do tipo ${type}`,
  };
}

function stripLeadingSlash(p: string): string {
  return p.replace(/^\/+/, '');
}

function deriveShortName(entityName: string, namespace?: string): string {
  if (namespace && entityName.startsWith(`${namespace}-`)) {
    return entityName.slice(namespace.length + 1);
  }
  return entityName;
}

export function parseGitSource(entity: Entity): GitSourceInfo | null {
  const annotations = entity.metadata.annotations ?? {};
  const locationCandidates = [
    annotations[ANNOTATION_LOCATION],
    annotations[ANNOTATION_SOURCE_LOCATION],
  ].filter((v): v is string => Boolean(v));

  let match: RegExpMatchArray | null = null;
  for (const loc of locationCandidates) {
    const m = loc.match(GITHUB_LOCATION_REGEX);
    if (m) {
      match = m;
      break;
    }
  }
  if (!match) {
    return null;
  }

  const [, owner, repo, branch, rawPath] = match;
  const cleanRawPath = stripLeadingSlash(rawPath);
  const explicitCatalogPath = annotations['idp.rodevops.io/catalog-path'];
  let catalogPath: string;
  if (explicitCatalogPath) {
    catalogPath = stripLeadingSlash(explicitCatalogPath);
  } else if (/\.ya?ml$/i.test(cleanRawPath)) {
    catalogPath = cleanRawPath;
  } else {
    catalogPath = `${cleanRawPath}/catalog-info.yaml`;
  }

  const explicitXrPath = annotations['idp.rodevops.io/xr-path'];
  const xrCandidates: string[] = [];
  if (explicitXrPath) {
    xrCandidates.push(stripLeadingSlash(explicitXrPath));
  } else {
    const k8sNamespace = annotations['backstage.io/kubernetes-namespace'];
    const pathMatch = catalogPath.match(
      /^catalog\/(?:resources\/)?([^/]+)\/([^/]+)\/catalog-info\.ya?ml$/i,
    );
    const ns = k8sNamespace || pathMatch?.[1];
    const shortName =
      pathMatch?.[2] || deriveShortName(entity.metadata.name, ns);

    if (ns && shortName) {
      const dbShort = shortName.replace(/^db-/, '');
      xrCandidates.push(
        `crossplane/resources/${ns}/storage-buckets/${shortName}/storage-bucket.yaml`,
        `crossplane/resources/${ns}/databases/${dbShort}/relational-database.yaml`,
        `crossplane/buckets/${ns}/${shortName}/storage-bucket.yaml`,
        `crossplane/resources/${ns}/${shortName}/storage-bucket.yaml`,
      );
    }
  }

  return {
    owner,
    repo,
    branch,
    repoSlug: `${owner}/${repo}`,
    repoUrl: `https://github.com/${owner}/${repo}`,
    catalogPath,
    xrCandidates: [...new Set(xrCandidates)],
  };
}

export function inferEnvironment(
  annotations: Record<string, string>,
  namespace?: string,
): string | undefined {
  const explicit = annotations['idp.rodevops.io/environment']?.trim().toLowerCase();
  if (explicit) {
    return explicit;
  }
  if (!namespace) {
    return undefined;
  }
  const ns = namespace.trim().toLowerCase();
  if (ns.endsWith('-prod') || ns === 'prod') return 'prod';
  if (ns.endsWith('-staging') || ns === 'staging') return 'staging';
  if (ns.endsWith('-dev') || ns === 'dev') return 'dev';
  return undefined;
}

export function toInfraResourceInfo(entity: Entity): InfraResourceInfo {
  const annotations = entity.metadata.annotations ?? {};
  const spec = (entity.spec ?? {}) as Record<string, unknown>;
  const tags = entity.metadata.tags ?? [];

  const relationConsumers = (entity.relations ?? [])
    .filter(r => r.type === RELATION_DEPENDENCY_OF)
    .map(r => r.targetRef);

  const specConsumers = Array.isArray(spec.dependencyOf)
    ? spec.dependencyOf.filter((v): v is string => typeof v === 'string')
    : [];

  const consumers = [...new Set([...relationConsumers, ...specConsumers])];
  const namespace = annotations['backstage.io/kubernetes-namespace'];
  const region =
    annotations['idp.rodevops.io/region'] ||
    tags.find(t => AWS_REGION_REGEX.test(t));

  return {
    entity,
    entityRef: stringifyEntityRef(entity),
    name: entity.metadata.name,
    title: entity.metadata.title || entity.metadata.name,
    description: entity.metadata.description || '',
    type: typeof spec.type === 'string' && spec.type ? spec.type : 'outros',
    owner: typeof spec.owner === 'string' ? spec.owner : '',
    system: typeof spec.system === 'string' ? spec.system : undefined,
    namespace,
    environment: inferEnvironment(annotations, namespace),
    kubernetesId: annotations['backstage.io/kubernetes-id'],
    region,
    team: annotations['idp.rodevops.io/team'],
    tags,
    consumers,
    gitSource: parseGitSource(entity),
  };
}

export function groupResourcesByType(
  resources: InfraResourceInfo[],
): InfraResourceGroup[] {
  const map = new Map<string, InfraResourceInfo[]>();
  for (const res of resources) {
    const key = res.type.toLowerCase();
    const list = map.get(key) ?? [];
    list.push(res);
    map.set(key, list);
  }

  return [...map.entries()]
    .map(([type, items]) => ({
      ...getTypeMeta(type),
      items: [...items].sort((a, b) => a.title.localeCompare(b.title)),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export const DEFAULT_ADMIN_GROUP_REFS = ['group:default/platform-admins'];

function normalizeEntityRef(rawRef: string, defaultKind: string): string {
  const trimmed = rawRef.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes(':')) {
    const [kind, rest] = trimmed.split(':', 2);
    return rest.includes('/') ? `${kind}:${rest}` : `${kind}:default/${rest}`;
  }
  return trimmed.includes('/')
    ? `${defaultKind}:${trimmed}`
    : `${defaultKind}:default/${trimmed}`;
}

export function canManageInfraResource(
  resource: Pick<InfraResourceInfo, 'owner'>,
  ownershipEntityRefs: readonly string[],
  adminRefs: readonly string[] = DEFAULT_ADMIN_GROUP_REFS,
): { allowed: boolean; reason?: string } {
  if (ownershipEntityRefs.length === 0) {
    return { allowed: true };
  }

  const normalizedClaims = new Set(
    ownershipEntityRefs
      .map(ref => normalizeEntityRef(ref, 'group'))
      .filter(Boolean),
  );

  for (const adminRef of adminRefs) {
    if (normalizedClaims.has(normalizeEntityRef(adminRef, 'group'))) {
      return { allowed: true };
    }
  }

  if (!resource.owner) {
    return {
      allowed: false,
      reason:
        'Recurso sem owner definido — apenas Platform Admins podem solicitar a exclusão.',
    };
  }

  const normalizedOwner = normalizeEntityRef(resource.owner, 'group');
  if (normalizedClaims.has(normalizedOwner)) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: `Restrito ao owner (${resource.owner}) ou a Platform Admins (RBAC por time).`,
  };
}
