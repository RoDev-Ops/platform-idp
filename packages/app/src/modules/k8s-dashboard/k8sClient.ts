import { DiscoveryApi, FetchApi } from '@backstage/core-plugin-api';
import {
  K8sDeployment,
  K8sEvent,
  K8sNamespace,
  K8sNode,
  K8sPod,
  getEventTimestamp,
} from './k8sHealth';

export interface ClusterInfo {
  name: string;
  title?: string;
  authProvider?: string;
}

export interface ClusterSnapshot {
  pods: K8sPod[];
  deployments: K8sDeployment[];
  namespaces: K8sNamespace[];
  nodes: K8sNode[];
  events: K8sEvent[];
  eventsWarning?: string;
}

interface K8sListResponse<T> {
  items?: T[];
}

const CLUSTER_HEADER = 'Backstage-Kubernetes-Cluster';

async function k8sProxyGet<T>(
  fetchApi: FetchApi,
  k8sBaseUrl: string,
  clusterName: string,
  apiPath: string,
): Promise<T> {
  const res = await fetchApi.fetch(`${k8sBaseUrl}/proxy${apiPath}`, {
    headers: {
      [CLUSTER_HEADER]: clusterName,
    },
  });

  if (!res.ok) {
    let detail = '';
    try {
      const body = (await res.json()) as {
        message?: string;
        error?: { message?: string };
      };
      detail = body?.message || body?.error?.message || '';
    } catch {
      // ignore non-JSON body
    }
    throw new Error(
      `Falha ao consultar ${apiPath} no cluster '${clusterName}' (HTTP ${res.status})${
        detail ? `: ${detail}` : ''
      }`,
    );
  }

  return (await res.json()) as T;
}

export async function listKubernetesClusters(
  discoveryApi: DiscoveryApi,
  fetchApi: FetchApi,
): Promise<ClusterInfo[]> {
  const k8sBaseUrl = await discoveryApi.getBaseUrl('kubernetes');
  const res = await fetchApi.fetch(`${k8sBaseUrl}/clusters`);
  if (!res.ok) {
    throw new Error(
      `Não foi possível listar clusters Kubernetes no Backstage (HTTP ${res.status}). Verifique se K8S_URL e K8S_SA_TOKEN foram carregados.`,
    );
  }
  const data = (await res.json()) as { items?: ClusterInfo[] };
  return data.items ?? [];
}

export async function fetchClusterSnapshot(
  discoveryApi: DiscoveryApi,
  fetchApi: FetchApi,
  clusterName: string,
): Promise<ClusterSnapshot> {
  const k8sBaseUrl = await discoveryApi.getBaseUrl('kubernetes');

  const [podsRes, deploymentsRes, namespacesRes, nodesRes, eventsOutcome] =
    await Promise.all([
      k8sProxyGet<K8sListResponse<K8sPod>>(
        fetchApi,
        k8sBaseUrl,
        clusterName,
        '/api/v1/pods',
      ),
      k8sProxyGet<K8sListResponse<K8sDeployment>>(
        fetchApi,
        k8sBaseUrl,
        clusterName,
        '/apis/apps/v1/deployments',
      ),
      k8sProxyGet<K8sListResponse<K8sNamespace>>(
        fetchApi,
        k8sBaseUrl,
        clusterName,
        '/api/v1/namespaces',
      ).catch(() => ({ items: [] as K8sNamespace[] })),
      k8sProxyGet<K8sListResponse<K8sNode>>(
        fetchApi,
        k8sBaseUrl,
        clusterName,
        '/api/v1/nodes',
      ).catch(() => ({ items: [] as K8sNode[] })),
      k8sProxyGet<K8sListResponse<K8sEvent>>(
        fetchApi,
        k8sBaseUrl,
        clusterName,
        '/api/v1/events',
      )
        .then(data => ({ items: data.items ?? [], warning: undefined }))
        .catch((err: Error) => ({
          items: [] as K8sEvent[],
          warning: err.message,
        })),
    ]);

  const sortedEvents = [...eventsOutcome.items].sort((a, b) => {
    const ta = Date.parse(getEventTimestamp(a) ?? '') || 0;
    const tb = Date.parse(getEventTimestamp(b) ?? '') || 0;
    return tb - ta;
  });

  return {
    pods: podsRes.items ?? [],
    deployments: deploymentsRes.items ?? [],
    namespaces: namespacesRes.items ?? [],
    nodes: nodesRes.items ?? [],
    events: sortedEvents,
    eventsWarning: eventsOutcome.warning,
  };
}

export async function fetchPodLogs(params: {
  discoveryApi: DiscoveryApi;
  fetchApi: FetchApi;
  clusterName: string;
  namespace: string;
  podName: string;
  container: string;
  previous?: boolean;
  tailLines?: number;
}): Promise<string> {
  const {
    discoveryApi,
    fetchApi,
    clusterName,
    namespace,
    podName,
    container,
    previous = false,
    tailLines = 200,
  } = params;
  const k8sBaseUrl = await discoveryApi.getBaseUrl('kubernetes');
  const query = new URLSearchParams({
    container,
    tailLines: String(tailLines),
  });
  if (previous) {
    query.set('previous', 'true');
  }

  const url = `${k8sBaseUrl}/proxy/api/v1/namespaces/${encodeURIComponent(
    namespace,
  )}/pods/${encodeURIComponent(podName)}/log?${query.toString()}`;

  const res = await fetchApi.fetch(url, {
    headers: { [CLUSTER_HEADER]: clusterName },
  });

  if (!res.ok) {
    let detail = '';
    try {
      const body = (await res.json()) as { message?: string };
      detail = body?.message ?? '';
    } catch {
      detail = await res.text().catch(() => '');
    }
    throw new Error(
      detail ||
        `Não foi possível carregar logs do container '${container}' (HTTP ${res.status}).`,
    );
  }

  return await res.text();
}
