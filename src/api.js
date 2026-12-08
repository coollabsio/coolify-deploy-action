export const REQUEST_TIMEOUT_MS = 30_000;

export const TRUSTED_PUBLISHER_HINT =
  'Check the subject, extra claims, and audience of the trusted publisher in Coolify → Security → API Tokens → Trusted publishers.';

/**
 * An HTTP error of the Coolify API. The message never contains a token.
 */
export class CoolifyApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'CoolifyApiError';
    this.status = status;
  }
}

/**
 * Builds the URL of POST /api/v1/deploy.
 * @param {string} baseUrl without a trailing slash
 * @param {{uuids: string[], tags: string[], force: boolean}} target
 * @returns {string}
 */
export function buildDeployUrl(baseUrl, { uuids, tags, force }) {
  const url = new URL(`${baseUrl}/api/v1/deploy`);
  if (uuids.length > 0) {
    url.searchParams.set('uuid', uuids.join(','));
  }
  if (tags.length > 0) {
    url.searchParams.set('tag', tags.join(','));
  }
  url.searchParams.set('force', force ? 'true' : 'false');
  return url.toString();
}

async function readJson(response) {
  const text = await response.text();
  if (text === '') {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 500) };
  }
}

function serverMessage(body) {
  if (typeof body?.message === 'string' && body.message !== '') {
    return body.message;
  }
  if (Array.isArray(body?.message)) {
    return body.message.join(' ');
  }
  return null;
}

async function request(fetchImpl, url, init, timeoutMs) {
  try {
    return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error?.name === 'TimeoutError') {
      throw new CoolifyApiError(`Request to ${url} timed out after ${timeoutMs / 1000} s.`);
    }
    throw new CoolifyApiError(`Request to ${url} failed: ${error?.message ?? error}.`);
  }
}

function genericError(what, response, body) {
  const message = serverMessage(body);
  const statusHints = {
    401: 'The API token is invalid or expired.',
    403: 'The API is disabled, this IP address is not allowed, or the token lacks the needed permission.',
    429: 'Too many requests. Try again later.',
  };
  const parts = [`${what} failed with HTTP ${response.status}.`];
  if (message) {
    parts.push(message);
  }
  if (statusHints[response.status]) {
    parts.push(statusHints[response.status]);
  }
  return new CoolifyApiError(parts.join(' '), response.status);
}

/**
 * Exchanges a GitHub OIDC ID token for a short-lived Coolify API token.
 * @returns {Promise<{accessToken: string, expiresIn: number|null}>}
 */
export async function exchangeIdToken({ baseUrl, idToken, fetch: fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS }) {
  const url = `${baseUrl}/api/v1/auth/oidc/token`;
  const response = await request(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ token: idToken }),
    },
    timeoutMs,
  );
  const body = await readJson(response);

  if (response.status === 200) {
    if (typeof body.access_token !== 'string' || body.access_token === '') {
      throw new CoolifyApiError('The token exchange returned no access_token. Is the URL a Coolify instance with trusted publishing?', 200);
    }
    return { accessToken: body.access_token, expiresIn: typeof body.expires_in === 'number' ? body.expires_in : null };
  }
  if (response.status === 401) {
    const message = serverMessage(body) ?? 'Coolify rejected the ID token.';
    throw new CoolifyApiError(`Token exchange failed: ${message} ${TRUSTED_PUBLISHER_HINT}`, 401);
  }
  if (response.status === 403) {
    throw new CoolifyApiError('Token exchange failed with HTTP 403: the API is disabled in Coolify, or the IP address of the runner is not allowed.', 403);
  }
  if (response.status === 429) {
    throw new CoolifyApiError('Token exchange failed with HTTP 429: rate limited by Coolify. Try again later.', 429);
  }
  if (response.status === 404) {
    throw new CoolifyApiError(`Token exchange failed with HTTP 404: ${url} does not exist. This Coolify version may not support trusted publishing; use the "token" input instead.`, 404);
  }
  throw genericError('Token exchange', response, body);
}

/**
 * Normalizes the response of POST /api/v1/deploy into one list.
 * A deploy by uuid returns {deployments: [...]}; a deploy by tag returns {message: [...], details: [...]}.
 * @returns {{deployments: Array<{resource_uuid?: string, deployment_uuid?: string, activity_id?: number, message?: string}>, messages: string[]}}
 */
export function normalizeDeployResponse(body) {
  if (Array.isArray(body?.deployments)) {
    return { deployments: body.deployments, messages: [] };
  }
  const messages = Array.isArray(body?.message) ? body.message.map(String) : serverMessage(body) ? [serverMessage(body)] : [];
  return { deployments: Array.isArray(body?.details) ? body.details : [], messages };
}

/**
 * Starts deployments with POST /api/v1/deploy.
 */
export async function deploy({ baseUrl, token, uuids, tags, force, fetch: fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS }) {
  const url = buildDeployUrl(baseUrl, { uuids, tags, force });
  const response = await request(
    fetchImpl,
    url,
    { method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
    timeoutMs,
  );
  const body = await readJson(response);
  if (response.status !== 200) {
    throw genericError('Deploy request', response, body);
  }
  return normalizeDeployResponse(body);
}

/**
 * Reads the status of one started deployment.
 * An application deployment has a deployment_uuid; a service start has an activity_id.
 * @returns {Promise<{status: string, url: string|null}>}
 */
export async function getDeploymentStatus({ baseUrl, token, deployment, fetch: fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS }) {
  const path = deployment.deployment_uuid
    ? `/api/v1/deployments/${encodeURIComponent(deployment.deployment_uuid)}`
    : `/api/v1/services/${encodeURIComponent(deployment.resource_uuid)}/activities/${encodeURIComponent(deployment.activity_id)}`;
  const response = await request(
    fetchImpl,
    `${baseUrl}${path}`,
    { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
    timeoutMs,
  );
  const body = await readJson(response);
  if (response.status !== 200) {
    throw genericError('Deployment status request', response, body);
  }
  let deploymentUrl = typeof body.deployment_url === 'string' && body.deployment_url !== '' ? body.deployment_url : null;
  if (deploymentUrl?.startsWith('/')) {
    deploymentUrl = `${baseUrl}${deploymentUrl}`;
  }
  return { status: String(body.status ?? 'unknown'), exitCode: body.exit_code ?? null, url: deploymentUrl };
}
