const APPLICATION_SUCCESS = new Set(['finished', 'skipped']);
const APPLICATION_FAILURE = new Set(['failed', 'cancelled-by-user']);
const SERVICE_FAILURE = new Set(['error', 'killed', 'cancelled']);
const SERVICE_DONE = new Set(['finished', 'closed']);

/**
 * Classifies a status of an application deployment or a service activity.
 * @returns {'running'|'success'|'failure'}
 */
export function classifyStatus(deployment, { status, exitCode }) {
  if (deployment.deployment_uuid) {
    if (APPLICATION_SUCCESS.has(status)) {
      return 'success';
    }
    return APPLICATION_FAILURE.has(status) ? 'failure' : 'running';
  }
  if (SERVICE_FAILURE.has(status)) {
    return 'failure';
  }
  if (SERVICE_DONE.has(status)) {
    return exitCode === null || exitCode === 0 ? 'success' : 'failure';
  }
  return 'running';
}

export const deploymentId = (deployment) => deployment.deployment_uuid ?? `${deployment.resource_uuid}/activity/${deployment.activity_id}`;

/**
 * Polls every deployment until each one ends or the timeout passes.
 * @param {object} options
 * @param {Array<object>} options.deployments started deployments that have a deployment_uuid or an activity_id
 * @param {(deployment: object) => Promise<{status: string, exitCode?: number|null, url: string|null}>} options.fetchStatus
 * @param {(ms: number) => Promise<void>} options.sleep
 * @param {() => number} options.now milliseconds
 * @param {number} options.timeoutMs
 * @param {number} [options.intervalMs]
 * @param {(line: string) => void} [options.log]
 * @returns {Promise<{timedOut: boolean, results: Map<string, {status: string, outcome: string, url: string|null}>}>}
 */
export async function waitForDeployments({ deployments, fetchStatus, sleep, now, timeoutMs, intervalMs = 5000, log = () => {} }) {
  const results = new Map(deployments.map((d) => [deploymentId(d), { status: 'queued', outcome: 'running', url: null }]));
  const deadline = now() + timeoutMs;

  while (true) {
    for (const deployment of deployments) {
      const id = deploymentId(deployment);
      const previous = results.get(id);
      if (previous.outcome !== 'running') {
        continue;
      }
      const current = await fetchStatus(deployment);
      const outcome = classifyStatus(deployment, { status: current.status, exitCode: current.exitCode ?? null });
      const next = { status: current.status, outcome, url: current.url ?? previous.url };
      results.set(id, next);
      if (next.status !== previous.status) {
        log(`${deployment.resource_uuid ?? id}: ${next.status}${next.url ? ` (${next.url})` : ''}`);
      }
    }

    const running = [...results.values()].some((r) => r.outcome === 'running');
    if (!running) {
      return { timedOut: false, results };
    }
    if (now() + intervalMs > deadline) {
      return { timedOut: true, results };
    }
    await sleep(intervalMs);
  }
}
