const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer, request } = require('node:http');
const { gzipSync } = require('node:zlib');
const { createPortal } = require('../dist/server');
async function listen(server) { await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); return `http://127.0.0.1:${server.address().port}`; }
async function close(server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
function raw(url, options = {}, body) {
  return new Promise((resolve, reject) => {
    const req = request(url, options, res => { const chunks = []; res.on('data', data => chunks.push(data)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) })); });
    req.on('error', reject); req.end(body);
  });
}
test('Application descriptions reserve their namespace before wildcard routing and keep source files private', async () => {
  const calls = [];
  const upstream = createServer((req, res) => {
    calls.push(req.url);
    if (req.url === '/api/public/apps/notes') {
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers.authorization, undefined);
      return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"appKey":"notes"}');
    }
    if (req.url === '/api/public/apps/unknown') return res.writeHead(404).end();
    if (req.url === '/api/public/zone-routes') return res.end(JSON.stringify({ code: 200, data: [{ key: 'wild', pathPattern: '/*' }] }));
    res.end('unexpected upstream');
  });
  const base = await listen(upstream);
  const portal = createPortal({ apiBaseUrl: base + '/api', render(_req, res) { res.end('site'); } });
  const origin = await listen(portal);
  try {
    const path = origin + '/.well-known/mosaic/apps/notes.json';
    const response = await raw(path, { headers: { cookie: 'private=1', authorization: 'Bearer simulated' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(response.body), { appKey: 'notes' });
    assert.equal((await raw(path, { method: 'HEAD' })).body.length, 0);
    for (const target of ['/notes/.well-known/mosaic-manifest', '/api/notes/.well-known/mosaic-mf/sdk/1.0.0/node/remoteEntry.js',
      '/.well-known/mosaic/apps/unknown.json', '/.well-known/mosaic/apps/invalid.zip']) {
      assert.equal((await raw(origin + target)).status, 404);
    }
    assert.deepEqual(calls, ['/api/public/apps/notes', '/api/public/apps/notes', '/api/public/apps/unknown']);
  } finally { await close(portal); await close(upstream); }
});
test('OAuth and MCP protocol paths reach Core instead of the default site', async () => {
  let forwardedClientIp = '';
  const upstream = createServer((req, res) => { forwardedClientIp = String(req.headers['x-mosaic-client-ip'] || ''); res.end(req.method + ' ' + req.url); });
  const base = await listen(upstream);
  const portal = createPortal({ apiBaseUrl: base + '/api', render: (_req, res) => res.end('site') });
  const origin = await listen(portal);
  try {
    for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/oauth/authorize?client_id=agent', '/oauth/interaction/fixture-uid', '/oauth/introspect', '/oauth/jwks', '/oauth/token', '/oauth/register', '/oauth/revoke', '/mcp']) {
      const post = path === '/mcp' || path.endsWith('/token') || path.endsWith('/introspect') || path.endsWith('/register') || path.endsWith('/revoke');
      const response = await raw(origin + path, { method: post ? 'POST' : 'GET', headers: { authorization: 'Bearer simulated', 'x-mosaic-client-ip': 'spoofed' } });
      assert.equal(response.status, 200, path);
      assert.equal(response.body.toString(), (post ? 'POST ' : 'GET ') + path);
    }
    assert.notEqual(forwardedClientIp, 'spoofed');
    assert.ok(forwardedClientIp.length > 0);
  } finally { await close(portal); await close(upstream); }
});
test('MCP uses an independent upstream timeout instead of the generic 30 second budget', async () => {
  const previous = process.env.MOSAIC_MCP_UPSTREAM_TIMEOUT_MS;
  process.env.MOSAIC_MCP_UPSTREAM_TIMEOUT_MS = '20';
  const upstream = createServer((_req, res) => setTimeout(() => res.end('late'), 100));
  const base = await listen(upstream);
  const portal = createPortal({ apiBaseUrl: base + '/api', render: (_req, res) => res.end('site') });
  const origin = await listen(portal);
  try {
    const response = await raw(origin + '/mcp', { method: 'POST' });
    assert.equal(response.status, 502);
  } finally {
    if (previous === undefined) delete process.env.MOSAIC_MCP_UPSTREAM_TIMEOUT_MS;
    else process.env.MOSAIC_MCP_UPSTREAM_TIMEOUT_MS = previous;
    await close(portal); await close(upstream);
  }
});
test('Portal preserves multipart bytes, compressed replies, status and independent cookies', async () => {
  const bytes = Buffer.from([0, 128, 255, 1, 13, 10]), compressed = gzipSync(bytes);
  const upstream = createServer((req, res) => {
    assert.equal(req.headers.cookie, 'fixture=one');
    const chunks = []; req.on('data', data => chunks.push(data)); req.on('end', () => {
      assert.deepEqual(Buffer.concat(chunks), bytes); assert.equal(req.headers['content-type'], 'multipart/form-data; boundary=fixture');
      res.writeHead(207, { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Set-Cookie': ['first=one; HttpOnly; Path=/', 'second=two; HttpOnly; Path=/'], 'X-Request-Id': 'fixture-request' }); res.end(compressed);
    });
  });
  const base = await listen(upstream), portal = createPortal({ apiBaseUrl: base + '/api' }), origin = await listen(portal);
  try {
    const response = await raw(origin + '/api/upload', { method: 'POST', headers: { Cookie: 'fixture=one', 'Content-Type': 'multipart/form-data; boundary=fixture' } }, bytes);
    assert.equal(response.status, 207); assert.equal(response.headers['content-encoding'], 'gzip'); assert.deepEqual(response.body, compressed);
    assert.equal(response.headers['set-cookie'].length, 2); assert.equal(response.headers['x-request-id'], 'fixture-request');
  } finally { await close(portal); await close(upstream); }
});
test('Zone paths/queries use Core while a replacement renderer and independent liveness remain usable', async () => {
  let enabled = true;
  const upstream = createServer((req, res) => {
    if (req.url === '/api/public/zone-routes') return res.end(JSON.stringify({ code: 200, data: enabled ? [{ key: 'notes', pathPattern: '/notes/*' }] : [] }));
    res.end(req.url);
  });
  const base = await listen(upstream), portal = createPortal({ apiBaseUrl: base + '/api', zoneTtlMs: 0, render: (_req, res) => { res.end('replacement application'); } }), origin = await listen(portal);
  try {
    assert.equal(await fetch(origin + '/notes/deep?a=1').then(r => r.text()), '/notes/deep?a=1');
    assert.equal(await fetch(origin + '/notes-static/_next/chunk.js').then(r => r.text()), '/notes-static/_next/chunk.js');
    enabled = false; assert.equal(await fetch(origin + '/notes/deep').then(r => r.text()), 'replacement application');
    assert.equal(await fetch(origin + '/docs').then(r => r.text()), 'replacement application');
    assert.equal((await fetch(origin + '/api/health').then(r => r.json())).role, 'portal');
  } finally { await close(portal); await close(upstream); }
});
test('Registered public routes are matched as written regardless of language headers or cookies', async () => {
  const data = [{ key: 'blog', pathPattern: '/blog/*' }, { key: 'custom-blog', pathPattern: '/:locale/stories/*' }];
  const upstream = createServer((req, res) => {
    if (req.url === '/api/public/zone-routes') return res.end(JSON.stringify({ code: 200, data }));
    res.end(req.url);
  });
  const base = await listen(upstream);
  const portal = createPortal({ apiBaseUrl: base + '/api', render: (req, res) => res.end(`site:${req.url}`) });
  const origin = await listen(portal);
  try {
    const headers = { 'Accept-Language': 'zh-CN', Cookie: 'locale=en-US' };
    for (const path of ['/blog', '/blog/article?locale=en-US', '/zh-CN/stories/article']) {
      assert.equal(await fetch(origin + path, { headers, redirect: 'manual' }).then(r => r.text()), path);
    }
    assert.equal(await fetch(origin + '/en-US/blog', { headers, redirect: 'manual' }).then(r => r.text()), 'site:/en-US/blog');
  } finally { await close(portal); await close(upstream); }
});
test('A local page alias redirects to the configured public origin without redirecting API or write traffic', async () => {
  const upstream = createServer((req, res) => res.end(req.method + ' ' + req.url));
  const base = await listen(upstream);
  const portal = createPortal({ apiBaseUrl: base + '/api', publicUrl: 'http://127.0.0.1:8086',
    render: (req, res) => res.end(req.method + ' ' + req.url) });
  const origin = await listen(portal);
  const path = '/en-US/blog/from-draft-to-release?ref=experience';
  try {
    const alias = { Host: 'localhost:8086' };
    const response = await raw(origin + path, { headers: { ...alias, 'Sec-Fetch-Dest': 'document' } });
    assert.equal(response.status, 307);
    assert.equal(response.headers.location, 'http://127.0.0.1:8086' + path);
    assert.equal(response.headers['cache-control'], 'no-store');
    for (const [method, url, headers] of [
      ['GET', path, { Host: '127.0.0.1:8086' }],
      ['GET', path, { Host: 'localhost:8090' }],
      ['GET', '/mf/' + '7'.repeat(64) + '/mf-manifest.json', alias],
      ['GET', path, { ...alias, 'Sec-Fetch-Dest': 'empty' }],
      ['GET', '/api/health', alias],
      ['POST', '/api/mosaic-blog/comments/en-US/from-draft-to-release', alias],
    ]) {
      const response = await raw(origin + url, { method, headers });
      assert.equal(response.status, 200, method + ' ' + url);
      assert.equal(response.headers.location, undefined);
    }
    const digest = '7'.repeat(64);
    assert.equal(await fetch(origin + '/mf/' + digest + '/mf-manifest.json').then(r => r.text()),
      'GET /_mosaic/mf/asset/browser/' + digest + '/mf-manifest.json');
    assert.equal((await fetch(origin + '/mf/shell/mf-manifest.json')).status, 404);
    assert.equal((await fetch(origin + '/_mosaic/mf/asset/node/' + digest + '/mf-manifest.json')).status, 404);
  } finally { await close(portal); await close(upstream); }
});
test('Namespace dispatch ranks specificity and never claims shell reserved routes', async () => {
  const upstream = createServer((req, res) => {
    if (req.url === '/api/public/zone-routes') return res.end(JSON.stringify({ code: 200, data: [
      { key: 'fallback', pathPattern: '/*' },
      { key: 'docs', pathPattern: '/docs/*' },
      { key: 'fresh', pathPattern: '/docs/new' },
    ] }));
    res.end(req.url);
  });
  const base = await listen(upstream), portal = createPortal({ apiBaseUrl: base + '/api', zoneTtlMs: 0, render: (_req, res) => { res.end('shell'); } }), origin = await listen(portal);
  try {
    assert.equal(await fetch(origin + '/docs/new').then(r => r.text()), '/docs/new');
    assert.equal(await fetch(origin + '/docs/guide').then(r => r.text()), '/docs/guide');
    assert.equal(await fetch(origin + '/anything').then(r => r.text()), '/anything');
    assert.equal(await fetch(origin + '/auth/callback').then(r => r.text()), 'shell');
    assert.equal(await fetch(origin + '/profile').then(r => r.text()), 'shell');
  } finally { await close(portal); await close(upstream); }
});
test('Zone document renewal precedes forwarding; writes and API requests are never renewed or replayed', async () => {
  let renewals = 0, writes = 0;
  const upstream = createServer((req, res) => {
    if (req.url === '/api/public/zone-routes') return res.end(JSON.stringify({ code: 200, data: [{ key: 'notes', pathPattern: '/notes/*' }] }));
    if (req.method === 'POST') writes++;
    res.end(req.headers.cookie);
  });
  const base = await listen(upstream), portal = createPortal({ apiBaseUrl: base + '/api', renew: async headers => {
    renewals++; headers.set('cookie', 'clientAccessToken=current');
    return { requestHeaders: headers, setCookies: ['clientAccessToken=current; HttpOnly', 'clientRefreshToken=rotated; HttpOnly'] };
  } }), origin = await listen(portal);
  try {
    const page = await fetch(origin + '/notes/mine/1?locale=zh-CN', { headers: { Cookie: 'clientRefreshToken=old' } });
    assert.equal(await page.text(), 'clientAccessToken=current'); assert.equal(page.headers.getSetCookie().length, 2);
    for (const path of ['/notes/mine', '/api/notes/mine']) await fetch(origin + path, { method: 'POST', headers: { Cookie: 'clientRefreshToken=old' } });
    await fetch(origin + '/notes/assets/notes.js', { headers: { Cookie: 'clientRefreshToken=old', 'Sec-Fetch-Dest': 'script' } });
    assert.equal(renewals, 1); assert.equal(writes, 2);
  } finally { await close(portal); await close(upstream); }
});
test('writable Cookie handoff reaches the same renderer response, and SSE reaches the client before stream completion', async () => {
  let finish;
  const upstream = createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('data: first\n\n'); finish = () => res.end('data: last\n\n'); });
  const base = await listen(upstream), portal = createPortal({ apiBaseUrl: base + '/api',
    renew: async headers => { headers.set('cookie', 'clientAccessToken=renewed'); return { requestHeaders: headers, setCookies: ['clientAccessToken=renewed; HttpOnly', 'clientRefreshToken=rotated; HttpOnly'] }; },
    render: (req, res) => { res.end(req.headers.cookie); },
  }), origin = await listen(portal);
  try {
    const page = await fetch(origin + '/_next/ignore', { headers: { Cookie: 'clientRefreshToken=old' } }); await page.text();
    const rendererOnly = createPortal({ apiBaseUrl: base + '/api', fetch: async () => Response.json({ code: 200, data: [] }), renew: async headers => {
      headers.set('cookie', 'clientAccessToken=renewed'); return { requestHeaders: headers, setCookies: ['clientAccessToken=renewed; HttpOnly', 'clientRefreshToken=rotated; HttpOnly'] };
    }, render: (req, res) => { res.end(req.headers.cookie); } });
    const rendererOrigin = await listen(rendererOnly);
    try {
      const response = await fetch(rendererOrigin + '/profile', { headers: { Cookie: 'clientRefreshToken=old' } });
      assert.equal(await response.text(), 'clientAccessToken=renewed'); assert.equal(response.headers.getSetCookie().length, 2);
    } finally { await close(rendererOnly); }
    const stream = await fetch(origin + '/api/events'), reader = stream.body.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: first\n\n');
    finish(); assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: last\n\n');
    await reader.cancel();
  } finally { finish?.(); await close(portal); await close(upstream); }
});

function upgradeHandshake(port, path, extraHeaders = '') {
  return new Promise((resolve, reject) => {
    const net = require('node:net');
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: Zml4dHVyZQ==\r\nSec-WebSocket-Version: 13\r\n${extraHeaders}\r\n`);
    });
    let buf = Buffer.alloc(0), settled = false;
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const idx = buf.indexOf('\r\n\r\n');
      if (idx !== -1 && !settled) { settled = true; resolve({ socket, head: buf.slice(0, idx + 4).toString(), rest: buf.slice(idx + 4) }); }
    });
    socket.on('error', reject);
  });
}

test('WebSocket upgrades tunnel to the site upstream and reach the embedded handler otherwise', async () => {
  const held = [];
  const upstream = createServer();
  upstream.on('upgrade', (req, socket, head) => {
    held.push(socket);
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-Fixture: upstream\r\n\r\n');
    if (head?.length) socket.write(head);
    socket.on('data', (chunk) => socket.write(Buffer.concat([Buffer.from('echo:'), chunk])));
  });
  const base = await listen(upstream);
  const portal = createPortal({ apiBaseUrl: base + '/api', siteUrl: base });
  const embedded = createPortal({ apiBaseUrl: base + '/api', upgrade: (req, socket) => { held.push(socket); socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-Fixture: embedded\r\n\r\n'); } });
  const origin = await listen(portal), embeddedOrigin = await listen(embedded);
  try {
    const tunnel = await upgradeHandshake(new URL(origin).port, '/_next/hmr?id=1');
    held.push(tunnel.socket);
    assert.match(tunnel.head, /101 Switching Protocols/); assert.match(tunnel.head, /x-fixture: upstream/i);
    const echoed = await new Promise((resolve) => { tunnel.socket.on('data', resolve); tunnel.socket.write('ping'); });
    assert.equal(echoed.toString(), 'echo:ping');
    const direct = await upgradeHandshake(new URL(embeddedOrigin).port, '/_next/hmr?id=2');
    held.push(direct.socket);
    assert.match(direct.head, /101 Switching Protocols/); assert.match(direct.head, /x-fixture: embedded/i);
  } finally {
    for (const socket of held) socket.destroy();
    await close(portal); await close(embedded); await close(upstream);
  }
});

test('Mapped-domain ingress preserves public cache headers with Vary: Host only on safe cacheable responses', async () => {
  const upstream = createServer((req, res) => {
    if (req.url === '/public-cdn') {
      res.writeHead(200, {
        'Cache-Control': 'public, max-age=600',
        'CDN-Cache-Control': 'public, max-age=3600',
        'Surrogate-Control': 'max-age=3600',
        Vary: 'Accept-Encoding',
      }).end('ok');
      return;
    }
    if (req.url === '/redirect-308') {
      res.writeHead(308, { Location: '/target', 'Cache-Control': 'public, max-age=60' }).end();
      return;
    }
    if (req.url === '/private-cdn') {
      res.writeHead(200, {
        'Cache-Control': 'private, max-age=600',
        'CDN-Cache-Control': 'public, max-age=3600',
        'Surrogate-Control': 'max-age=3600',
        'Cloudflare-CDN-Cache-Control': 'public, max-age=3600',
        'Fastly-Cache-Control': 'public, max-age=3600',
      }).end('private');
      return;
    }
    if (req.url === '/quoted-bypass') {
      res.writeHead(200, {
        'Cache-Control': 'no-cache="x-foo, public, x-bar", max-age=60',
        'Cloudflare-CDN-Cache-Control': 'public, max-age=3600',
      }).end('bypass');
      return;
    }
    if (req.url === '/public-param') {
      res.writeHead(200, {
        'Cache-Control': 'public=1, max-age=60',
        'CDN-Cache-Control': 'public, max-age=3600',
      }).end('param');
      return;
    }
    if (req.url === '/with-cookie') {
      res.writeHead(200, {
        'Cache-Control': 'public, max-age=600',
        'CDN-Cache-Control': 'public, max-age=3600',
        'Set-Cookie': 'a=1; Path=/',
      }).end('cookie');
      return;
    }
    if (req.url === '/missing') {
      res.writeHead(404, { 'Cache-Control': 'public, max-age=600', 'CDN-Cache-Control': 'public, max-age=3600' }).end('nope');
      return;
    }
    res.writeHead(200, { 'Cache-Control': 'public, max-age=600' }).end('ok');
  });
  const base = await listen(upstream);
  const portal = createPortal({
    apiBaseUrl: base + '/api',
    publicUrl: 'http://main.mosaic.test',
    multiDomain: true,
    routingSecret: 'mapped-cache-secret',
    render: (_req, res) => res.end('site'),
  });
  const origin = await listen(portal);
  const mappedHost = { Host: 'cached.mosaic.test' };
  try {
    const pub = await raw(origin + '/public-cdn', { headers: mappedHost });
    assert.equal(pub.status, 200);
    assert.equal(pub.headers['cache-control'], 'public, max-age=600');
    assert.equal(pub.headers['cdn-cache-control'], 'public, max-age=3600');
    assert.equal(pub.headers['surrogate-control'], 'max-age=3600');
    assert.equal(pub.headers.vary, 'Accept-Encoding, Host');

    const head = await raw(origin + '/public-cdn', { method: 'HEAD', headers: mappedHost });
    assert.equal(head.status, 200);
    assert.equal(head.headers['cache-control'], 'public, max-age=600');
    assert.equal(head.headers.vary, 'Accept-Encoding, Host');

    const redir = await raw(origin + '/redirect-308', { headers: mappedHost });
    assert.equal(redir.status, 308);
    assert.equal(redir.headers['cache-control'], 'public, max-age=60');
    assert.equal(redir.headers.vary, 'Host');

    for (const [path, method, expectedStatus] of [
      ['/private-cdn', 'GET', 200],
      ['/quoted-bypass', 'GET', 200],
      ['/public-param', 'GET', 200],
      ['/with-cookie', 'GET', 200],
      ['/missing', 'GET', 404],
      ['/public-cdn', 'POST', 200],
    ]) {
      const res = await raw(origin + path, { method, headers: mappedHost });
      assert.equal(res.status, expectedStatus, `${method} ${path}`);
      assert.equal(res.headers['cache-control'], 'private, no-store', `${method} ${path}`);
      assert.equal(res.headers['cdn-cache-control'], undefined, `${method} ${path}`);
      assert.equal(res.headers['surrogate-control'], undefined, `${method} ${path}`);
      assert.equal(res.headers['cloudflare-cdn-cache-control'], undefined, `${method} ${path}`);
      assert.equal(res.headers['fastly-cache-control'], undefined, `${method} ${path}`);
    }
  } finally {
    await close(portal);
    await close(upstream);
  }
});

test('Trusted proxy WebSocket upgrades normalize X-Forwarded-Proto wss/ws while HTTP requests still reject them', async () => {
  const seen = [];
  const upstream = createServer((_req, res) => res.writeHead(200).end('ok'));
  upstream.on('upgrade', (req, socket) => {
    seen.push({
      origin: req.headers['x-mosaic-portal-origin'],
      forwardedProto: req.headers['x-forwarded-proto'],
      url: req.url,
    });
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
  });
  const base = await listen(upstream);
  const portal = createPortal({
    apiBaseUrl: base + '/api',
    publicUrl: 'https://main.mosaic.test',
    multiDomain: true,
    trustProxy: true,
    routingSecret: 'ws-proto-secret',
    render: (_req, res) => res.end('site'),
  });
  const origin = await listen(portal);
  try {
    const httpInvalid = await raw(origin + '/', { headers: { Host: 'shop.mosaic.test', 'X-Forwarded-Proto': 'wss' } });
    assert.equal(httpInvalid.status, 400);

    const wsRes = await raw(origin + '/socket', {
      headers: {
        Host: 'shop.mosaic.test',
        'X-Forwarded-Proto': 'wss',
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
        Origin: 'https://shop.mosaic.test',
      },
    });
    assert.equal(wsRes.status, 403);
    assert.deepEqual(seen, [{ origin: 'https://shop.mosaic.test', forwardedProto: 'https', url: '/socket' }]);
  } finally {
    await close(portal);
    await close(upstream);
  }
});

test('Upgrade tunnel strips the external Origin (Next dev HMR rejects non-localhost origins)', async () => {
  const held = [];
  let seenOrigin = 'unset', seenForwardedHost;
  const upstream = createServer();
  upstream.on('upgrade', (req, socket) => {
    held.push(socket);
    seenOrigin = req.headers.origin; seenForwardedHost = req.headers['x-forwarded-host'];
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
  });
  const base = await listen(upstream);
  const portal = createPortal({ apiBaseUrl: base + '/api', siteUrl: base });
  const origin = await listen(portal);
  try {
    const handshake = await upgradeHandshake(new URL(origin).port, '/_next/hmr?id=3', 'Origin: http://127.0.0.1:8086\r\n');
    held.push(handshake.socket);
    assert.match(handshake.head, /101 Switching Protocols/);
    assert.equal(seenOrigin, undefined);
    assert.equal(seenForwardedHost, `127.0.0.1:${new URL(origin).port}`);
  } finally {
    for (const socket of held) socket.destroy();
    await close(portal); await close(upstream);
  }
});

test('Primary domain routes /_next and /favicon.ico to renderer and blocks private discovery and /_mosaic', async () => {
  const upstreamCalls = [];
  const siteCalls = [];
  const upstream = createServer((req, res) => {
    upstreamCalls.push(req.url);
    if (req.url === '/api/public/zone-routes') {
      return res.end(JSON.stringify({ code: 200, data: [{ key: 'wild', pathPattern: '/*' }] }));
    }
    res.end('zone:' + req.url);
  });
  const base = await listen(upstream);
  const portal = createPortal({
    apiBaseUrl: base + '/api',
    render(req, res) {
      siteCalls.push(req.url);
      res.end('renderer:' + req.url);
    },
  });
  const origin = await listen(portal);
  try {
    for (const target of ['/_next/static/app.js', '/_next', '/favicon.ico']) {
      const response = await raw(origin + target);
      assert.equal(response.status, 200);
      assert.equal(response.body.toString(), 'renderer:' + target);
    }
    for (const blocked of ['/.well-known/mosaic-manifest', '/_mosaic/mf/asset/browser/abc']) {
      assert.equal((await raw(origin + blocked)).status, 404, blocked);
    }
    assert.deepEqual(siteCalls, ['/_next/static/app.js', '/_next', '/favicon.ico']);
    assert.deepEqual(upstreamCalls, []);
  } finally {
    await close(portal);
    await close(upstream);
  }
});

test('the default renderer sees its published root on document and RSC requests', async () => {
  const app = createServer((req, res) => res.end(JSON.stringify(req.headers['x-mosaic-page-mount'] ?? null)));
  const base = await listen(app);
  const publicUrl = 'http://primary.test';
  const portal = createPortal({
    apiBaseUrl: base + '/api', publicUrl, siteUrl: base,
    fetch: async () => Response.json({ code: 200, data: [] }),
  });
  const origin = await listen(portal);
  try {
    const calls = await Promise.all(['document', 'empty'].map(destination => raw(origin + '/read', {
      headers: { 'sec-fetch-dest': destination, 'x-mosaic-page-mount': '{"kind":"site","origin":"http://other.test"}' },
    })));
    for (const { status, body } of calls) {
      assert.equal(status, 200);
      assert.deepEqual(JSON.parse(JSON.parse(body)), { kind: 'site', origin: publicUrl });
    }
  } finally { await close(portal); await close(app); }
});

test('Mapped application paths preserve browser credentials only to Core and return Core-approved cookies', async () => {
  const seen = [];
  const core = createServer((req, res) => {
    seen.push({
      path: req.url,
      origin: req.headers['x-mosaic-portal-origin'],
      host: req.headers['x-forwarded-host'],
      cookie: req.headers.cookie,
    });
    res.writeHead(200, {
      'Set-Cookie': ['app_session=rotated; HttpOnly; Secure; Path=/'],
      'Cache-Control': 'public, max-age=60',
    }).end('mapped');
  });
  const base = await listen(core);
  const portal = createPortal({
    apiBaseUrl: base + '/api',
    publicUrl: 'https://main.mosaic.test',
    multiDomain: true,
    trustProxy: true,
    routingSecret: 'mapped-test-secret',
    render: (_req, res) => res.end('primary'),
  });
  const origin = await listen(portal);
  const host = 'workspace.mosaic.test';
  const cookie = 'app_session=existing';
  try {
    for (const path of ['/auth/embed', '/api/profile?next=%2Fchat', '/profile', '/_next/static/app.js']) {
      const result = await raw(origin + path, { headers: {
        Host: host, Cookie: cookie, 'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'untrusted.test', 'X-Mosaic-Portal-Origin': 'https://untrusted.test',
      } });
      assert.equal(result.body.toString(), 'mapped');
      assert.deepEqual(seen.shift(), { path, origin: 'https://' + host, host, cookie });
      assert.deepEqual(result.headers['set-cookie'], ['app_session=rotated; HttpOnly; Secure; Path=/']);
      assert.equal(result.headers['cache-control'], 'private, no-store');
    }
  } finally {
    await close(portal);
    await close(core);
  }
});

test('only explicit center verification forwards the center cookie on session reads', async () => {
  const upstream = createServer((req, res) => res.end(req.headers.cookie || ''));
  const base = await listen(upstream);
  const portal = createPortal({ apiBaseUrl: base + '/api', render: (_req, res) => res.end('site') });
  const origin = await listen(portal);
  const headers = { cookie: 'clientAccessToken=access; __Host-mosaic-center=center; _mosaic_site_other=private' };
  try {
    const path = origin + '/api/auth/session';
    assert.equal((await raw(path + '?verifyCenter=1', { headers })).body.toString(),
      'clientAccessToken=access; __Host-mosaic-center=center');
    for (const suffix of ['', '?verifyCenter=0', '/other?verifyCenter=1']) {
      assert.equal((await raw(path + suffix, { headers })).body.toString(), 'clientAccessToken=access');
    }
  } finally {
    await close(portal);
    await close(upstream);
  }
});
