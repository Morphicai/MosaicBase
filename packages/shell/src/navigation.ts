import { isMosaicPagePath, parseMosaicPageTarget, type MosaicPageMount, type MosaicPageTarget } from '@mosaic-base/common/dist/utils/mosaic-link';
import { matchShellReservedRoute } from '@mosaic-base/common/dist/utils/route-pattern';
import { isPublicLinkQuery, normalizePortalOrigin, rebasePortalPath } from '@mosaic-base/common/dist/utils/portal-origin';
import { parseSiteMenuHref } from '@mosaic-base/site-contract';
import type { NavigationContext, NavigationSdk } from './contracts';

export { MOSAIC_PAGE_MOUNT_HEADER, parseMosaicPageMount } from '@mosaic-base/common/dist/utils/mosaic-link';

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
function batch(read: ReadLinks, encode: (items: string[]) => URLSearchParams,
  validateResult: (value: unknown, item: string) => Result, encodedLength: (items: string[]) => number) {
  type Job = { resolve(value: Result): void; reject(error: unknown): void; promise: Promise<Result> };
  const pending = new Map<string, Job>();
  let queue: string[] = [];

  async function send(paths: string[]) {
    try {
      const body = await read(encode(paths));
      if (body?.code !== 200 || !Array.isArray(body.data) || body.data.length !== paths.length)
        throw new Error('Invalid portal link response');
      const values = body.data.map((value, i) => validateResult(value, paths[i]));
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
      if (group.length === 50 || encodedLength([...group, path]) > 6000) {
        void send(group);
        group = [];
      }
      group.push(path);
    }
    if (group.length) void send(group);
  }

  return (path: string): Promise<Result> => {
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

function legacyBatch(read: ReadLinks, current?: NavigationContext) {
  const enqueue = batch(read, paths => {
    const query = new URLSearchParams({ paths: JSON.stringify(paths) });
    if (current && 'primaryRoot' in current) query.set('primaryRoot', current.primaryRoot);
    else if (current) {
      query.set('origin', current.origin);
      query.set('prefix', current.prefix);
      query.set('original', current.original);
    }
    return query;
  }, (value, path) => validate(value, path, current), paths => JSON.stringify(paths).length);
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
    return enqueue(path);
  };
}

export function createNavigation(read: ReadLinks, current?: NavigationContext, assign?: (href: string) => void): NavigationSdk {
  const global = legacyBatch(read);
  const local = current && legacyBatch(read, current);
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

function readPublicLinks(apiBase: string): ReadLinks {
  return async query => {
    const response = await fetch(apiBase.replace(/\/$/, '') + '/public/site-links?' + query, {
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error('Portal links unavailable');
    return response.json();
  };
}

/** For server rendering and hosts without a Shell runtime. */
export function createPublicNavigation(apiBase = '/api', current?: NavigationContext) {
  return createNavigation(readPublicLinks(apiBase), current);
}

function validatePageLink(value: unknown, target: MosaicPageTarget, mount?: MosaicPageMount): Result {
  if (value === null) return null;
  if (typeof value !== 'string') throw new Error('Invalid Mosaic page link');
  const origin = normalizePortalOrigin(value.match(/^https?:\/\/[^/?#]+/)?.[0]);
  const path = origin && value.startsWith(origin + '/') ? value.slice(origin.length) : value;
  if (!isMosaicPagePath(path)) throw new Error('Invalid Mosaic page link');
  if (target.kind === 'home' && path === '/') return value;
  if (target.kind === 'current' && mount && origin === mount.origin &&
      path === (mount.kind === 'site' ? target.path : rebasePortalPath(target.path, '/', mount.prefix))) return value;
  if (target.kind === 'entry') {
    const suffix = (address: string) => address.match(/[?#].*$/)?.[0] ?? '';
    if (suffix(path) === suffix(target.path)) return value;
  }
  throw new Error('Invalid Mosaic page link');
}

/** The mount comes from the host for this request or document. */
export function createNavigationV2(read: ReadLinks, mount?: MosaicPageMount, assign?: (href: string) => void) {
  const mountValue = mount && JSON.stringify(mount);
  const context = mount && { ...mount };
  const targetJson = (items: string[]) => '[' + items.join(',') + ']';
  const enqueue = batch(read, items => new URLSearchParams({
    version: '2', targets: targetJson(items), ...(mountValue && { mount: mountValue }),
  }), (value, item) => validatePageLink(value, JSON.parse(item), context), items => targetJson(items).length);
  const href = (input: string): Promise<Result> => {
    if (typeof input === 'string' && /^https:\/\//i.test(input)) {
      try { return Promise.resolve(parseSiteMenuHref(input)); }
      catch { return Promise.resolve(null); }
    }
    const target = parseMosaicPageTarget(input);
    if (!target || target.kind === 'current' && !context) return Promise.resolve(null);
    return enqueue(JSON.stringify(target));
  };
  return {
    href,
    hrefs: (inputs: readonly string[]) => Promise.all(inputs.map(href)),
    async go(input: string) {
      if (!assign) return false;
      const address = await href(input);
      if (!address) return false;
      assign(address);
      return true;
    },
  };
}

/** Resolve addresses through Core in a host without a navigation MF. Browser jumps use the MF SDK. */
export function createPublicNavigationV2(apiBase = '/api', mount?: MosaicPageMount) {
  return createNavigationV2(readPublicLinks(apiBase), mount);
}
