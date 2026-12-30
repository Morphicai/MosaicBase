import { matchShellReservedRoute } from '@mosaic-base/common/dist/utils/route-pattern';
import { isPublicLinkQuery, normalizePortalOrigin, rebasePortalPath } from '@mosaic-base/common/dist/utils/portal-origin';
import type { NavigationContext, NavigationSdk } from './contracts';

type ReadLinks = (query: URLSearchParams) => Promise<{ code: number; data: unknown }>;
type Result = string | null;

function validate(value: unknown, path: string, current?: NavigationContext): Result {
  if (value === null) return null;
  if (typeof value === 'string' && !/[\\\x00-\x20\x7f]/.test(value)) {
    if (current && 'primaryRoot' in current) {
      if (path === value) return value;
      throw new Error('Invalid portal link');
    }
    const expected = current?.origin;
    if (current && value !== expected + String(rebasePortalPath(path, current.original, current.prefix)))
      throw new Error('Invalid portal link');
    if (!expected && /^\/(?!\/)/.test(value)) return value;
    const origin = normalizePortalOrigin(value.match(/^https?:\/\/[^/]+/i)?.[0]);
    if (origin && value.startsWith(origin + '/') && (!expected || expected === origin)) return value;
  }
  throw new Error('Invalid portal link');
}

/** A queue belongs to one host and one mount. Never persist published addresses across renders. */
function batch(read: ReadLinks, current?: NavigationContext) {
  type Job = { resolve(value: Result): void; reject(error: unknown): void; promise: Promise<Result> };
  const pending = new Map<string, Job>();
  let queue: string[] = [];

  async function send(paths: string[]) {
    const query = new URLSearchParams({ paths: JSON.stringify(paths) });
    if (current && 'primaryRoot' in current) query.set('primaryRoot', current.primaryRoot);
    else if (current) {
      query.set('origin', current.origin);
      query.set('prefix', current.prefix);
      query.set('original', current.original);
    }
    try {
      const body = await read(query);
      if (body?.code !== 200 || !Array.isArray(body.data) || body.data.length !== paths.length)
        throw new Error('Invalid portal link response');
      const values = body.data.map((value, i) => validate(value, paths[i], current));
      paths.forEach((path, i) => pending.get(path)!.resolve(values[i]));
    } catch (error) {
      paths.forEach(path => pending.get(path)!.reject(error));
    } finally {
      paths.forEach(path => pending.delete(path));
    }
  }

  function flush() {
    const paths = queue;
    queue = [];
    let group: string[] = [];
    for (const path of paths) {
      if (group.length === 50 || JSON.stringify([...group, path]).length > 6000) {
        void send(group);
        group = [];
      }
      group.push(path);
    }
    if (group.length) void send(group);
  }

  return (path: string): Promise<Result> => {
    if (!/^\/(?!\/)/.test(path) || path.length > 2048 || /[\\\x00-\x20\x7f]/.test(path)) return Promise.resolve(null);
    const [reference, fragment, extra] = path.split('#');
    const separator = reference.indexOf('?');
    const pathname = separator < 0 ? reference : reference.slice(0, separator);
    if (extra !== undefined || (fragment !== undefined && !/^[a-z][a-z0-9_-]{0,99}$/i.test(fragment)) ||
        (separator >= 0 && !isPublicLinkQuery(reference.slice(separator)))) return Promise.resolve(null);
    try {
      if (matchShellReservedRoute(decodeURIComponent(pathname))) return Promise.resolve(null);
    } catch { return Promise.resolve(null); }
    const existing = pending.get(path);
    if (existing) return existing.promise;
    let resolve!: Job['resolve'], reject!: Job['reject'];
    const promise = new Promise<Result>((yes, no) => { resolve = yes; reject = no; });
    pending.set(path, { resolve, reject, promise });
    if (!queue.length) queueMicrotask(flush);
    queue.push(path);
    return promise;
  };
}

export function createNavigation(read: ReadLinks, current?: NavigationContext, assign?: (href: string) => void): NavigationSdk {
  const global = batch(read);
  const local = current && batch(read, current);
  const root = current && ('origin' in current ? current.original : current.primaryRoot);
  const href: NavigationSdk['href'] = (path, options) => {
    if (!options?.local) return global(path);
    const logical = root && rebasePortalPath(path, '/', root);
    return logical && local ? local(logical) : Promise.resolve(null);
  };
  return {
    href,
    hrefs: (paths, options) => Promise.all(paths.map(path => href(path, options))),
    async go(path, options) {
      if (!assign) return false;
      const target = await href(path, options);
      if (!target) return false;
      assign(target);
      return true;
    },
  };
}

/** For server rendering and hosts without a Shell runtime. */
export function createPublicNavigation(apiBase = '/api', current?: NavigationContext) {
  return createNavigation(async query => {
    const response = await fetch(apiBase.replace(/\/$/, '') + '/public/site-links?' + query, {
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error('Portal links unavailable');
    return response.json();
  }, current);
}
