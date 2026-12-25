import {
  ANNOTATION_LOCATION,
  ANNOTATION_SOURCE_LOCATION,
  Entity,
  RELATION_DEPENDS_ON,
} from '@backstage/catalog-model';

export type ComponentDeleteMode =
  | 'catalog-only'
  | 'remove-catalog-file'
  | 'delete-repo';

export interface ComponentDeleteContext {
  uid: string;
  name: string;
  namespace: string;
  title: string;
  repoSlug: string | null;
  catalogPath: string;
  linkedResources: string[];
  isProtected: boolean;
}

const PROTECTED_NAMES = new Set([
  'platform-idp',
  'idp-templates',
  'validator-bot',
  'validation-bot',
]);

const GITHUB_URL_REGEX =
  /^url:https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|tree)\/[^/]+\/(.+?)\/?$/i;

export function extractComponentDeleteContext(
  entity: Entity,
): ComponentDeleteContext {
  const annotations = entity.metadata.annotations ?? {};
  const name = entity.metadata.name;
  const namespace = entity.metadata.namespace || 'default';
  const uid = entity.metadata.uid || '';

  let repoSlug: string | null =
    annotations['github.com/project-slug']?.trim() || null;
  let catalogPath = 'catalog-info.yaml';

  const locations = [
    annotations[ANNOTATION_LOCATION],
    annotations[ANNOTATION_SOURCE_LOCATION],
  ].filter((v): v is string => Boolean(v));

  for (const loc of locations) {
    const m = loc.match(GITHUB_URL_REGEX);
    if (m) {
      if (!repoSlug) {
        repoSlug = `${m[1]}/${m[2]}`;
      }
      const rawPath = m[3].replace(/^\/+/, '');
      if (/\.ya?ml$/i.test(rawPath)) {
        catalogPath = rawPath;
      }
      break;
    }
  }

  const linkedResources = [
    ...new Set(
      (entity.relations ?? [])
        .filter(
          r =>
            r.type === RELATION_DEPENDS_ON &&
            r.targetRef.toLowerCase().startsWith('resource:'),
        )
        .map(r => r.targetRef),
    ),
  ];

  const repoName = repoSlug?.split('/').pop()?.toLowerCase() ?? '';
  const isProtected =
    PROTECTED_NAMES.has(name.toLowerCase()) || PROTECTED_NAMES.has(repoName);

  return {
    uid,
    name,
    namespace,
    title: entity.metadata.title || name,
    repoSlug,
    catalogPath,
    linkedResources,
    isProtected,
  };
}
