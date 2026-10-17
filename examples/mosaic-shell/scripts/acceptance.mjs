import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { serveNodeMf } from './serve-node-mf.mjs';

const root = resolve(import.meta.dirname, '../../..'), example = resolve(import.meta.dirname, '..');
const artifacts = resolve(example, 'artifacts');
await mkdir(artifacts, { recursive: true });
const requireRoot = createRequire(resolve(root, 'package.json'));
const requireExample = createRequire(resolve(example, 'package.json'));
const requireShell = createRequire(resolve(root, 'packages/shell/package.json'));
const { chromium } = requireRoot('playwright');
const results = [], requests = [], browserErrors = [];
const check = async (name, fn) => { await fn(); results.push({ name, passed: true }); console.log(`PASS ${name}`); };
const cleanEnvironment = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const core = fork(resolve(import.meta.dirname, 'isolated-core.cjs'), [], { cwd: resolve(root, 'packages/optimus-api'), env: cleanEnvironment, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
let logs = '', server, browser, mf, corePort;
core.stdout.on('data', data => { logs += data; }); core.stderr.on('data', data => { logs += data; });
async function freePort() {
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
async function api(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`http://127.0.0.1:${corePort}/api/${path}`, { method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const value = await response.json();
  assert.equal(response.ok, true, `Core ${method} ${path}: HTTP ${response.status}`);
  assert.equal(value.code, 200, `Core ${method} ${path}: business failure`); return value.data;
}
try {
  corePort = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Isolated Core startup timeout')), 90_000);
    core.on('message', message => { if (message.type === 'ready') { clearTimeout(timer); resolve(message.port); } else if (message.type === 'failure') { clearTimeout(timer); reject(new Error(message.error)); } });
    core.once('exit', code => { clearTimeout(timer); reject(new Error(`Isolated Core exited ${code}`)); });
  });
  const password = randomBytes(20).toString('hex');
  await api('setup/initialize', { method: 'POST', body: { account: 'admin', password, siteName: 'Shell acceptance' } });
  const login = await api('login', { method: 'POST', body: { account: 'admin', password, captchaId: 'isolated-shell', verifyCode: '1111' } });
  const token = login.accessToken.startsWith('Bearer ') ? login.accessToken : `Bearer ${login.accessToken}`;
  const entry = await api('system/i18n/entries', { method: 'POST', token, body: { namespace: 'shell-p1', key: 'greeting', translations: { 'en-US': 'Real platform message v1', 'zh-CN': '真实平台词条 v1' } } });
  mf = await serveNodeMf();
  const appPort = await freePort(), origin = `http://127.0.0.1:${appPort}`;
  server = spawn(process.execPath, [requireExample.resolve('next/dist/bin/next'), 'start', '-p', String(appPort), '-H', '127.0.0.1'], { cwd: example,
    env: { ...cleanEnvironment, NODE_ENV: 'production', MOSAIC_SHELL_PUBLIC_URL: origin, MOSAIC_SHELL_NODE_MF_ORIGIN: mf.origin, MOSAIC_SHELL_API_URL: `http://127.0.0.1:${corePort}/api`, MOSAIC_SHELL_NAMESPACE: 'shell-p1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', data => { logs += data; }); server.stderr.on('data', data => { logs += data; });
  let html;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (server.exitCode !== null) throw new Error('Next production host exited');
    try { const response = await fetch(origin, { signal: AbortSignal.timeout(10_000) }); if (response.ok) { html = await response.text(); break; } if (response.status >= 500) throw new Error('Next returned a server error after startup'); } catch (error) { if (String(error.message).includes('Next returned')) throw error; }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert(html, 'Next production page failed; inspect local acceptance log');
  await check('production Next original HTML contains actual Core translation through Node MF', async () => {
    assert(html.includes('Real platform message v1'));
    assert(!html.includes(mf.origin)); assert(!html.includes(`127.0.0.1:${corePort}`));
    assert(mf.requests.some(path => path.endsWith('/shell/remoteEntry.js')));
    assert(mf.requests.some(path => path.endsWith('/i18n/remoteEntry.js')));
    assert(mf.requests.some(path => /\/i18n\/.+\.js$/.test(path) && !path.endsWith('remoteEntry.js')));
    assert.equal((await fetch(origin + '/mf/shell/node/remoteEntry.js')).status, 404);
  });
  await check('arbitrary registry keys resolve Node producers; real storage MF is scoped and optional', async () => {
    const { createNodeModuleLoader } = requireShell('./dist/node');
    const { startShell } = requireShell('./dist/bootstrap');
    const loader = createNodeModuleLoader();
    const definition = (key, producer, expose) => ({ key, target: 'node', entry: `${mf.origin}/mf/${producer}/mf-manifest.json`, expose, enabled: true });
    const modules = {
      runtime: definition('unrelated-runtime-key', 'shell', './runtime'),
      http: definition('unrelated-http-key', 'shell', './http'),
      storage: definition('unrelated-kv-key', 'shell', './storage'),
      messages: definition('unrelated-domain-key', 'i18n', './sdk'),
    };
    const values = new Map();
    const storageArea = { get length() { return values.size; }, key: i => [...values.keys()][i] ?? null, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
    const configuration = { appId: 'node-alias-probe', target: 'node', shell: 'runtime', modules, bindings: { 'platform.http': 'http', 'platform.storage': 'storage', 'i18n.messages': 'messages' } };
    const make = () => startShell({ bootstrap: configuration, loader, host: { apiBaseUrl: `http://127.0.0.1:${corePort}/api`, storageArea } });
    const a = await make(), b = await make();
    try {
      assert.notEqual(await a.getSdk('i18n.messages'), await b.getSdk('i18n.messages'));
      const sdk = await a.getSdk('i18n.messages');
      assert.equal((await sdk.load('shell-p1', 'zh-CN')).greeting, '真实平台词条 v1');
      const kv = (await a.getSdk('platform.storage')).scope('preferences');
      kv.set('flag', false); kv.set('zero', 0); kv.set('empty', '');
      assert.deepEqual([kv.get('flag'), kv.get('zero'), kv.get('empty')], [false, 0, '']);
    } finally { await a.dispose(); await b.dispose(); }
    const invalid = { ...configuration, bindings: { 'i18n.messages': 'runtime' } };
    const rejected = await startShell({ bootstrap: invalid, loader, host: {} });
    try { await assert.rejects(rejected.getSdk('i18n.messages'), /must export createSdk/); }
    finally { await rejected.dispose(); }
  });
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  page.on('pageerror', error => browserErrors.push(error.message));
  page.on('console', message => { if (/hydration|hydrated/i.test(message.text()) && message.type() === 'error') browserErrors.push(message.text()); });
  await page.goto(origin);
  await page.getByRole('button', { name: 'English', exact: true }).waitFor();
  await check('CSR consumes real browser remoteEntry/chunks, with no Auth/storage requests', async () => {
    for (const key of ['shell', 'i18n']) {
      assert(requests.includes(`/mf/${key}/remoteEntry.js`));
      assert(requests.some(path => path.startsWith(`/mf/${key}/`) && path.endsWith('.js') && !path.endsWith('remoteEntry.js')));
    }
    assert(!requests.some(path => path.includes('/auth/') || path.includes('storage')));
    await page.getByRole('button', { name: '中文', exact: true }).click();
    await page.locator('#csr-message').filter({ hasText: '真实平台词条 v1' }).waitFor();
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await page.locator('#csr-message').filter({ hasText: 'Real platform message v1' }).waitFor();
    assert(requests.includes('/api/i18n/shell-p1'));
  });
  await check('authenticated management API update reaches later SSR and CSR clear-cache reads', async () => {
    await api(`system/i18n/entries/${entry.id}`, { method: 'PUT', token, body: { translations: { 'en-US': 'Real platform message v2', 'zh-CN': '真实平台词条 v2' } } });
    assert((await fetch(origin).then(response => response.text())).includes('Real platform message v2'));
    assert.equal(await page.locator('#csr-message').textContent(), 'Real platform message v1');
    await page.getByRole('button', { name: 'Clear cache and reload', exact: true }).click();
    await page.locator('#csr-message').filter({ hasText: 'Real platform message v2' }).waitFor();
  });
  await check('slow previous locale cannot overwrite current language', async () => {
    let release; const hold = new Promise(resolve => { release = resolve; });
    let arrived, finished; const started = new Promise(resolve => { arrived = resolve; });
    const handled = new Promise(resolve => { finished = resolve; });
    const pattern = '**/api/i18n/shell-p1?locale=zh-CN';
    await page.route(pattern, async route => { arrived(); await hold; await route.continue(); finished(); });
    await page.getByRole('button', { name: '中文', exact: true }).click();
    await started;
    await page.getByRole('button', { name: 'English', exact: true }).click();
    const response = page.waitForResponse(response => response.url().includes('/api/i18n/shell-p1?locale=zh-CN'));
    release(); await handled; await response; await page.unroute(pattern);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await page.locator('#csr-message').filter({ hasText: 'Real platform message v2' }).waitFor();
    assert.equal(await page.locator('#csr-locale').textContent(), 'en-US');
  });
  await check('API failure is visible, SSR remains, explicit recovery works', async () => {
    const pattern = '**/api/i18n/shell-p1*';
    await page.route(pattern, route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"msg":"Temporary failure"}' }));
    await page.getByRole('button', { name: 'Clear cache and reload', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Temporary failure' }).waitFor();
    assert.equal(await page.locator('#ssr-message').textContent(), 'Real platform message v1');
    await page.unroute(pattern);
    await page.getByRole('button', { name: 'Clear cache and reload', exact: true }).click();
    await page.locator('#csr-message').filter({ hasText: 'Real platform message v2' }).waitFor();
  });
  await check('MF manifest 503 is visible without erasing SSR; retry really loads recovered provider', async () => {
    const context = await browser.newContext();
    try {
      const transient = await context.newPage();
      const pattern = '**/mf/i18n/mf-manifest.json';
      await transient.route(pattern, route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
      await transient.goto(origin);
      await transient.getByRole('alert').filter({ hasText: 'MF manifest HTTP 503' }).waitFor();
      assert.equal(await transient.locator('#ssr-message').textContent(), 'Real platform message v2');
      await transient.unroute(pattern);
      await transient.getByRole('button', { name: 'Retry', exact: true }).click();
      await transient.getByRole('button', { name: 'English', exact: true }).waitFor();
      await transient.getByRole('button', { name: '中文', exact: true }).click();
      await transient.locator('#csr-message').filter({ hasText: '真实平台词条 v2' }).waitFor();
    } finally { await context.close(); }
  });
  await page.screenshot({ path: resolve(artifacts, 'desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await check('narrow viewport and hydration have no browser errors', async () => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(browserErrors, []);
    await page.screenshot({ path: resolve(artifacts, 'mobile.png'), fullPage: true });
  });
  await writeFile(resolve(artifacts, 'verification.json'), JSON.stringify({ date: new Date().toISOString(), results, limitations: ['P1 explicit config; management MF selection is P2', 'Real Core setup/admin/i18n with isolated test captcha; not production authentication acceptance', 'Not full site migration, Docker, or cloud provider validation'] }, null, 2));
  console.log(JSON.stringify({ passed: results.length, artifacts }));
} finally {
  // Do not store authentication responses, Cookie, passwords or tokens in artifacts.
  await writeFile(resolve(artifacts, 'runtime.log'), logs.replace(/[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]'), { mode: 0o600 });
  await browser?.close();
  if (server && server.exitCode === null) { server.kill('SIGTERM'); await once(server, 'exit'); }
  await mf?.close();
  if (core.exitCode === null) { core.kill('SIGTERM'); await once(core, 'exit'); }
  await rm(resolve(tmpdir(), `mosaic-admin-browser-log-${core.pid}`), { recursive: true, force: true });
}
