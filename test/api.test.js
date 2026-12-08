import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDeployUrl, normalizeDeployResponse } from '../src/api.js';

test('the deploy url joins uuids with commas and sets force', () => {
  assert.equal(
    buildDeployUrl('https://c.example.com', { uuids: ['a', 'b'], tags: [], force: true }),
    'https://c.example.com/api/v1/deploy?uuid=a%2Cb&force=true',
  );
});

test('the deploy url for tags sets force=false', () => {
  assert.equal(
    buildDeployUrl('https://c.example.com/sub', { uuids: [], tags: ['prod', 'web'], force: false }),
    'https://c.example.com/sub/api/v1/deploy?tag=prod%2Cweb&force=false',
  );
});

test('a deploy by tag response is normalized to the deployments list', () => {
  const body = {
    message: ['Application a deployment queued.', 'No resources found for tag x.'],
    details: [{ resource_uuid: 'a', deployment_uuid: 'd1' }],
  };
  assert.deepEqual(normalizeDeployResponse(body), {
    deployments: [{ resource_uuid: 'a', deployment_uuid: 'd1' }],
    messages: ['Application a deployment queued.', 'No resources found for tag x.'],
  });
});
