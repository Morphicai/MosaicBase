import type { HttpClient, HttpPolicy, HttpRequestOptions, HttpService } from '../contracts';

export function createSdk({ fetch: request = globalThis.fetch, apiBaseUrl }: { fetch?: typeof fetch; apiBaseUrl?: string }): HttpService {
  if (!apiBaseUrl) throw new Error('HTTP capability requires apiBaseUrl');
  const root = new URL(apiBaseUrl.replace(/\/$/, '') + '/', typeof location === 'undefined' ? undefined : location.origin);
  const lifetime = new AbortController();
  return {
    forContext(policy: HttpPolicy & { signal?: AbortSignal } = {}): HttpClient {
      async function send<T>(method: string, path: string, body: unknown, options: HttpRequestOptions = {}): Promise<T> {
        if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Expected an API-relative path');
        const url = new URL(path.slice(1), root);
        if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) throw new Error('Path escapes API base');
        for (const [key, value] of Object.entries(options.params || {})) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
        const signal = AbortSignal.any([lifetime.signal, ...(policy.signal ? [policy.signal] : []), ...(options.signal ? [options.signal] : []), AbortSignal.timeout(options.timeout ?? 30_000)]);
        signal.throwIfAborted();
        const response = await request(url, {
          method, signal, ...(options.redirect && { redirect: options.redirect }), credentials: policy.credentials ?? 'omit', cache: 'no-store',
          headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...policy.headers, ...options.headers },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const text = await response.text();
        let data: any;
        try { data = text ? JSON.parse(text) : null; }
        catch (error) {
          if (response.ok) throw Object.assign(new Error('Invalid JSON response'), { status: response.status, cause: error });
        }
        if (!response.ok) throw Object.assign(new Error(data?.message || data?.msg || `HTTP ${response.status}`), { status: response.status, data });
        return data as T;
      }
      return {
        get: (path, options) => send('GET', path, undefined, options),
        post: (path, body, options) => send('POST', path, body, options),
        put: (path, body, options) => send('PUT', path, body, options),
        patch: (path, body, options) => send('PATCH', path, body, options),
        delete: (path, options) => send('DELETE', path, undefined, options),
      };
    },
    dispose: () => lifetime.abort(new Error('HTTP scope is closed')),
  };
}
