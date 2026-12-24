export type HealthSeverity = 'error' | 'warning' | 'healthy' | 'neutral';

export interface K8sMetadata {
  name: string;
  namespace?: string;
  uid?: string;
  creationTimestamp?: string;
  deletionTimestamp?: string;
  labels?: Record<string, string>;
}

export interface K8sContainerStateWaiting {
  reason?: string;
  message?: string;
}

export interface K8sContainerStateTerminated {
  reason?: string;
  message?: string;
  exitCode?: number;
  signal?: number;
  finishedAt?: string;
}

export interface K8sContainerState {
  running?: { startedAt?: string };
  waiting?: K8sContainerStateWaiting;
  terminated?: K8sContainerStateTerminated;
}

export interface K8sContainerStatus {
  name: string;
  image?: string;
  ready?: boolean;
  restartCount?: number;
  state?: K8sContainerState;
  lastState?: K8sContainerState;
}

export interface K8sCondition {
  type: string;
  status: string;
  reason?: string;
  message?: string;
  lastTransitionTime?: string;
}

export interface K8sPod {
  metadata: K8sMetadata;
  spec?: {
    nodeName?: string;
    containers?: { name: string; image?: string }[];
    initContainers?: { name: string; image?: string }[];
  };
  status?: {
    phase?: string;
    reason?: string;
    message?: string;
    podIP?: string;
    qosClass?: string;
    startTime?: string;
    conditions?: K8sCondition[];
    containerStatuses?: K8sContainerStatus[];
    initContainerStatuses?: K8sContainerStatus[];
  };
}

export interface K8sDeployment {
  metadata: K8sMetadata;
  spec?: {
    replicas?: number;
    selector?: { matchLabels?: Record<string, string> };
    template?: {
      spec?: {
        containers?: { name: string; image?: string }[];
      };
    };
  };
  status?: {
    replicas?: number;
    readyReplicas?: number;
    availableReplicas?: number;
    updatedReplicas?: number;
    unavailableReplicas?: number;
    conditions?: K8sCondition[];
  };
}

export interface K8sEvent {
  metadata: K8sMetadata;
  type?: string;
  reason?: string;
  message?: string;
  count?: number;
  lastTimestamp?: string;
  firstTimestamp?: string;
  eventTime?: string;
  involvedObject?: {
    kind?: string;
    name?: string;
    namespace?: string;
    uid?: string;
  };
}

export interface K8sNode {
  metadata: K8sMetadata;
  status?: {
    conditions?: K8sCondition[];
    nodeInfo?: {
      kubeletVersion?: string;
      osImage?: string;
    };
  };
}

export interface K8sNamespace {
  metadata: K8sMetadata;
  status?: { phase?: string };
}

export interface ContainerDiagnostic {
  name: string;
  isInit: boolean;
  image: string;
  ready: boolean;
  restartCount: number;
  stateLabel: string;
  reason?: string;
  message?: string;
  lastTerminatedReason?: string;
  lastExitCode?: number;
  lastTerminatedMessage?: string;
  lastFinishedAt?: string;
}

export interface PodSummary {
  pod: K8sPod;
  name: string;
  namespace: string;
  nodeName: string;
  phase: string;
  displayStatus: string;
  severity: HealthSeverity;
  isProblematic: boolean;
  readyCount: number;
  totalCount: number;
  restarts: number;
  diagnosticReason?: string;
  diagnosticMessage?: string;
  failingContainer?: string;
  lastExitCode?: number;
  containers: ContainerDiagnostic[];
  createdAt?: string;
  warningEvents: K8sEvent[];
}

export interface DeploymentSummary {
  deployment: K8sDeployment;
  name: string;
  namespace: string;
  desired: number;
  ready: number;
  available: number;
  updated: number;
  unavailable: number;
  displayStatus: string;
  severity: HealthSeverity;
  isProblematic: boolean;
  images: string[];
  diagnosticMessage?: string;
  matchLabels: Record<string, string>;
  createdAt?: string;
}

const CRITICAL_WAITING_REASONS = new Set([
  'CrashLoopBackOff',
  'ImagePullBackOff',
  'ErrImagePull',
  'CreateContainerConfigError',
  'CreateContainerError',
  'InvalidImageName',
  'RunContainerError',
  'StartError',
]);

export function severityRank(s: HealthSeverity): number {
  switch (s) {
    case 'error':
      return 0;
    case 'warning':
      return 1;
    case 'healthy':
      return 2;
    default:
      return 3;
  }
}

export function formatAge(isoTimestamp?: string, nowMs = Date.now()): string {
  if (!isoTimestamp) return '—';
  const ts = Date.parse(isoTimestamp);
  if (Number.isNaN(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d`;
}

export function getEventTimestamp(ev: K8sEvent): string | undefined {
  return (
    ev.lastTimestamp ||
    ev.eventTime ||
    ev.firstTimestamp ||
    ev.metadata.creationTimestamp
  );
}

function buildContainerDiagnostics(pod: K8sPod): ContainerDiagnostic[] {
  const initSpecs = new Map(
    (pod.spec?.initContainers ?? []).map(c => [c.name, c.image ?? '']),
  );
  const appSpecs = new Map(
    (pod.spec?.containers ?? []).map(c => [c.name, c.image ?? '']),
  );

  const mapStatus = (
    st: K8sContainerStatus,
    isInit: boolean,
  ): ContainerDiagnostic => {
    const fallbackImage = isInit
      ? initSpecs.get(st.name) ?? ''
      : appSpecs.get(st.name) ?? '';

    let stateLabel = 'Unknown';
    let reason: string | undefined;
    let message: string | undefined;

    if (st.state?.running) {
      stateLabel = 'Running';
    } else if (st.state?.waiting) {
      stateLabel = st.state.waiting.reason || 'Waiting';
      reason = st.state.waiting.reason;
      message = st.state.waiting.message;
    } else if (st.state?.terminated) {
      stateLabel = st.state.terminated.reason || 'Terminated';
      reason = st.state.terminated.reason;
      message = st.state.terminated.message;
    }

    const lastTerm = st.lastState?.terminated;
    return {
      name: st.name,
      isInit,
      image: st.image || fallbackImage,
      ready: Boolean(st.ready),
      restartCount: st.restartCount ?? 0,
      stateLabel,
      reason,
      message,
      lastTerminatedReason: lastTerm?.reason,
      lastExitCode: st.state?.terminated?.exitCode ?? lastTerm?.exitCode,
      lastTerminatedMessage: lastTerm?.message,
      lastFinishedAt: lastTerm?.finishedAt,
    };
  };

  const initStatuses = (pod.status?.initContainerStatuses ?? []).map(st =>
    mapStatus(st, true),
  );
  const appStatuses = (pod.status?.containerStatuses ?? []).map(st =>
    mapStatus(st, false),
  );

  // Caso o pod ainda esteja Pending sem containerStatuses preenchidos
  if (appStatuses.length === 0 && (pod.spec?.containers?.length ?? 0) > 0) {
    for (const spec of pod.spec?.containers ?? []) {
      appStatuses.push({
        name: spec.name,
        isInit: false,
        image: spec.image ?? '',
        ready: false,
        restartCount: 0,
        stateLabel: 'Pending',
      });
    }
  }

  return [...initStatuses, ...appStatuses];
}

export function analyzePod(
  pod: K8sPod,
  warningEvents: K8sEvent[] = [],
): PodSummary {
  const name = pod.metadata.name;
  const namespace = pod.metadata.namespace || 'default';
  const nodeName = pod.spec?.nodeName || '—';
  const phase = pod.status?.phase || 'Unknown';
  const conditions = pod.status?.conditions ?? [];
  const containers = buildContainerDiagnostics(pod);

  const appContainers = containers.filter(c => !c.isInit);
  const initContainers = containers.filter(c => c.isInit);
  const totalCount =
    pod.spec?.containers?.length ?? Math.max(appContainers.length, 0);
  const readyCount = appContainers.filter(c => c.ready).length;
  const restarts = containers.reduce((sum, c) => sum + c.restartCount, 0);

  let displayStatus = phase;
  let severity: HealthSeverity = 'healthy';
  let diagnosticReason: string | undefined;
  let diagnosticMessage: string | undefined;
  let failingContainer: string | undefined;
  let lastExitCode: number | undefined;

  if (pod.metadata.deletionTimestamp) {
    displayStatus = 'Terminating';
    severity = 'warning';
    diagnosticReason = 'Terminating';
    diagnosticMessage = 'Pod em processo de encerramento.';
  } else {
    // 1. Verifica initContainers com falha ou aguardando
    const failingInit = initContainers.find(
      c =>
        !c.ready &&
        c.stateLabel !== 'Completed' &&
        (c.reason || c.stateLabel !== 'Running'),
    );
    if (failingInit) {
      const initReason = failingInit.reason || failingInit.stateLabel;
      displayStatus = `Init:${initReason}`;
      severity = CRITICAL_WAITING_REASONS.has(initReason) ? 'error' : 'warning';
      failingContainer = failingInit.name;
      diagnosticReason = initReason;
      diagnosticMessage =
        failingInit.message ||
        failingInit.lastTerminatedMessage ||
        `Init container '${failingInit.name}' não concluiu (${initReason}).`;
      lastExitCode = failingInit.lastExitCode;
    } else {
      // 2. Verifica containers principais com waiting crítico (CrashLoopBackOff, ImagePullBackOff...)
      const criticalWaiting = appContainers.find(
        c => c.reason && CRITICAL_WAITING_REASONS.has(c.reason),
      );
      const otherWaiting = appContainers.find(
        c => c.reason && c.stateLabel !== 'Running',
      );
      const errorTerminated = appContainers.find(
        c =>
          c.stateLabel !== 'Running' &&
          c.stateLabel !== 'Completed' &&
          c.lastExitCode !== undefined &&
          c.lastExitCode !== 0,
      );

      if (criticalWaiting) {
        displayStatus = criticalWaiting.reason || 'Error';
        severity = 'error';
        failingContainer = criticalWaiting.name;
        diagnosticReason =
          criticalWaiting.lastTerminatedReason || criticalWaiting.reason;
        diagnosticMessage =
          criticalWaiting.message ||
          criticalWaiting.lastTerminatedMessage ||
          `Container '${criticalWaiting.name}' em ${displayStatus}.`;
        lastExitCode = criticalWaiting.lastExitCode;
      } else if (errorTerminated) {
        displayStatus = errorTerminated.reason || 'Error';
        severity = 'error';
        failingContainer = errorTerminated.name;
        diagnosticReason = errorTerminated.reason || 'Terminated';
        diagnosticMessage =
          errorTerminated.message ||
          `Container '${errorTerminated.name}' terminou com exit code ${errorTerminated.lastExitCode}.`;
        lastExitCode = errorTerminated.lastExitCode;
      } else if (phase === 'Failed') {
        displayStatus = pod.status?.reason || 'Failed';
        severity = 'error';
        diagnosticReason = pod.status?.reason || 'Failed';
        diagnosticMessage =
          pod.status?.message || 'Pod falhou durante a execução.';
      } else if (otherWaiting) {
        displayStatus = otherWaiting.reason || 'Waiting';
        severity = 'warning';
        failingContainer = otherWaiting.name;
        diagnosticReason = otherWaiting.reason;
        diagnosticMessage =
          otherWaiting.message ||
          `Container '${otherWaiting.name}' aguardando (${displayStatus}).`;
      } else if (phase === 'Pending') {
        displayStatus = 'Pending';
        severity = 'warning';
        const unsched = conditions.find(
          c => c.type === 'PodScheduled' && c.status === 'False',
        );
        diagnosticReason = unsched?.reason || 'Pending';
        diagnosticMessage =
          unsched?.message || 'Aguardando agendamento ou criação de container.';
      } else if (phase === 'Succeeded') {
        displayStatus = 'Completed';
        severity = 'neutral';
      } else if (phase === 'Running' && readyCount < totalCount) {
        displayStatus = 'NotReady';
        severity = 'warning';
        const notReadyCond = conditions.find(
          c =>
            (c.type === 'Ready' || c.type === 'ContainersReady') &&
            c.status === 'False',
        );
        const unreadyContainer = appContainers.find(c => !c.ready);
        failingContainer = unreadyContainer?.name;
        diagnosticReason = notReadyCond?.reason || 'ContainersNotReady';
        diagnosticMessage =
          notReadyCond?.message ||
          `Apenas ${readyCount}/${totalCount} container(s) prontos (readinessProbe pendente ou falhando).`;
        lastExitCode = unreadyContainer?.lastExitCode;
      } else if (phase === 'Running') {
        displayStatus = 'Running';
        severity = 'healthy';
        const restartedContainer = appContainers.find(
          c => c.restartCount > 0 && c.lastTerminatedReason,
        );
        if (restartedContainer) {
          diagnosticReason = restartedContainer.lastTerminatedReason;
          lastExitCode = restartedContainer.lastExitCode;
        }
      } else {
        displayStatus = phase;
        severity = 'warning';
      }
    }
  }

  // Fallback de diagnóstico usando o Warning Event mais recente se ainda não houver mensagem
  if (!diagnosticMessage && warningEvents.length > 0 && severity !== 'healthy') {
    const latest = warningEvents[0];
    diagnosticReason = diagnosticReason || latest.reason;
    diagnosticMessage = latest.message;
  }

  const isProblematic = severity === 'error' || severity === 'warning';

  return {
    pod,
    name,
    namespace,
    nodeName,
    phase,
    displayStatus,
    severity,
    isProblematic,
    readyCount,
    totalCount,
    restarts,
    diagnosticReason,
    diagnosticMessage,
    failingContainer,
    lastExitCode,
    containers,
    createdAt: pod.metadata.creationTimestamp || pod.status?.startTime,
    warningEvents,
  };
}

export function analyzeDeployment(
  deployment: K8sDeployment,
): DeploymentSummary {
  const name = deployment.metadata.name;
  const namespace = deployment.metadata.namespace || 'default';
  const desired = deployment.spec?.replicas ?? 1;
  const ready = deployment.status?.readyReplicas ?? 0;
  const available = deployment.status?.availableReplicas ?? 0;
  const updated = deployment.status?.updatedReplicas ?? 0;
  const unavailable = deployment.status?.unavailableReplicas ?? 0;
  const conditions = deployment.status?.conditions ?? [];
  const images = (deployment.spec?.template?.spec?.containers ?? [])
    .map(c => c.image)
    .filter((img): img is string => Boolean(img));

  const replicaFailure = conditions.find(
    c => c.type === 'ReplicaFailure' && c.status === 'True',
  );
  const availCond = conditions.find(c => c.type === 'Available');
  const progCond = conditions.find(c => c.type === 'Progressing');

  let displayStatus = 'Disponível';
  let severity: HealthSeverity = 'healthy';
  let diagnosticMessage: string | undefined;

  if (desired === 0) {
    displayStatus = 'Escala 0';
    severity = 'neutral';
  } else if (replicaFailure) {
    displayStatus = 'Falha de Réplica';
    severity = 'error';
    diagnosticMessage = replicaFailure.message || replicaFailure.reason;
  } else if (progCond?.status === 'False') {
    displayStatus = 'Degradado';
    severity = 'error';
    diagnosticMessage = progCond.message || progCond.reason;
  } else if (available < desired || ready < desired || unavailable > 0) {
    const isDegraded = availCond?.status === 'False';
    displayStatus = isDegraded ? 'Degradado' : 'Atualizando';
    severity = isDegraded ? 'error' : 'warning';
    diagnosticMessage =
      availCond?.message ||
      progCond?.message ||
      `${ready}/${desired} réplicas prontas (${unavailable} indisponíveis).`;
  }

  return {
    deployment,
    name,
    namespace,
    desired,
    ready,
    available,
    updated,
    unavailable,
    displayStatus,
    severity,
    isProblematic: severity === 'error' || severity === 'warning',
    images,
    diagnosticMessage,
    matchLabels: deployment.spec?.selector?.matchLabels ?? {},
    createdAt: deployment.metadata.creationTimestamp,
  };
}

export function isNodeReady(node: K8sNode): boolean {
  return (node.status?.conditions ?? []).some(
    c => c.type === 'Ready' && c.status === 'True',
  );
}
