import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInputs } from '../src/inputs.js';

const read = (inputs) => (name) => inputs[name] ?? '';

test('a missing url is rejected', () => {
  assert.throws(() => parseInputs(read({ uuid: 'abc' })), /Input "url" is required/);
});

test('an invalid url is rejected', () => {
  assert.throws(() => parseInputs(read({ url: 'coolify.example.com', uuid: 'abc' })), /not a valid URL/);
});

test('neither uuid nor tag is rejected', () => {
  assert.throws(() => parseInputs(read({ url: 'https://c.example.com', uuid: ' , ' })), /Set the "uuid" or the "tag" input/);
});

test('uuid and tag together are rejected', () => {
  assert.throws(() => parseInputs(read({ url: 'https://c.example.com', uuid: 'a', tag: 'b' })), /not both/);
});

test('the audience defaults to the url without trailing slashes', () => {
  const inputs = parseInputs(read({ url: 'https://coolify.example.com//', uuid: 'abc' }));
  assert.equal(inputs.url, 'https://coolify.example.com');
  assert.equal(inputs.audience, 'https://coolify.example.com');
});

test('an explicit audience is kept', () => {
  const inputs = parseInputs(read({ url: 'https://c.example.com', uuid: 'abc', audience: 'coolify-prod/' }));
  assert.equal(inputs.audience, 'coolify-prod');
});

test('defaults and comma lists', () => {
  const inputs = parseInputs(read({ url: 'https://c.example.com', uuid: ' a, b ,,c ' }));
  assert.deepEqual(inputs, {
    url: 'https://c.example.com',
    uuids: ['a', 'b', 'c'],
    tags: [],
    force: false,
    audience: 'https://c.example.com',
    wait: false,
    waitTimeoutSeconds: 600,
    token: '',
  });
});

for (const [name, value, error] of [
  ['force', 'yes', /"force" must be "true" or "false"/],
  ['wait', '1', /"wait" must be "true" or "false"/],
  ['wait-timeout', '-5', /"wait-timeout" must be a positive number/],
  ['wait-timeout', 'ten', /"wait-timeout" must be a positive number/],
]) {
  test(`invalid ${name}=${value} is rejected`, () => {
    assert.throws(() => parseInputs(read({ url: 'https://c.example.com', tag: 'x', [name]: value })), error);
  });
}
