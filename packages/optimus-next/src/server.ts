import { createServer, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { pipeline } from 'node:stream';
import { findBestRouteMatch, parseRoutePattern, type RouteEntryLike } from '@mosaic-base/common';

type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
export interface PortalOptions {
  apiBaseUrl: string;
  render?: Handler;
  siteUrl?: string;
  renew?: (headers: Headers) => Promise<{ requestHeaders: Headers; setCookies: string[] }>;
  fetch?: typeof fetch;
  zoneTtlMs?: number;
  directoryHeaders?: Readonly<Record<string, string>>;
}
const HOP_HEADERS = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'];

/** Opaque streaming: binary, compression, SSE, status and multiple Set-Cookie stay intact. */
export function proxyHttp(req: IncomingMessage, res: ServerResponse, origin: string) {
  const path = new URL(req.url || '/', 'http://portal.local');
  const target = new URL(origin);
  target.pathname = path.pathname; target.search = path.search;
  const blocked = new Set([...HOP_HEADERS, ...String(req.headers.connection || '').split(',').map(value => value.trim().toLowerCase())]);
  const headers: OutgoingHttpHeaders = { ...req.headers, host: target.host };
  for (const key of blocked) delete headers[key];
  headers['x-forwarded-host'] = req.headers.host || '';
  headers['x-forwarded-proto'] = req.headers['x-forwarded-proto'] || 'http';
  const outgoing = (target.protocol === 'https:' ? httpsRequest : httpRequest)(target, { method: req.method, headers }, response => {
    res.statusCode = response.statusCode || 502;
    if (response.statusMessage) res.statusMessage = response.statusMessage;
    for (const [key, value] of Object.entries(response.headers)) {
      if (value !== undefined && !HOP_HEADERS.includes(key)) {
        const previous = res.getHeader(key);
        res.setHeader(key, key === 'set-cookie' && previous ? [...(Array.isArray(previous) ? previous : [String(previous)]), ...(Array.isArray(value) ? value : [value])] : value);
      }
    }
    pipeline(response, res, () => {});
  });
  outgoing.setTimeout(30_000, () => outgoing.destroy(new Error('Upstream timed out')));
  outgoing.on('error', () => { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ code: 502, message: 'Upstream unavailable' })); } else res.destroy(); });
  res.on('close', () => { if (!res.writableEnded) outgoing.destroy(); });
  pipeline(req, outgoing, () => {});
}

/** No pages, locale rules, layout or React dependency in the ingress. */
export function createPortal(options: PortalOptions) {
  const api = new URL(options.apiBaseUrl), fetcher = options.fetch || fetch;
  let zones: RouteEntryLike[] = [], checkedAt = 0, pending: Promise<void> | undefined;
  async function routes() {
    if (Date.now() - checkedAt < (options.zoneTtlMs ?? 60_000)) return zones;
    pending ??= (async () => {
      const response = await fetcher(`${options.apiBaseUrl.replace(/\/$/, '')}/public/zone-routes`, { headers: options.directoryHeaders, credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(3000) });
      const body = await response.json();
      if (!response.ok || body?.code !== 200 || !Array.isArray(body.data)) throw new Error('Zone directory unavailable');
      // 只收合法 pattern 行;匹配与优先级走共享引擎(与注册校验、管理台试配同一实现)
      zones = body.data
        .filter((row: any) => typeof row?.pathPattern === 'string' && parseRoutePattern(row.pathPattern) !== null)
        .map((row: any) => ({ key: String(row.key), pathPattern: String(row.pathPattern) }));
      checkedAt = Date.now();
    })().catch(() => {}).finally(() => { pending = undefined; });
    await pending; return zones;
  }
  return createServer(async (req, res) => {
    try {
      const path = new URL(req.url || '/', 'http://portal.local').pathname;
      if (path === '/api/health') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ status: 'ok', role: 'portal' })); return; }
      if (path === '/api' || path.startsWith('/api/')) { proxyHttp(req, res, api.origin); return; }
      const asset = path.startsWith('/_next/') || path.startsWith('/mf/') || path === '/favicon.ico';
      const destination = req.headers['sec-fetch-dest'];
      const documentRequest = !destination || destination === 'document' || destination === 'iframe';
      if (!asset && documentRequest && ['GET', 'HEAD'].includes(req.method || '') && /(?:^|;\s*)clientRefreshToken=/.test(req.headers.cookie || '') && options.renew) {
        try {
          const handoff = await options.renew(new Headers({ cookie: req.headers.cookie || '' }));
          req.headers.cookie = handoff.requestHeaders.get('cookie') || '';
          if (handoff.setCookies.length) res.setHeader('Set-Cookie', handoff.setCookies);
        } catch { /* No new identity is asserted; the application verifies the unchanged Cookie. */ }
        res.setHeader('Cache-Control', 'private, no-store');
      }
      // 命名空间分发:壳保留路由(/api /auth /embed /profile)永不被注册 pattern 抢占;
      // 未命中落壳(siteUrl/render)。pattern 语义与优先级见 @mosaic-base/common 的 route-pattern。
      if (!asset && findBestRouteMatch(path, await routes())) {
        proxyHttp(req, res, api.origin); return;
      }
      if (options.siteUrl) { proxyHttp(req, res, options.siteUrl); return; }
      if (options.render) { await options.render(req, res); return; }
      res.writeHead(404); res.end('No page application selected');
    } catch { if (!res.headersSent) { res.writeHead(503, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('Application temporarily unavailable'); } else res.destroy(); }
  });
}
