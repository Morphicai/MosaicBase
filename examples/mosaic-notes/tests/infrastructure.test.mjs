import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const identity = 'owned-infrastructure-test-identity';

async function startApp(t, apiBase = 'http://127.0.0.1:9/api') {
  const root = resolve(import.meta.dirname, '..');
  const directory = mkdtempSync(join(tmpdir(), 'mosaic-notes-test-'));
  const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  const child = fork(join(root, 'server.mjs'), [], { cwd: root, execArgv: [], env: {
    ...env, NODE_ENV: 'production', PORT: '0',
    MOSAIC_NOTES_API_URL: apiBase,
    MOSAIC_NOTES_IDENTITY_SECRET: identity,
    MOSAIC_NOTES_DATABASE_PATH: join(directory, 'application.sqlite'),
  }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) await new Promise(resolve => {
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      child.kill('SIGTERM');
    });
    rmSync(directory, { recursive: true, force: true });
  });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Owned application did not start')), 10000);
    child.once('message', message => { clearTimeout(timer); resolve(message.port); });
    child.once('exit', code => { clearTimeout(timer); reject(Error('Owned application exited: ' + code)); });
  });
  return 'http://127.0.0.1:' + port;
}

test('private installation rejects browser and Gateway requests while direct private installation remains idempotent', async t => {
  const endpoint = await startApp(t) + '/.well-known/mosaic-install';
  for (const headers of [{ Origin: 'https://browser.example' }, { 'X-Mosaic-Gateway-Context': 'gateway-fixture' }, { 'X-Mosaic-Gateway-Signature': 'signature-fixture' }]) {
    assert.equal((await fetch(endpoint, { method: 'POST', headers })).status, 403);
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(endpoint, { method: 'POST' });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).schemaVersion, 3);
  }
});

test('mapped Notes APIs use the site receipt and isolate users in the configured realm', async t => {
  const origin = 'https://notes.example.test';
  const center = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/api/internal/mf/registry') return response.writeHead(503).end();
    if (url.pathname === '/api/public/site-links') {
      const targets = JSON.parse(url.searchParams.get('targets'));
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify({ code: 200, data: targets.map(target =>
        target.kind === 'home' ? 'https://main.example.test/' : null) }));
    }
    assert.equal(url.pathname, '/api/auth/internal-site-session');
    assert.equal(request.method, 'POST');
    const body = [];
    for await (const chunk of request) body.push(chunk);
    const { ref } = JSON.parse(Buffer.concat(body));
    if (!['alice', 'bob'].includes(ref)) return response.writeHead(403).end();
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ code: 200, data: { origin, appKey: 'mosaic-notes', realmKey: 'default-client', userId: ref } }));
  });
  t.after(() => new Promise(resolve => center.close(resolve)));
  await new Promise(resolve => center.listen(0, '127.0.0.1', resolve));
  const app = await startApp(t, 'http://127.0.0.1:' + center.address().port + '/api');
  await fetch(app + '/.well-known/mosaic-install', { method: 'POST' });

  function access(method, path, ref, body, realmKey = 'default-client', plane = 'publicApi') {
    const context = Buffer.from(JSON.stringify({
      plane, scope: 'notes', audience: 'mosaic-notes', requestId: 'notes-test',
      issuedAt: Math.floor(Date.now() / 1000),
      ...(ref && { site: { origin, prefix: '/workspace', applicationKey: 'mosaic', appKey: 'mosaic-notes',
        clientId: 'notes-client', version: 1, ref, method, path, realmKey } }),
    })).toString('base64url');
    const headers = {
      'x-mosaic-gateway-context': context,
      'x-mosaic-gateway-signature': createHmac('sha256', identity).update(context).digest('base64url'),
      'x-mosaic-portal-origin': origin, 'x-forwarded-host': 'notes.example.test', 'x-forwarded-proto': 'https',
      Origin: origin, 'Content-Type': 'application/json',
    };
    return fetch(app + path, { method, headers, body: JSON.stringify(body) });
  }

  const created = await access('POST', '/public/mine', 'alice', { title: 'Private title', body: 'Private body' });
  assert.equal(created.status, 201);
  const { item } = await created.json();
  const path = '/public/mine/' + item.id;
  assert.equal((await access('GET', path, 'alice')).status, 200);
  assert.equal((await access('GET', path, 'bob')).status, 404);
  assert.equal((await access('GET', path)).status, 401);
  assert.equal((await access('GET', path, 'missing')).status, 401);
  assert.equal((await access('GET', path, 'alice', undefined, 'other-realm')).status, 401);

  const page = await access('GET', '/', undefined, undefined, 'default-client', 'page');
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /href="https:\/\/main.example.test\/"/);
  assert.doesNotMatch(html, /href="[^"]*(?:\/docs|\/mine)/);
  const privatePage = await access('GET', '/mine', undefined, undefined, 'default-client', 'page');
  assert.equal(privatePage.status, 404);
  assert.equal(privatePage.headers.get('location'), null);
});
