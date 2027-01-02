import { createServer, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { pipeline, type Duplex } from 'node:stream';
import {
  findBestRouteMatch, isInternalAppPath, isPrivateApplicationDiscoveryPath, matchPrimaryRendererAsset, matchShellReservedRoute, normalizePortalOrigin,
  parseRoutePattern, PORTAL_MOUNT_HEADER, PORTAL_ORIGIN_HEADER, PORTAL_ROUTING_SECRET_HEADER,
  PORTAL_ZONE_HEADER, PORTAL_UPSTREAM_HEADER, PORTAL_SESSION_REALM_HEADER, MOSAIC_PAGE_MOUNT_HEADER, type MosaicPageMount, type RouteEntryLike,
} from '@mosaic-base/common';

type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
export interface PortalOptions {
  apiBaseUrl: string;
  publicUrl?: string;
  render?: Handler;
  siteUrl?: string;
  renew?: (headers: Headers) => Promise<{ requestHeaders: Headers; setCookies: string[] }>;
  fetch?: typeof fetch;
  zoneTtlMs?: number;
  directoryHeaders?: Readonly<Record<string, string>>;
  multiDomain?: boolean;
  routingSecret?: string;
  trustProxy?: boolean;
  /** 内嵌渲染器的 HTTP Upgrade 出口(Next getUpgradeHandler);siteUrl 模式下由 proxyUpgrade 隧道到上游 */
  upgrade?: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
}
const HOP_HEADERS = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'];
const ROUTING_HEADERS = [PORTAL_ROUTING_SECRET_HEADER, PORTAL_ORIGIN_HEADER, PORTAL_MOUNT_HEADER, PORTAL_ZONE_HEADER, PORTAL_UPSTREAM_HEADER, PORTAL_SESSION_REALM_HEADER, MOSAIC_PAGE_MOUNT_HEADER];
const CACHEABLE_STATUSES = new Set([200, 301, 304, 308]);
const CACHE_DIRECTIVE_TOKEN = /^[!#$%&'*+\-.^_`|~0-9a-z]+$/;
type TrustedRouting = { origin: string; secret: string };

function isPublicCacheControl(value: string | string[] | number | undefined): boolean {
  if (value === undefined || typeof value === 'number') return false;
  const raw = Array.isArray(value) ? value.join(',') : value;
  let hasPublic = false;
  let index = 0;
  while (index < raw.length) {
    while (index < raw.length && (raw[index] === ',' || raw[index] === ' ' || raw[index] === '\t')) index++;
    if (index >= raw.length) break;
    const start = index;
    while (index < raw.length && raw[index] !== ',' && raw[index] !== '=' && raw[index] !== ' ' && raw[index] !== '\t') index++;
    const name = raw.slice(start, index).toLowerCase();
    if (!CACHE_DIRECTIVE_TOKEN.test(name)) return false;
    while (index < raw.length && (raw[index] === ' ' || raw[index] === '\t')) index++;
    let hasValue = false;
    if (raw[index] === '=') {
      hasValue = true;
      index++;
      while (index < raw.length && (raw[index] === ' ' || raw[index] === '\t')) index++;
      if (raw[index] === '"') {
        index++;
        let closed = false;
        while (index < raw.length) {
          if (raw[index] === '\\') { index += 2; continue; }
          if (raw[index] === '"') { index++; closed = true; break; }
          index++;
        }
        if (!closed) return false;
      } else {
        while (index < raw.length && raw[index] !== ',' && raw[index] !== ' ' && raw[index] !== '\t') index++;
      }
      while (index < raw.length && (raw[index] === ' ' || raw[index] === '\t')) index++;
    }
    if (index < raw.length && raw[index] !== ',') return false;
    if (name === 'private' || name === 'no-store') return false;
    if (name === 'public') {
      if (hasValue) return false;
      hasPublic = true;
    }
    if (raw[index] === ',') index++;
  }
  return hasPublic;
}

function isCdnCacheHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === 'cdn-cache-control' ||
    lower === 'surrogate-control' ||
    lower === 'fastly-cache-control' ||
    /^[a-z0-9-]+-cdn-cache-control$/.test(lower);
}

function ensureVaryHost(existing: string | string[] | number | undefined): string {
  const tokens = (Array.isArray(existing) ? existing.join(',') : typeof existing === 'string' ? existing : '')
    .split(',').map(part => part.trim()).filter(Boolean);
  if (tokens.includes('*')) return '*';
  if (!tokens.some(token => token.toLowerCase() === 'host')) tokens.push('Host');
  return tokens.join(', ');
}

function proxyHeaders(req: IncomingMessage, target: URL, routing?: TrustedRouting, blocked?: Set<string>): OutgoingHttpHeaders {
  const headers: OutgoingHttpHeaders = { ...req.headers };
  for (const key of blocked ?? []) delete headers[key];
  for (const key of ROUTING_HEADERS) delete headers[key];
  if (typeof headers.cookie === 'string' && !routing && !req.url?.startsWith('/api/site-oidc/')) {
    const logout = req.method === 'POST' && req.url?.split('?')[0] === '/api/auth/session/logout';
    const verifyCenter = req.method === 'GET' && req.url === '/api/auth/session?verifyCenter=1';
    const allowed = headers.cookie.split(';').filter(part => !/^(?:__Host-mosaic-|_mosaic_site_)/.test(part.trim()) ||
      ((logout || verifyCenter) && part.trim().startsWith('__Host-mosaic-center=')));
    if (allowed.length) headers.cookie = allowed.join(';');
    else delete headers.cookie;
  }
  headers.host = target.host;
  const publicUrl = routing && new URL(routing.origin);
  headers['x-forwarded-host'] = publicUrl ? publicUrl.host : req.headers.host || '';
  headers['x-forwarded-proto'] = publicUrl ? publicUrl.protocol.slice(0, -1) : req.headers['x-forwarded-proto'] || 'http';
  if (routing) {
    headers[PORTAL_ORIGIN_HEADER] = routing.origin;
    headers[PORTAL_ROUTING_SECRET_HEADER] = routing.secret;
    delete headers.forwarded;
    delete headers['x-mosaic-internal-secret'];
  }
  return headers;
}

function localNavigationAlias(publicUrl?: string) {
  if (!publicUrl) return;
  const origin = new URL(publicUrl);
  if (origin.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(origin.hostname)) return;
  const alternate = new URL(origin.origin);
  alternate.hostname = origin.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  return { host: alternate.host, origin: origin.origin };
}

/** Opaque streaming: binary, compression, SSE, status and multiple Set-Cookie stay intact. */
export function proxyHttp(req: IncomingMessage, res: ServerResponse, origin: string, upstreamPath?: string, credentials = true, options: {
  timeoutMs?: number; routing?: TrustedRouting; pageMount?: MosaicPageMount;
} = {}) {
  const path = new URL(req.url || '/', 'http://portal.local');
  const target = new URL(origin);
  target.pathname = upstreamPath ?? path.pathname; target.search = upstreamPath ? '' : path.search;
  const blocked = new Set([...HOP_HEADERS, ...String(req.headers.connection || '').split(',').map(value => value.trim().toLowerCase())]);
  if (!credentials) { blocked.add('authorization'); blocked.add('cookie'); }
  const headers = proxyHeaders(req, target, options.routing, blocked);
  if (options.pageMount) headers[MOSAIC_PAGE_MOUNT_HEADER] = JSON.stringify(options.pageMount);
  const trustedForwarded = process.env.MOSAIC_PORTAL_TRUST_PROXY === 'true'
    ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  // Always overwrite the application-level source header. Core only consumes it when
  // explicitly configured to trust this Portal boundary; direct clients cannot spoof it.
  headers['x-mosaic-client-ip'] = trustedForwarded || req.socket.remoteAddress || 'unknown';
  const outgoing = (target.protocol === 'https:' ? httpsRequest : httpRequest)(target, {
    method: req.method, headers, ...(options.routing ? { path: req.url } : {}),
  }, response => {
    res.statusCode = response.statusCode || 502;
    if (response.statusMessage) res.statusMessage = response.statusMessage;
    for (const [key, value] of Object.entries(response.headers)) {
      if (value !== undefined && !HOP_HEADERS.includes(key) && (credentials || key !== 'set-cookie')) {
        const previous = res.getHeader(key);
        res.setHeader(key, key === 'set-cookie' && previous ? [...(Array.isArray(previous) ? previous : [String(previous)]), ...(Array.isArray(value) ? value : [value])] : value);
      }
    }
    if (options.routing) {
      const method = (req.method || 'GET').toUpperCase();
      const upstreamCookies = response.headers['set-cookie'];
      const hasSetCookie = Boolean(
        (Array.isArray(upstreamCookies) ? upstreamCookies.length : upstreamCookies) || res.getHeader('set-cookie'),
      );
      const canPublicCache = (method === 'GET' || method === 'HEAD') &&
        CACHEABLE_STATUSES.has(res.statusCode) &&
        !hasSetCookie &&
        isPublicCacheControl(response.headers['cache-control']);
      if (canPublicCache) {
        res.setHeader('Vary', ensureVaryHost(res.getHeader('vary')));
      } else {
        res.setHeader('Cache-Control', 'private, no-store');
        for (const key of res.getHeaderNames()) {
          if (isCdnCacheHeader(key)) res.removeHeader(key);
        }
      }
    }
    pipeline(response, res, () => {});
  });
  outgoing.setTimeout(options.timeoutMs ?? 30_000, () => outgoing.destroy(new Error('Upstream timed out')));
  outgoing.on('error', () => { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ code: 502, message: 'Upstream unavailable' })); } else res.destroy(); });
  res.on('close', () => { if (!res.writableEnded) outgoing.destroy(); });
  pipeline(req, outgoing, () => {});
}

/** WebSocket 等 HTTP Upgrade 的双向隧道:101 握手头原样回传,之后原始字节对拷。 */
export function proxyUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, origin: string, routing?: TrustedRouting) {
  socket.on('error', () => { /* 客户端提前断开等情形,吞掉避免无主 error 事件打崩进程 */ });
  const target = new URL(origin);
  // Upgrade 头(Connection/Upgrade/Sec-WebSocket-*)必须原样带给上游,不做 HOP 剥离。
  const headers = proxyHeaders(req, target, routing);
  // Origin 是外部来源,与 host 一样属于逐跳信息:上游 dev 服务器(Next HMR)按
  // allowlist 校验 Origin,127.0.0.1 字面量即被拒绝(握手前关闭连接,dev 水合卡死);
  // 改写为上游自来源也会在 127.0.0.1/localhost 混用时再踩同一 allowlist。
  // 隧道对内剥掉 Origin(与 HOP 头同语义),外部来源由 x-forwarded-host 保留。
  if (!routing) delete headers.origin;
  const outgoing = (target.protocol === 'https:' ? httpsRequest : httpRequest)({
    hostname: target.hostname,
    port: target.port || (target.protocol === 'https:' ? 443 : 80),
    path: req.url,
    method: req.method,
    headers,
  agent: false,  // upgrade 请求禁用 keep-alive 连接池:复用池化 socket 会让握手随机失效
    });
  outgoing.on('upgrade', (upRes, upSocket, upHead) => {
    upSocket.on('error', () => socket.destroy());
    socket.on('error', () => upSocket.destroy());
    const lines = [`HTTP/1.1 ${upRes.statusCode || 101} ${upRes.statusMessage || 'Switching Protocols'}`];
    for (const [key, value] of Object.entries(upRes.headers)) {
      if (Array.isArray(value)) {
        for (const item of value) lines.push(`${key}: ${item}`);
      } else if (value !== undefined) {
        lines.push(`${key}: ${value}`);
      }
    }
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (upHead?.length) socket.write(upHead);
    if (head?.length) upSocket.write(head);
    upSocket.on('error', () => socket.destroy());
    socket.on('error', () => upSocket.destroy());
    upSocket.on('close', () => socket.destroy());
    socket.on('close', () => upSocket.destroy());
    upSocket.pipe(socket);
    socket.pipe(upSocket);
  });
  outgoing.on('response', (upRes) => {
    // 上游拒绝升级(如 404):状态行原样回给客户端后关闭;end() 保证送达,
    // write+destroy 会把缓冲字节丢掉(表现为"握手前连接被关闭")。
    socket.end(`HTTP/1.1 ${upRes.statusCode || 502} ${upRes.statusMessage || 'Bad Gateway'}\r\nConnection: close\r\n\r\n`);
    upRes.resume();
  });
  outgoing.on('error', (error) => { console.log(JSON.stringify({ event: 'portal_tunnel_error', origin, error: String(error) })); socket.destroy(); });
  outgoing.end();
}

/** No pages, locale rules, layout or React dependency in the ingress. */
export function createPortal(options: PortalOptions) {
  const api = new URL(options.apiBaseUrl), fetcher = options.fetch || fetch;
  const localAlias = localNavigationAlias(options.publicUrl);
  const primaryOrigin = normalizePortalOrigin(options.publicUrl);
  function publicRouting(req: IncomingMessage, upgrade = false) {
    if (!options.multiDomain) return { kind: 'legacy' } as const;
    if (!primaryOrigin || !options.routingSecret) return { kind: 'unready' } as const;
    const rawProtocol = options.trustProxy ? req.headers['x-forwarded-proto'] ?? 'http' : 'http';
    const protocol = upgrade && rawProtocol === 'wss' ? 'https' : upgrade && rawProtocol === 'ws' ? 'http' : rawProtocol;
    const host = req.headers.host;
    if (!host || (protocol !== 'http' && protocol !== 'https')) return { kind: 'invalid' } as const;
    const origin = normalizePortalOrigin(`${protocol}://${host}`);
    if (!origin || !req.url?.startsWith('/')) return { kind: 'invalid' } as const;
    if (origin === primaryOrigin || localAlias?.host === new URL(origin).host && protocol === 'http') return { kind: 'legacy' } as const;
    return { kind: 'mapped', origin, secret: options.routingSecret } as const;
  }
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
        .map((row: any) => ({ key: String(row.key), pathPattern: String(row.pathPattern),
          ...(row.explicitAssets === true && { explicitAssets: true as const }),
        }));
      checkedAt = Date.now();
    })().catch(() => {}).finally(() => { pending = undefined; });
    await pending; return zones;
  }
  const server = createServer(async (req, res) => {
    try {
      const { pathname: path, search } = new URL(req.url || '/', 'http://portal.local');
      const routing = publicRouting(req);
      if (path === '/api/health' && (routing.kind === 'legacy' || /^(?:portal|localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(req.headers.host ?? '') &&
        !req.headers['x-forwarded-proto'])) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ status: 'ok', role: 'portal' })); return;
      }
      if (routing.kind === 'mapped') { proxyHttp(req, res, api.origin, undefined, true, { routing }); return; }
      if (routing.kind !== 'legacy') { res.writeHead(routing.kind === 'invalid' ? 400 : 503, { 'Cache-Control': 'no-store' }).end(); return; }
      if (path === '/.well-known/mosaic/apps' || path.startsWith('/.well-known/mosaic/apps/')) {
        const match = /^\/\.well-known\/mosaic\/apps\/([a-z][a-z0-9-]{0,49})\.json$/.exec(path);
        if (!match || !['GET', 'HEAD'].includes(req.method || '')) { res.writeHead(404, { 'Cache-Control': 'no-store' }).end(); return; }
        proxyHttp(req, res, api.origin, `/api/public/apps/${match[1]}`, false); return;
      }
      if (isInternalAppPath(path) || isPrivateApplicationDiscoveryPath(path)) { res.writeHead(404, { 'Cache-Control': 'no-store' }).end(); return; }
      if (path === '/_mosaic' || path.startsWith('/_mosaic/') || path === '/api/internal/mf' || path.startsWith('/api/internal/mf/')) {
        res.writeHead(404, { 'Cache-Control': 'no-store' }).end(); return;
      }
      if (path === '/mf' || path.startsWith('/mf/')) {
        if (!['GET', 'HEAD'].includes(req.method || '') || !/^\/mf\/[a-f0-9]{64}\//.test(path)) {
          res.writeHead(404, { 'Cache-Control': 'no-store' }).end(); return;
        }
        proxyHttp(req, res, api.origin, '/_mosaic/mf/asset/browser' + path.slice(3)); return;
      }
      if (path === '/api' || path.startsWith('/api/')) { proxyHttp(req, res, api.origin); return; }
      // OAuth 授权服务器与 MCP Resource Server 是 Core 的公开协议端点，不能落入默认站点 404。
      if (path === '/mcp') {
        proxyHttp(req, res, api.origin, undefined, true, { timeoutMs: Number(process.env.MOSAIC_MCP_UPSTREAM_TIMEOUT_MS || 120_000) }); return;
      }
      if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/oauth-protected-resource'
          || path === '/.well-known/oauth-protected-resource/mcp' || path === '/oauth' || path.startsWith('/oauth/')) {
        proxyHttp(req, res, api.origin); return;
      }
      const asset = Boolean(matchPrimaryRendererAsset(path));
      const destination = req.headers['sec-fetch-dest'];
      const documentRequest = !destination || destination === 'document' || destination === 'iframe';
      if (localAlias && !asset && (!destination || destination === 'document')
          && (req.method === 'GET' || req.method === 'HEAD') && req.headers.host?.toLowerCase() === localAlias.host) {
        res.writeHead(307, { Location: localAlias.origin + path + search, 'Cache-Control': 'no-store' }).end();
        return;
      }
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
      const pageMount = primaryOrigin && !asset
        ? { kind: 'site' as const, origin: primaryOrigin } : undefined;
      if (options.siteUrl) { proxyHttp(req, res, options.siteUrl, undefined, true, { pageMount }); return; }
      if (options.render) {
        delete req.headers[MOSAIC_PAGE_MOUNT_HEADER];
        if (pageMount) req.headers[MOSAIC_PAGE_MOUNT_HEADER] = JSON.stringify(pageMount);
        await options.render(req, res);
        return;
      }
      res.writeHead(404); res.end('No page application selected');
    } catch { if (!res.headersSent) { res.writeHead(503, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('Application temporarily unavailable'); } else res.destroy(); }
  });
  // HTTP Upgrade(WebSocket 等)与请求路由同语义:API/zone 落 Core,资产与页面落 siteUrl;
  // 内嵌渲染模式交给 Next 的 upgrade handler(否则 dev HMR 永远连不上,水合会被卡死)。
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    (socket as any).setTimeout?.(0);
    void (async () => {
      try {
        const routing = publicRouting(req, true);
        if (routing.kind === 'mapped') {
          const path = (req.url ?? '/').split('?', 1)[0];
          if (matchShellReservedRoute(path)) { socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); return; }
          proxyUpgrade(req, socket, head, api.origin, routing); return;
        }
        if (routing.kind !== 'legacy') { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); return; }
        const path = new URL(req.url || '/', 'http://portal.local').pathname;
        if (path === '/.well-known/mosaic/apps' || path.startsWith('/.well-known/mosaic/apps/') ||
            isInternalAppPath(path) || isPrivateApplicationDiscoveryPath(path)) { socket.destroy(); return; }
        if (path === '/mf' || path.startsWith('/mf/') || path === '/_mosaic' || path.startsWith('/_mosaic/') ||
            path === '/api/internal/mf' || path.startsWith('/api/internal/mf/')) { socket.destroy(); return; }
        const isApi = path === '/api' || path.startsWith('/api/');
        const asset = Boolean(matchPrimaryRendererAsset(path));
        const hit = !matchShellReservedRoute(path) && !asset && findBestRouteMatch(path, await routes());
        const origin = isApi || hit ? api.origin : options.siteUrl;
        console.log(JSON.stringify({ event: 'portal_upgrade', path, isApi, asset, hit: !!hit, origin: origin || null }));
        if (origin) { proxyUpgrade(req, socket, head, origin); return; }
        if (options.upgrade) { options.upgrade(req, socket, head); return; }
        socket.destroy();
      } catch (error) { console.log(JSON.stringify({ event: 'portal_upgrade_error', error: String(error) })); socket.destroy(); }
    })();
  });
  return server;
}
