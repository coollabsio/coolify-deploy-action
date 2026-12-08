import { setTimeout as delay } from 'node:timers/promises';
import { parseInputs } from './inputs.js';
import { deploy, exchangeIdToken, getDeploymentStatus } from './api.js';
import { deploymentId, waitForDeployments } from './wait.js';

export const ID_TOKEN_HINT =
  'Add "permissions: id-token: write" to the workflow or job. Pull requests from forks get no ID token, so they cannot deploy.';

/**
 * Runs the action. All side effects come in through the arguments, so tests can replace them.
 * @param {object} deps
 * @param {typeof import('@actions/core')} deps.core
 * @param {typeof fetch} [deps.fetch]
 * @param {(ms: number) => Promise<void>} [deps.sleep]
 * @param {() => number} [deps.now]
 */
export async function run({ core, fetch: fetchImpl = globalThis.fetch, sleep = (ms) => delay(ms), now = Date.now }) {
  try {
    const inputs = parseInputs((name) => core.getInput(name));
    let token = inputs.token;

    if (token === '') {
      let idToken;
      try {
        idToken = await core.getIDToken(inputs.audience);
      } catch (error) {
        throw new Error(`Could not get a GitHub OIDC ID token: ${error?.message ?? error}. ${ID_TOKEN_HINT}`);
      }
      core.setSecret(idToken);
      const exchanged = await exchangeIdToken({ baseUrl: inputs.url, idToken, fetch: fetchImpl });
      token = exchanged.accessToken;
      core.setSecret(token);
      core.info(`Exchanged the GitHub OIDC token for a Coolify API token${exchanged.expiresIn ? ` (valid for ${exchanged.expiresIn} s)` : ''}.`);
    } else {
      core.setSecret(token);
      core.info('Using the API token from the "token" input; skipping OIDC.');
    }
    core.setOutput('token', token);

    const { deployments, messages } = await deploy({
      baseUrl: inputs.url,
      token,
      uuids: inputs.uuids,
      tags: inputs.tags,
      force: inputs.force,
      fetch: fetchImpl,
    });
    for (const message of messages) {
      core.info(message);
    }
    core.setOutput('deployments', JSON.stringify(deployments));

    const started = deployments.filter((d) => d.deployment_uuid || d.activity_id);
    for (const d of deployments) {
      const line = `${d.resource_uuid ?? '?'}: ${d.message ?? 'started'}${d.deployment_uuid ? ` (deployment ${d.deployment_uuid})` : ''}`;
      if (d.deployment_uuid || d.activity_id) {
        core.info(line);
      } else {
        core.warning(line);
      }
    }
    if (started.length === 0) {
      throw new Error(`Coolify started no deployment. ${[...messages, ...deployments.map((d) => d.message).filter(Boolean)].join(' ')}`.trim());
    }

    let waitResult = null;
    if (inputs.wait) {
      core.info(`Waiting up to ${inputs.waitTimeoutSeconds} s for ${started.length} deployment(s).`);
      waitResult = await waitForDeployments({
        deployments: started,
        fetchStatus: (deployment) => getDeploymentStatus({ baseUrl: inputs.url, token, deployment, fetch: fetchImpl }),
        sleep,
        now,
        timeoutMs: inputs.waitTimeoutSeconds * 1000,
        log: (line) => core.info(line),
      });
    }

    await writeSummary(core, deployments, waitResult);

    if (waitResult) {
      const failed = started.filter((d) => waitResult.results.get(deploymentId(d)).outcome === 'failure');
      if (failed.length > 0) {
        core.setFailed(`${failed.length} deployment(s) failed: ${failed.map((d) => `${d.resource_uuid} (${waitResult.results.get(deploymentId(d)).status})`).join(', ')}.`);
        return;
      }
      if (waitResult.timedOut) {
        core.setFailed(`Deployments did not finish within ${inputs.waitTimeoutSeconds} s. They keep running in Coolify.`);
        return;
      }
      core.info('All deployments finished.');
    }
  } catch (error) {
    core.setFailed(error?.message ?? String(error));
  }
}

async function writeSummary(core, deployments, waitResult) {
  try {
    const rows = deployments.map((d) => {
      const result = waitResult?.results.get(deploymentId(d));
      return [
        d.resource_uuid ?? '',
        d.deployment_uuid ?? (d.activity_id ? `activity ${d.activity_id}` : ''),
        result ? result.status : d.deployment_uuid || d.activity_id ? 'queued' : 'not started',
        d.message ?? '',
      ];
    });
    await core.summary
      .addHeading('Coolify deployments', 3)
      .addTable([
        [
          { data: 'Resource', header: true },
          { data: 'Deployment', header: true },
          { data: 'Status', header: true },
          { data: 'Message', header: true },
        ],
        ...rows,
      ])
      .write();
  } catch (error) {
    core.warning(`Could not write the job summary: ${error?.message ?? error}`);
  }
}
