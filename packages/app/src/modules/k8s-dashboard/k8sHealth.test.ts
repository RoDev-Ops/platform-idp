import {
  K8sDeployment,
  K8sPod,
  analyzeDeployment,
  analyzePod,
  formatAge,
} from './k8sHealth';

describe('k8sHealth', () => {
  it('detects CrashLoopBackOff with lastState OOMKilled exit code', () => {
    const pod: K8sPod = {
      metadata: { name: 'api-crash', namespace: 'pagamentos' },
      spec: {
        nodeName: 'platform-control-plane',
        containers: [{ name: 'api', image: 'acme/api:1.0' }],
      },
      status: {
        phase: 'Running',
        containerStatuses: [
          {
            name: 'api',
            ready: false,
            restartCount: 5,
            state: {
              waiting: {
                reason: 'CrashLoopBackOff',
                message: 'back-off 40s restarting failed container',
              },
            },
            lastState: {
              terminated: {
                reason: 'OOMKilled',
                exitCode: 137,
              },
            },
          },
        ],
      },
    };

    const summary = analyzePod(pod);
    expect(summary.displayStatus).toBe('CrashLoopBackOff');
    expect(summary.severity).toBe('error');
    expect(summary.isProblematic).toBe(true);
    expect(summary.failingContainer).toBe('api');
    expect(summary.diagnosticReason).toBe('OOMKilled');
    expect(summary.lastExitCode).toBe(137);
    expect(summary.restarts).toBe(5);
  });

  it('detects Running but NotReady pod with readiness condition message', () => {
    const pod: K8sPod = {
      metadata: { name: 'web-notready', namespace: 'pagamentos' },
      spec: { containers: [{ name: 'web', image: 'nginx:latest' }] },
      status: {
        phase: 'Running',
        conditions: [
          {
            type: 'Ready',
            status: 'False',
            reason: 'ContainersNotReady',
            message: 'containers with unready status: [web]',
          },
        ],
        containerStatuses: [
          {
            name: 'web',
            ready: false,
            restartCount: 0,
            state: { running: { startedAt: '2026-12-24T19:00:00Z' } },
          },
        ],
      },
    };

    const summary = analyzePod(pod);
    expect(summary.displayStatus).toBe('NotReady');
    expect(summary.severity).toBe('warning');
    expect(summary.isProblematic).toBe(true);
    expect(summary.readyCount).toBe(0);
    expect(summary.totalCount).toBe(1);
    expect(summary.diagnosticMessage).toContain('unready status');
  });

  it('detects Pending Unschedulable pod and Init container CrashLoopBackOff', () => {
    const pendingPod: K8sPod = {
      metadata: { name: 'stuck-pod', namespace: 'dev' },
      spec: { containers: [{ name: 'worker', image: 'worker:1' }] },
      status: {
        phase: 'Pending',
        conditions: [
          {
            type: 'PodScheduled',
            status: 'False',
            reason: 'Unschedulable',
            message: '0/1 nodes are available: Insufficient memory.',
          },
        ],
      },
    };
    const pending = analyzePod(pendingPod);
    expect(pending.displayStatus).toBe('Pending');
    expect(pending.severity).toBe('warning');
    expect(pending.diagnosticReason).toBe('Unschedulable');

    const initCrashPod: K8sPod = {
      metadata: { name: 'init-fail', namespace: 'dev' },
      spec: {
        initContainers: [{ name: 'migrate', image: 'migrate:1' }],
        containers: [{ name: 'app', image: 'app:1' }],
      },
      status: {
        phase: 'Pending',
        initContainerStatuses: [
          {
            name: 'migrate',
            ready: false,
            restartCount: 3,
            state: {
              waiting: {
                reason: 'CrashLoopBackOff',
                message: 'migration failed',
              },
            },
          },
        ],
      },
    };
    const initSummary = analyzePod(initCrashPod);
    expect(initSummary.displayStatus).toBe('Init:CrashLoopBackOff');
    expect(initSummary.severity).toBe('error');
    expect(initSummary.failingContainer).toBe('migrate');
  });

  it('identifies healthy Running pod', () => {
    const pod: K8sPod = {
      metadata: { name: 'floci-ok', namespace: 'floci' },
      spec: {
        nodeName: 'platform-control-plane',
        containers: [{ name: 'floci', image: 'floci/floci:latest' }],
      },
      status: {
        phase: 'Running',
        containerStatuses: [
          {
            name: 'floci',
            ready: true,
            restartCount: 0,
            state: { running: { startedAt: '2026-12-24T18:00:00Z' } },
          },
        ],
      },
    };

    const summary = analyzePod(pod);
    expect(summary.displayStatus).toBe('Running');
    expect(summary.severity).toBe('healthy');
    expect(summary.isProblematic).toBe(false);
    expect(summary.readyCount).toBe(1);
  });

  it('classifies healthy, degraded, and zero-scaled Deployments', () => {
    const healthyDep: K8sDeployment = {
      metadata: { name: 'floci', namespace: 'floci' },
      spec: {
        replicas: 1,
        template: { spec: { containers: [{ name: 'floci', image: 'floci/floci:latest' }] } },
      },
      status: {
        replicas: 1,
        readyReplicas: 1,
        availableReplicas: 1,
        updatedReplicas: 1,
        conditions: [{ type: 'Available', status: 'True' }],
      },
    };
    expect(analyzeDeployment(healthyDep).severity).toBe('healthy');

    const degradedDep: K8sDeployment = {
      metadata: { name: 'broken-api', namespace: 'dev' },
      spec: { replicas: 2 },
      status: {
        replicas: 2,
        readyReplicas: 0,
        availableReplicas: 0,
        updatedReplicas: 2,
        unavailableReplicas: 2,
        conditions: [
          {
            type: 'Available',
            status: 'False',
            message: 'Deployment does not have minimum availability.',
          },
        ],
      },
    };
    const degraded = analyzeDeployment(degradedDep);
    expect(degraded.displayStatus).toBe('Degradado');
    expect(degraded.severity).toBe('error');
    expect(degraded.isProblematic).toBe(true);

    const zeroDep: K8sDeployment = {
      metadata: { name: 'paused-job', namespace: 'dev' },
      spec: { replicas: 0 },
      status: {},
    };
    expect(analyzeDeployment(zeroDep).displayStatus).toBe('Escala 0');
  });

  it('formats ages cleanly', () => {
    const now = Date.parse('2026-12-24T20:00:00Z');
    expect(formatAge('2026-12-24T19:59:20Z', now)).toBe('40s');
    expect(formatAge('2026-12-24T19:45:00Z', now)).toBe('15m');
    expect(formatAge('2026-12-24T17:00:00Z', now)).toBe('3h');
    expect(formatAge('2026-12-22T20:00:00Z', now)).toBe('2d');
  });
});
