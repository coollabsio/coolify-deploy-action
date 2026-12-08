/**
 * Splits a comma separated input into trimmed, non-empty values.
 * @param {string} value
 * @returns {string[]}
 */
export function splitList(value) {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

/**
 * Removes trailing slashes from a URL.
 * @param {string} url
 * @returns {string}
 */
export function trimTrailingSlashes(url) {
  return url.replace(/\/+$/, '');
}

function parseBoolean(name, value, fallback) {
  const normalized = (value ?? '').trim().toLowerCase();
  if (normalized === '') {
    return fallback;
  }
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }
  throw new Error(`Input "${name}" must be "true" or "false", got "${value}".`);
}

/**
 * Reads and validates the action inputs.
 * @param {(name: string) => string} getInput returns '' for an input that is not set
 * @returns {{url: string, uuids: string[], tags: string[], force: boolean, audience: string, wait: boolean, waitTimeoutSeconds: number, token: string}}
 */
export function parseInputs(getInput) {
  const rawUrl = getInput('url').trim();
  if (rawUrl === '') {
    throw new Error('Input "url" is required, for example https://coolify.example.com.');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Input "url" is not a valid URL: "${rawUrl}".`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Input "url" must start with https:// or http://, got "${rawUrl}".`);
  }
  const url = trimTrailingSlashes(rawUrl);

  const uuids = splitList(getInput('uuid'));
  const tags = splitList(getInput('tag'));
  if (uuids.length === 0 && tags.length === 0) {
    throw new Error('Set the "uuid" or the "tag" input. Both are empty.');
  }
  if (uuids.length > 0 && tags.length > 0) {
    throw new Error('Set the "uuid" or the "tag" input, not both. The Coolify API accepts only one of them.');
  }

  const rawTimeout = getInput('wait-timeout').trim();
  const waitTimeoutSeconds = rawTimeout === '' ? 600 : Number(rawTimeout);
  if (!Number.isInteger(waitTimeoutSeconds) || waitTimeoutSeconds <= 0) {
    throw new Error(`Input "wait-timeout" must be a positive number of seconds, got "${rawTimeout}".`);
  }

  const audience = trimTrailingSlashes(getInput('audience').trim()) || url;

  return {
    url,
    uuids,
    tags,
    force: parseBoolean('force', getInput('force'), false),
    audience,
    wait: parseBoolean('wait', getInput('wait'), false),
    waitTimeoutSeconds,
    token: getInput('token').trim(),
  };
}
