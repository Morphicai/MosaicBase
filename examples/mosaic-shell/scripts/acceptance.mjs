import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { serveNodeMf } from './serve-node-mf.mjs';

const root = resolve(import.meta.dirname, '../../..'), example = resolve(import.meta.dirname, '..');
const artifacts = resolve(example, 'artifacts');
await mkdir(artifacts, { recursive: true });
const requireRoot = createRequire(resolve(root, 'package.json'));
const requireExample = createRequire(resolve(example, 'package.json'));
const requireShell = createRequire(resolve(root, 'packages/shell/package.json'));
const requireServerSdk = createRequire(resolve(root, 'packages/server-sdk/package.json'));
const requireAdmin = createRequire(resolve(root, 'packages/mosaic-admin/package.json'));
const requireCore = createRequire(resolve(root, 'packages/optimus-api/package.json'));
const { chromium } = requireRoot('playwright');
const results = [], requests = [], browserErrors = [];
const check = async (name, fn) => { await fn(); results.push({ name, passed: true }); console.log(`PASS ${name}`); };
const cleanEnvironment = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const core = fork(resolve(import.meta.dirname, 'isolated-core.cjs'), [], { cwd: resolve(root, 'packages/optimus-api'), env: cleanEnvironment, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
let logs = '', server, adminServer, browser, mf, corePort;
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
function command(action, extra = {}) {
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { core.off('message', listener); reject(new Error('Isolated Core command timeout')); }, 10_000);
    function listener(message) { if (message.id === id) { clearTimeout(timer); core.off('message', listener); message.ok ? resolve(message.data) : reject(new Error(message.error)); } }
    core.on('message', listener); core.send({ id, action, ...extra });
  });
}
async function denied(path, { status, method = 'GET', body, token } = {}) {
  const response = await fetch(`http://127.0.0.1:${corePort}/api/${path}`, { method, headers: { ...(token ? { Authorization: token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal(response.status, status, `${method} ${path}`);
}
try {
  corePort = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Isolated Core startup timeout')), 90_000);
    core.on('message', message => { if (message.type === 'ready') { clearTimeout(timer); resolve(message.port); } else if (message.type === 'failure') { clearTimeout(timer); reject(new Error(message.error)); } });
    core.once('exit', code => { clearTimeout(timer); reject(new Error(`Isolated Core exited ${code}`)); });
  });
  const password = randomBytes(20).toString('hex');
  await api('setup/initialize', { method: 'POST', body: { account: 'admin', password, siteName: 'Shell acceptance' } });
  const login = await api('login', { method: 'POST', body: { account: 'admin', password,  } });
  const token = login.accessToken.startsWith('Bearer ') ? login.accessToken : `Bearer ${login.accessToken}`;
  const entry = await api('system/i18n/entries', { method: 'POST', token, body: { namespace: 'shell-p1', key: 'greeting', translations: { 'en-US': 'Real platform message v1', 'zh-CN': '真实平台词条 v1' } } });
  mf = await serveNodeMf();
  const appPort = await freePort(), origin = `http://127.0.0.1:${appPort}`;
  const originalHash = createHash('sha256').update(await readFile(resolve(root, 'packages/shell/dist/mf/browser/remoteEntry.js'))).digest('hex');
  let ownerConfiguration = await api('system/services', { method: 'POST', token, body: { key: 'shell-example', name: 'Shell example owner', baseUrl: origin, entryType: 'none', grants: ['shell-config:read'], enabled: true } });
  await api('system/services', { method: 'POST', token, body: { key: 'shell-other', name: 'Other app owner', baseUrl: origin, entryType: 'none', grants: ['shell-config:read'], enabled: true } });
  for (const target of ['browser', 'node']) for (const [key, producer, expose] of [['shell', 'shell', './runtime'], ['http', 'shell', './http'], ['i18n', 'i18n', './sdk'], ['custom', 'custom', './sdk']]) {
    await api('system/federation/modules', { method: 'POST', token, body: { key: `${key}-${target}`, name: `${key} ${target}`, target, entry: `${target === 'browser' ? origin : mf.origin}/mf/${producer}/mf-manifest.json`, expose, enabled: true } });
  }
  const selections = target => ({ shell: `shell-${target}`, bindings: { 'platform.http': `http-${target}`, 'i18n.messages': `i18n-${target}` } });
  const application = { expectedRevision: 0, appId: 'shell-example', name: 'Shell acceptance app', enabled: true, ownerServiceKey: 'shell-example', browser: selections('browser'), node: selections('node') };
  await api('system/federation/applications/shell-example', { method: 'PUT', token, body: application });
  await api('system/federation/applications/other-app', { method: 'PUT', token, body: { ...application, appId: 'other-app', ownerServiceKey: 'shell-other' } });
  const identity = await command('service-identity', { serviceKey: 'shell-example' });
  const serverEnvironment = { ...cleanEnvironment, NODE_ENV: 'production', MOSAIC_SHELL_API_URL: `http://127.0.0.1:${corePort}/api`, MOSAIC_SHELL_NAMESPACE: 'shell-p1', MOSAIC_SHELL_APP_ID: 'shell-example', MOSAIC_SHELL_SERVICE_KEY: 'shell-example', MOSAIC_SHELL_SERVICE_IDENTITY_SECRET: identity.secret };
  server = spawn(process.execPath, [requireExample.resolve('next/dist/bin/next'), 'start', '-p', String(appPort), '-H', '127.0.0.1'], { cwd: example,
    env: serverEnvironment, stdio: ['ignore', 'pipe', 'pipe'] });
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
    await api(`system/i18n/entries/${entry.id}`, { method: 'PUT', token, body: { expectedRevision: entry.rowRevision, translations: { 'en-US': 'Real platform message v2', 'zh-CN': '真实平台词条 v2' } } });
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
  await check('MF admin and Node bootstrap enforce anonymous/owner/grant boundaries', async () => {
    await denied('system/federation/modules', { status: 401 });
    await denied('internal/shell/shell-example/bootstrap', { status: 401, token });
    const { OptimusServerSdk } = requireServerSdk('./dist/index');
    const owner = new OptimusServerSdk({ baseUrl: serverEnvironment.MOSAIC_SHELL_API_URL, serviceKey: 'shell-example', serviceIdentitySecret: identity.secret });
    await denied('internal/shell/other-app/bootstrap', { status: 403, token: `Bearer ${owner.getServiceToken()}` });
    const config = await api('internal/shell/shell-example/bootstrap', { token: `Bearer ${owner.getServiceToken()}` });
    assert(Object.values(config.node.modules).every(module => module.target === 'node'));
    const publicConfig = await api('public/shell/shell-example/bootstrap');
    assert(Object.values(publicConfig.modules).every(module => module.target === 'browser'));
    assert(!JSON.stringify(publicConfig).includes(mf.origin)); assert(!JSON.stringify(publicConfig).includes(identity.secret));
    ownerConfiguration = await api('system/services/shell-example', { method: 'PUT', token, body: { expectedServiceId: ownerConfiguration.id, expectedRevision: ownerConfiguration.configurationRevision, name: 'Shell example owner', baseUrl: origin, entryType: 'none', grants: [], enabled: true } });
    await denied('internal/shell/shell-example/bootstrap', { status: 403, token: `Bearer ${owner.getServiceToken()}` });
    ownerConfiguration = await api('system/services/shell-example', { method: 'PUT', token, body: { expectedServiceId: ownerConfiguration.id, expectedRevision: ownerConfiguration.configurationRevision, name: 'Shell example owner', baseUrl: origin, entryType: 'none', grants: ['shell-config:read'], enabled: true } });
  });
  const adminPort = await freePort(), adminOrigin = `http://127.0.0.1:${adminPort}`;
  adminServer = spawn(process.execPath, [requireAdmin.resolve('next/dist/bin/next'), 'start', '-p', String(adminPort), '-H', '127.0.0.1'], {
    cwd: resolve(root, 'packages/mosaic-admin'), env: { ...cleanEnvironment, NODE_ENV: 'production', MOSAIC_ADMIN_OUTPUT_DIR: '.next/federation-p2', MOSAIC_ADMIN_PUBLIC_URL: adminOrigin, MOSAIC_API_URL: serverEnvironment.MOSAIC_SHELL_API_URL }, stdio: ['ignore', 'pipe', 'pipe'] });
  adminServer.stdout.on('data', data => { logs += data; }); adminServer.stderr.on('data', data => { logs += data; });
  for (let attempt = 0; attempt < 60; attempt++) {
    try { if ((await fetch(adminOrigin + '/login', { signal: AbortSignal.timeout(2000) })).ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const adminContext = await browser.newContext();
  await adminContext.addCookies([{ name: 'mosaic_admin_session', value: token.replace(/^Bearer /, ''), url: adminOrigin, httpOnly: true }, { name: 'mosaic_admin_locale', value: 'en-US', url: adminOrigin }]);
  const adminPage = await adminContext.newPage();
  await adminPage.goto(adminOrigin + '/services');
  await adminPage.getByRole('tab', { name: 'MF & applications', exact: true }).click();
  await adminPage.getByTestId('mf-app-shell-example').waitFor();
  await check('admin registers a new MF, preserves failed input, and binds browser/Node choices', async () => {
    await adminPage.getByRole('button', { name: 'Register MF module', exact: true }).click();
    const dialog = adminPage.getByRole('dialog');
    await dialog.getByLabel('Key', { exact: true }).fill('extra-node');
    await dialog.getByLabel('Name', { exact: true }).fill('Extra capability');
    await dialog.getByRole('combobox', { name: 'Runtime', exact: true }).click(); await adminPage.getByRole('option', { name: 'Node', exact: true }).click();
    await dialog.getByLabel('Manifest URL', { exact: true }).fill(`${mf.origin}/mf/custom/mf-manifest.json`);
    await dialog.getByLabel('Export', { exact: true }).fill('./extra');
    await adminPage.route('**/api/federation/modules', route => route.abort(), { times: 1 });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await dialog.getByRole('alert').waitFor();
    assert.equal(await dialog.getByLabel('Key', { exact: true }).inputValue(), 'extra-node');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await adminPage.getByTestId('mf-extra-node').waitFor();
    await adminPage.getByTestId('mf-app-shell-example').getByRole('button', { name: 'Edit', exact: true }).click();
    await dialog.locator('#browser-module-1').click(); await adminPage.getByRole('option', { name: /custom browser/ }).click();
    await dialog.locator('#node-module-1').click(); await adminPage.getByRole('option', { name: /custom node/ }).click();
    await dialog.getByRole('button', { name: 'node · Add capability', exact: true }).click();
    await dialog.locator('#node-cap-2').fill('business.extra');
    await dialog.locator('#node-module-2').click(); await adminPage.getByRole('option', { name: /Extra capability/ }).click();
    let releaseSave, startedSave, completedSave, writes = 0;
    const holdSave = new Promise(resolve => { releaseSave = resolve; });
    const saving = new Promise(resolve => { startedSave = resolve; });
    const handledSave = new Promise(resolve => { completedSave = resolve; });
    const savePattern = '**/api/federation/applications/shell-example';
    await adminPage.route(savePattern, async route => { writes++; startedSave(); await holdSave; await route.continue(); completedSave(); });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click(); await saving;
    assert.equal(await dialog.locator('#mf-app-name').isDisabled(), true);
    await adminPage.keyboard.press('Escape'); assert.equal(await dialog.isVisible(), true);
    releaseSave(); await handledSave; await adminPage.unroute(savePattern);
    await dialog.waitFor({ state: 'hidden' }); assert.equal(writes, 1);
    const saved = await api('system/federation/applications/shell-example', { token });
    assert.equal(saved.browser.bindings['i18n.messages'], 'custom-browser');
    assert.equal(saved.node.bindings['business.extra'], 'extra-node');
  });
  await check('save does not hot-swap; browser restart uses custom provider, Node needs host restart', async () => {
    assert.equal(await page.locator('#csr-message').textContent(), 'Real platform message v2');
    assert((await fetch(origin).then(r => r.text())).includes('id="ssr-message" class="message">Real platform message v2'));
    await page.getByRole('button', { name: 'Restart application', exact: true }).click();
    await page.getByRole('button', { name: 'English', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Clear cache and reload', exact: true }).click();
    await page.locator('#csr-message').filter({ hasText: 'Custom · Real platform message v2' }).waitFor();
    assert.equal(createHash('sha256').update(await readFile(resolve(root, 'packages/shell/dist/mf/browser/remoteEntry.js'))).digest('hex'), originalHash);
    server.kill('SIGTERM'); await once(server, 'exit');
    server = spawn(process.execPath, [requireExample.resolve('next/dist/bin/next'), 'start', '-p', String(appPort), '-H', '127.0.0.1'], { cwd: example, env: serverEnvironment, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', data => { logs += data; }); server.stderr.on('data', data => { logs += data; });
    let next;
    for (let attempt = 0; attempt < 60; attempt++) { try { const r = await fetch(origin); if (r.ok) { next = await r.text(); break; } } catch {} await new Promise(resolve => setTimeout(resolve, 200)); }
    assert(next.includes('Custom · Real platform message v2'));
    const { OptimusServerSdk } = requireServerSdk('./dist/index');
    const sdk = new OptimusServerSdk({ baseUrl: serverEnvironment.MOSAIC_SHELL_API_URL, serviceKey: 'shell-example', serviceIdentitySecret: identity.secret });
    const selected = await api('internal/shell/shell-example/bootstrap', { token: `Bearer ${sdk.getServiceToken()}` });
    const shell = await requireShell('./dist/bootstrap').startShell({ bootstrap: selected.node, loader: requireShell('./dist/node').createNodeModuleLoader(), host: { apiBaseUrl: serverEnvironment.MOSAIC_SHELL_API_URL } });
    try { assert.equal((await shell.getSdk('business.extra')).describe(), 'Extra capability for shell-example'); } finally { await shell.dispose(); }
  });
  await check('referenced deletion and invalid mapping reject; two applications stay isolated', async () => {
    const referencedModule = await api('system/federation/modules/custom-browser', { token });
    await denied('system/federation/modules/custom-browser', { method: 'DELETE', token, status: 409, body: {expectedRevision:referencedModule.rowRevision} });
    const {rowRevision: savedRevision,...saved} = await api('system/federation/applications/shell-example', { token });
    await denied('system/federation/applications/shell-example', { method: 'PUT', token, status: 400, body: { ...saved, expectedRevision:savedRevision, browser: { ...saved.browser, shell: 'shell-node' } } });
    assert.equal((await api('system/federation/applications/shell-example', { token })).browser.shell, 'shell-browser');
    assert.equal((await api('public/shell/other-app/bootstrap')).bindings['i18n.messages'], 'i18n-browser');
    const otherIdentity = await command('service-identity', { serviceKey: 'shell-other' });
    const { OptimusServerSdk } = requireServerSdk('./dist/index');
    const otherOwner = new OptimusServerSdk({ baseUrl: serverEnvironment.MOSAIC_SHELL_API_URL, serviceKey: 'shell-other', serviceIdentitySecret: otherIdentity.secret });
    const otherConfig = await api('internal/shell/other-app/bootstrap', { token: `Bearer ${otherOwner.getServiceToken()}` });
    const otherShell = await requireShell('./dist/bootstrap').startShell({ bootstrap: otherConfig.node, loader: requireShell('./dist/node').createNodeModuleLoader(), host: { apiBaseUrl: serverEnvironment.MOSAIC_SHELL_API_URL } });
    try { assert.equal((await (await otherShell.getSdk('i18n.messages')).load('shell-p1', 'en-US')).greeting, 'Real platform message v2'); }
    finally { await otherShell.dispose(); }
    await adminPage.getByTestId('mf-custom-browser').getByRole('button', { name: 'Delete', exact: true }).click();
    await adminPage.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await adminPage.getByRole('dialog').getByRole('alert').filter({ hasText: 'referenced' }).waitFor();
    await adminPage.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
    await adminPage.evaluate(() => window.scrollTo(0, 0));
    await adminPage.screenshot({ path: resolve(artifacts, 'admin-federation.png'), fullPage: true });
  });
  await check('read-only operator sees configuration but cannot write through Core or admin BFF', async () => {
    const fixture = await command('prepare');
    await command('permissions', { perms: ['platform:service:read'] });
    const login = await api('login', { method: 'POST', body: { account: fixture.editorAccount, password: requireCore('./dist/src/shared/testing/credentials').TEST_ADMIN_PASSWORD,  } });
    const readerToken = login.accessToken.replace(/^Bearer /, '');
    await denied('system/federation/modules', { method: 'POST', token: `Bearer ${readerToken}`, status: 403, body: { key: 'forbidden' } });
    const context = await browser.newContext();
    try {
      await context.addCookies([{ name: 'mosaic_admin_session', value: readerToken, url: adminOrigin, httpOnly: true }, { name: 'mosaic_admin_locale', value: 'en-US', url: adminOrigin }]);
      const reader = await context.newPage(); await reader.goto(adminOrigin + '/services');
      await reader.getByRole('tab', { name: 'MF & applications', exact: true }).click();
      await reader.getByTestId('mf-app-shell-example').waitFor();
      assert.equal(await reader.getByRole('button', { name: 'Register MF module', exact: true }).count(), 0);
      assert.equal(await reader.getByRole('button', { name: 'Add application', exact: true }).count(), 0);
      assert.equal(await reader.getByTestId('mf-custom-browser').getByRole('button').count(), 0);
      const response = await reader.request.post(adminOrigin + '/api/federation/modules', { headers: { Origin: adminOrigin }, data: { key: 'forbidden' } });
      assert.equal(response.status(), 403);
    } finally { await context.close(); }
  });
  await check('disabled and invalid exports fail explicitly, then manual configuration recovery works', async () => {
    const {rowRevision:moduleRevision,...module} = await api('system/federation/modules/custom-browser', { token });
    const row = adminPage.getByTestId('mf-custom-browser');
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = adminPage.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: 'Enabled', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Restart application', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'disabled' }).waitFor();
    await api('system/federation/modules/custom-browser', { method: 'PUT', token, body: { ...module, expectedRevision:moduleRevision+1, expose: './not-found' } });
    await page.reload(); // SSR still uses the healthy host startup selection.
    await page.getByRole('button', { name: 'Restart application', exact: true }).click();
    await page.getByRole('alert').waitFor();
    assert((await page.locator('#ssr-message').textContent()).includes('Custom ·'));
    await api('system/federation/modules/custom-browser', { method: 'PUT', token, body: {...module,expectedRevision:moduleRevision+2} });
    await page.reload(); await page.getByRole('button', { name: 'English', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Restart application', exact: true }).click();
    await page.getByRole('button', { name: 'Clear cache and reload', exact: true }).click();
    await page.locator('#csr-message').filter({ hasText: 'Custom · Real platform message v2' }).waitFor();
    const {rowRevision:currentRevision,...current} = await api('system/federation/applications/shell-example', { token });
    await api('system/federation/applications/shell-example', { method: 'PUT', token, body: { ...current, expectedRevision:currentRevision, enabled: false } });
    await denied('public/shell/shell-example/bootstrap', { status: 404 });
    await api('system/federation/applications/shell-example', { method: 'PUT', token, body: {...current,expectedRevision:currentRevision+1} });
    ownerConfiguration = await api('system/services/shell-example', { method: 'PUT', token, body: { expectedServiceId: ownerConfiguration.id, expectedRevision: ownerConfiguration.configurationRevision, name: 'Shell example owner', baseUrl: origin, entryType: 'none', grants: ['shell-config:read'], enabled: false } });
    await denied('public/shell/shell-example/bootstrap', { status: 404 });
    ownerConfiguration = await api('system/services/shell-example', { method: 'PUT', token, body: { expectedServiceId: ownerConfiguration.id, expectedRevision: ownerConfiguration.configurationRevision, name: 'Shell example owner', baseUrl: origin, entryType: 'none', grants: ['shell-config:read'], enabled: true } });
  });
  await check('Core restart preserves modules, selections, and current public/private projections', async () => {
    const before = await api('system/federation/applications/shell-example', { token });
    await command('restart');
    const after = await api('system/federation/applications/shell-example', { token });
    assert.deepEqual(after, before);
    assert.equal((await api('public/shell/shell-example/bootstrap')).bindings['i18n.messages'], 'custom-browser');
    assert.equal((await api('system/federation/modules/extra-node', { token })).expose, './extra');
    assert((await fetch(origin).then(r => r.text())).includes('Custom · Real platform message v2'));
  });
  await check('admin narrow layout stays within viewport; Chinese interface and controls are available', async () => {
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await adminPage.evaluate(() => window.scrollTo(0, 0));
    await adminPage.screenshot({ path: resolve(artifacts, 'admin-federation-mobile.png'), fullPage: true });
    const overflow = await adminPage.evaluate(() => [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1 && el.getBoundingClientRect().width > 0).slice(0, 10).map(el => ({ tag: el.tagName, cls: el.className, right: el.getBoundingClientRect().right })));
    assert.equal(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, JSON.stringify(overflow));
    await adminContext.addCookies([{ name: 'mosaic_admin_locale', value: 'zh-CN', url: adminOrigin }]);
    await adminPage.reload(); await adminPage.getByRole('tab', { name: 'MF 与应用', exact: true }).click();
    await adminPage.getByRole('button', { name: '登记 MF 模块', exact: true }).waitFor();
    await adminPage.getByTestId('mf-app-shell-example').waitFor();
  });
  await adminContext.close();
  await page.screenshot({ path: resolve(artifacts, 'desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await check('narrow viewport and hydration have no browser errors', async () => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(browserErrors, []);
    await page.screenshot({ path: resolve(artifacts, 'mobile.png'), fullPage: true });
  });
  await writeFile(resolve(artifacts, 'verification.json'), JSON.stringify({ date: new Date().toISOString(), results, limitations: ['Real Core setup/admin/i18n with isolated test captcha; not production authentication acceptance', 'Not full site migration, production Docker composition, or cloud provider validation'] }, null, 2));
  console.log(JSON.stringify({ passed: results.length, artifacts }));
} finally {
  // Do not store authentication responses, Cookie, passwords or tokens in artifacts.
  await writeFile(resolve(artifacts, 'runtime.log'), logs.replace(/[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]'), { mode: 0o600 });
  await browser?.close();
  if (server && server.exitCode === null) { server.kill('SIGTERM'); await once(server, 'exit'); }
  if (adminServer && adminServer.exitCode === null) { adminServer.kill('SIGTERM'); await once(adminServer, 'exit'); }
  await mf?.close();
  if (core.exitCode === null) { core.kill('SIGTERM'); await once(core, 'exit'); }
  await rm(resolve(tmpdir(), `mosaic-admin-browser-log-${core.pid}`), { recursive: true, force: true });
}
