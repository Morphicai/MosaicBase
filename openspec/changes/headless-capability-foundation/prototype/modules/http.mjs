/** Transport only: no Auth refresh, domain API paths, write retries or service discovery. */
export function createSdk({ apiBase, fetch: request = globalThis.fetch, trace = () => {} }) {
  return {
    async get(path) {
      const url = new URL(`${apiBase}${path}`);
      trace({ event: 'http', path: url.pathname });
      const response = await request(url, { signal: AbortSignal.timeout(5000), credentials: 'same-origin' });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${url.pathname}`);
      return response.json();
    },
  };
}
