/**
 * A stand-in for @actions/core that records what the action does.
 */
export function createCore(inputs = {}, { idToken = 'id-token-jwt', idTokenError = null } = {}) {
  const core = {
    secrets: [],
    outputs: {},
    infos: [],
    warnings: [],
    failed: null,
    audiences: [],
    summaryTables: [],
    getInput: (name) => inputs[name] ?? '',
    setSecret: (value) => core.secrets.push(value),
    setOutput: (name, value) => {
      core.outputs[name] = value;
    },
    info: (line) => core.infos.push(line),
    warning: (line) => core.warnings.push(line),
    setFailed: (message) => {
      core.failed = message;
    },
    getIDToken: async (audience) => {
      core.audiences.push(audience);
      if (idTokenError) {
        throw new Error(idTokenError);
      }
      return idToken;
    },
  };
  const summary = {
    addHeading: () => summary,
    addTable: (rows) => {
      core.summaryTables.push(rows);
      return summary;
    },
    write: async () => summary,
  };
  core.summary = summary;
  return core;
}

/**
 * A fetch that answers from a list of [method, url-prefix, status, body] routes and records each call.
 * A route that is a function receives the call count of that route.
 */
export function createFetch(routes) {
  const calls = [];
  const counts = new Map();
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, headers: init.headers ?? {}, body: init.body, signal: init.signal });
    const route = routes.find(([m, prefix]) => m === method && url.startsWith(prefix));
    if (!route) {
      throw new Error(`Unexpected request ${method} ${url}`);
    }
    const key = `${route[0]} ${route[1]}`;
    const count = counts.get(key) ?? 0;
    counts.set(key, count + 1);
    const [status, body] = typeof route[2] === 'function' ? route[2](count) : [route[2], route[3]];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return { fetch, calls };
}
