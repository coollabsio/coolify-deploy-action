import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/main.js';
import { createCore, createFetch } from './helpers.js';

const URL_BASE = 'https://coolify.example.com';
const EXCHANGE = `${URL_BASE}/api/v1/auth/oidc/token`;
const DEPLOY = `${URL_BASE}/api/v1/deploy`;
const ACCESS = 'short-lived-access-token';

const deployed = { deployments: [{ message: 'Application app1 deployment queued.', resource_uuid: 'app1', deployment_uuid: 'dep1' }] };

function clock() {
  let time = 0;
  return {
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
  };
}

test('OIDC exchange: the access token is masked, used for the deploy, and set as output', async () => {
  const core = createCore({ url: `${URL_BASE}/`, uuid: 'app1' });
  const { fetch, calls } = createFetch([
    ['POST', EXCHANGE, 200, { access_token: ACCESS, token_type: 'Bearer', expires_in: 900 }],
    ['POST', DEPLOY, 200, deployed],
  ]);

  await run({ core, fetch, ...clock() });

  assert.equal(core.failed, null);
  assert.deepEqual(core.audiences, [URL_BASE]);
  assert.deepEqual(JSON.parse(calls[0].body), { token: 'id-token-jwt' });
  assert.ok(core.secrets.includes(ACCESS), 'access token is masked');
  assert.ok(core.secrets.includes('id-token-jwt'), 'ID token is masked');
  assert.equal(calls[1].url, `${DEPLOY}?uuid=app1&force=false`);
  assert.equal(calls[1].headers.Authorization, `Bearer ${ACCESS}`);
  assert.ok(calls.every((call) => call.signal instanceof AbortSignal), 'every request has a timeout signal');
  assert.equal(core.outputs.token, ACCESS);
  assert.deepEqual(JSON.parse(core.outputs.deployments), deployed.deployments);
  assert.equal(core.summaryTables[0][1][1], 'dep1');
  assert.ok(!core.infos.concat(core.warnings).some((line) => line.includes(ACCESS)), 'no log line has the token');
});

test('a 401 from the exchange fails with the server message and the trusted publisher hint', async () => {
  const core = createCore({ url: URL_BASE, uuid: 'app1' });
  const { fetch, calls } = createFetch([['POST', EXCHANGE, 401, { message: 'No trusted publisher matches this token.' }]]);

  await run({ core, fetch, ...clock() });

  assert.match(core.failed, /No trusted publisher matches this token\./);
  assert.match(core.failed, /Check the subject, extra claims, and audience of the trusted publisher in Coolify → Security → API Tokens → Trusted publishers\./);
  assert.equal(calls.length, 1, 'no deploy after a failed exchange');
});

for (const [status, pattern] of [
  [403, /API is disabled in Coolify, or the IP address of the runner is not allowed/],
  [429, /rate limited/],
]) {
  test(`a ${status} from the exchange explains the cause`, async () => {
    const core = createCore({ url: URL_BASE, uuid: 'app1' });
    const { fetch } = createFetch([['POST', EXCHANGE, status, '']]);
    await run({ core, fetch, ...clock() });
    assert.match(core.failed, pattern);
  });
}

test('a getIDToken failure hints at the id-token permission and fork PRs', async () => {
  const core = createCore({ url: URL_BASE, uuid: 'app1' }, { idTokenError: 'Unable to get ACTIONS_ID_TOKEN_REQUEST_URL env variable' });
  const { fetch, calls } = createFetch([]);

  await run({ core, fetch, ...clock() });

  assert.match(core.failed, /ACTIONS_ID_TOKEN_REQUEST_URL/);
  assert.match(core.failed, /permissions: id-token: write/);
  assert.match(core.failed, /forks/);
  assert.equal(calls.length, 0);
});

test('the token input skips OIDC', async () => {
  const core = createCore({ url: URL_BASE, tag: 'prod', force: 'true', token: 'classic-token' });
  const { fetch, calls } = createFetch([
    ['POST', DEPLOY, 200, { message: ['Application app1 deployment queued.'], details: [{ resource_uuid: 'app1', deployment_uuid: 'dep1' }] }],
  ]);

  await run({ core, fetch, ...clock() });

  assert.equal(core.failed, null);
  assert.deepEqual(core.audiences, [], 'getIDToken is not called');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${DEPLOY}?tag=prod&force=true`);
  assert.equal(calls[0].headers.Authorization, 'Bearer classic-token');
  assert.ok(core.secrets.includes('classic-token'));
});

test('a deploy that starts nothing fails with the messages', async () => {
  const core = createCore({ url: URL_BASE, uuid: 'app1', token: 't' });
  const { fetch } = createFetch([['POST', DEPLOY, 200, { deployments: [{ message: 'Unauthorized to deploy this application.', resource_uuid: 'app1' }] }]]);
  await run({ core, fetch, ...clock() });
  assert.match(core.failed, /Coolify started no deployment\. Unauthorized to deploy this application\./);
});

test('a 404 from the deploy surfaces the server message', async () => {
  const core = createCore({ url: URL_BASE, uuid: 'nope', token: 't' });
  const { fetch } = createFetch([['POST', DEPLOY, 404, { message: 'No resources found.' }]]);
  await run({ core, fetch, ...clock() });
  assert.equal(core.failed, 'Deploy request failed with HTTP 404. No resources found.');
});

test('wait: polls every 5 s until the deployment finishes', async () => {
  const core = createCore({ url: URL_BASE, uuid: 'app1', token: 't', wait: 'true' });
  const statuses = ['queued', 'in_progress', 'finished'];
  const { fetch, calls } = createFetch([
    ['POST', DEPLOY, 200, deployed],
    ['GET', `${URL_BASE}/api/v1/deployments/dep1`, (n) => [200, { status: statuses[n], deployment_url: '/project/p/environment/e/application/app1/deployment/dep1' }]],
  ]);
  const time = clock();

  await run({ core, fetch, ...time });

  assert.equal(core.failed, null);
  assert.equal(calls.filter((c) => c.method === 'GET').length, 3);
  assert.equal(time.now(), 10_000);
  assert.ok(core.infos.includes(`app1: finished (${URL_BASE}/project/p/environment/e/application/app1/deployment/dep1)`));
  assert.equal(core.summaryTables[0][1][2], 'finished');
});

test('wait: a failed deployment fails the step', async () => {
  const core = createCore({ url: URL_BASE, uuid: 'app1,svc1', token: 't', wait: 'true' });
  const { fetch } = createFetch([
    ['POST', DEPLOY, 200, { deployments: [...deployed.deployments, { message: 'Service svc1 started.', resource_uuid: 'svc1', activity_id: 42 }] }],
    ['GET', `${URL_BASE}/api/v1/deployments/dep1`, (n) => [200, { status: n === 0 ? 'in_progress' : 'failed' }]],
    ['GET', `${URL_BASE}/api/v1/services/svc1/activities/42`, 200, { status: 'finished', exit_code: 0 }],
  ]);

  await run({ core, fetch, ...clock() });

  assert.equal(core.failed, '1 deployment(s) failed: app1 (failed).');
});

test('wait: a service activity with a non-zero exit code fails', async () => {
  const core = createCore({ url: URL_BASE, uuid: 'svc1', token: 't', wait: 'true' });
  const { fetch } = createFetch([
    ['POST', DEPLOY, 200, { deployments: [{ message: 'Service svc1 started.', resource_uuid: 'svc1', activity_id: 42 }] }],
    ['GET', `${URL_BASE}/api/v1/services/svc1/activities/42`, 200, { status: 'finished', exit_code: 1 }],
  ]);
  await run({ core, fetch, ...clock() });
  assert.equal(core.failed, '1 deployment(s) failed: svc1 (finished).');
});

test('wait: the step fails after wait-timeout', async () => {
  const core = createCore({ url: URL_BASE, uuid: 'app1', token: 't', wait: 'true', 'wait-timeout': '20' });
  const { fetch, calls } = createFetch([
    ['POST', DEPLOY, 200, deployed],
    ['GET', `${URL_BASE}/api/v1/deployments/dep1`, 200, { status: 'in_progress' }],
  ]);
  const time = clock();

  await run({ core, fetch, ...time });

  assert.equal(core.failed, 'Deployments did not finish within 20 s. They keep running in Coolify.');
  assert.ok(time.now() <= 20_000);
  assert.equal(calls.filter((c) => c.method === 'GET').length, 5);
});
