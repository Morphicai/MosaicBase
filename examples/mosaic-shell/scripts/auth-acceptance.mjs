import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { serveNodeMf } from './serve-node-mf.mjs';

const root = resolve(import.meta.dirname, '../../..'), example = resolve(import.meta.dirname, '..');
const artifacts = resolve(example, 'artifacts/auth-p3'); await mkdir(artifacts, { recursive: true });
const requireRoot = createRequire(resolve(root, 'package.json'));
const requireExample = createRequire(resolve(example, 'package.json'));
const { chromium } = requireRoot('playwright');
const cleanEnvironment = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const mf = await serveNodeMf();
const proofKey = randomBytes(32).toString('hex');
const deployedProviders = JSON.stringify([{ providerKind: 'mf-fixture', driverKey: 'mf-fixture', entry: mf.origin + '/mf/auth-test-provider/mf-manifest.json', expose: './provider' }]);
const core = fork(resolve(import.meta.dirname, 'isolated-core.cjs'), [], { cwd: resolve(root, 'packages/optimus-api'), env: { ...cleanEnvironment, MOSAIC_AUTH_PROVIDER_MF: deployedProviders, MOSAIC_TEST_AUTH_PROOF_KEY: proofKey }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
let logs = '', corePort, server, browser;
core.stdout.on('data', data => { logs += data; }); core.stderr.on('data', data => { logs += data; });
const checks = [], errors = [];
async function check(name, fn) { await fn(); checks.push({ name, passed: true }); console.log(`PASS ${name}`); }
function command(action, extra = {}) {
  const id = randomUUID(); return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { core.off('message', listener); reject(new Error('Core command timed out')); }, 10000);
    function listener(message) { if (message.id === id) { clearTimeout(timer); core.off('message', listener); message.ok ? resolve(message.data) : reject(new Error(message.error)); } }
    core.on('message', listener); core.send({ id, action, ...extra });
  });
}
async function api(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`http://127.0.0.1:${corePort}/api/${path}`, { method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const value = await response.json(); assert.equal(response.ok && value.code === 200, true, `${method} ${path} rejected: HTTP ${response.status}, code ${String(value.code)}, ${String(value.message || value.msg)}`); return value.data;
}
try {
  corePort = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Core startup timed out')), 90000);
    core.on('message', message => { if (message.type === 'ready') { clearTimeout(timer); resolve(message.port); } else if (message.type === 'failure') { clearTimeout(timer); reject(new Error(message.error)); } });
    core.once('exit', () => { clearTimeout(timer); reject(new Error('Core exited')); });
  });
  const password = randomBytes(20).toString('hex');
  await api('setup/initialize', { method: 'POST', body: { account: 'admin', password, siteName: 'Shell Auth isolated acceptance' } });
  const login = await api('login', { method: 'POST', body: { account: 'admin', password, captchaId: 'isolated-shell-auth', verifyCode: '1111' } });
  const token = login.accessToken.startsWith('Bearer ') ? login.accessToken : `Bearer ${login.accessToken}`;
  const source = await api('auth/onboarding/sources', { method: 'POST', token, body: { providerKind: 'username-password', displayName: 'Shell local auth', values: { allowUsername: true, allowEmail: false, allowPhone: false, registrationEnabled: true, minimumPasswordLength: 10, maximumPasswordLength: 128 } } });
  const connectionKey = source.sourceKey;
  await api(`auth/control/connections/${connectionKey}/status`, { method: 'POST', token, body: { enabled: true } });
  await api('auth/control/realms/default-client/connections', { method: 'POST', token, body: { connectionId: String(source.source.connectionId), enabled: true, isDefault: true } });
  assert((await api('auth/realms/default-client/public-config')).methods.some(method => method.connectionKey === connectionKey));
  await api('system/i18n/entries', { method: 'POST', token, body: { namespace: 'shell-auth', key: 'greeting', translations: { 'en-US': 'Public page without identity', 'zh-CN': '无身份公开页面' } } });
  const portProbe = createServer(); await new Promise(resolve => portProbe.listen(0, '127.0.0.1', resolve));
  const appPort = portProbe.address().port; await new Promise(resolve => portProbe.close(resolve));
  const origin = `http://127.0.0.1:${appPort}`;
  await api('system/services', { method: 'POST', token, body: { key: 'shell-auth', name: 'Auth example owner', baseUrl: origin, entryType: 'none', grants: ['shell-config:read'], enabled: true } });
  for (const target of ['browser', 'node']) for (const [key, producer, expose] of [
    ['shell', 'shell', './runtime'], ['http', 'shell', './http'], ['storage', 'shell', './storage'], ['i18n', 'i18n', './sdk'], ['auth', 'auth', './sdk'],
  ]) await api('system/federation/modules', { method: 'POST', token, body: { key: `${key}-${target}`, name: `${key} ${target}`, target, entry: `${target === 'browser' ? origin : mf.origin}/mf/${producer}/mf-manifest.json`, expose, enabled: true } });
  const selection = target => ({ shell: `shell-${target}`, bindings: { 'platform.http': `http-${target}`, 'i18n.messages': `i18n-${target}`, 'auth.client': `auth-${target}`, ...(target === 'browser' ? { 'platform.storage': 'storage-browser' } : {}) } });
  await api('system/federation/applications/shell-auth', { method: 'PUT', token, body: { appId: 'shell-auth', name: 'Auth application', ownerServiceKey: 'shell-auth', enabled: true, browser: selection('browser'), node: selection('node') } });
  const identity = await command('service-identity', { serviceKey: 'shell-auth' });
  server = spawn(process.execPath, [requireExample.resolve('next/dist/bin/next'), 'start', '-p', String(appPort), '-H', '127.0.0.1'], { cwd: example,
    env: { ...cleanEnvironment, NODE_ENV: 'production', MOSAIC_SHELL_API_URL: `http://127.0.0.1:${corePort}/api`, MOSAIC_SHELL_NAMESPACE: 'shell-auth', MOSAIC_SHELL_APP_ID: 'shell-auth', MOSAIC_SHELL_SERVICE_KEY: 'shell-auth', MOSAIC_SHELL_SERVICE_IDENTITY_SECRET: identity.secret }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', data => { logs += data; }); server.stderr.on('data', data => { logs += data; });
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw new Error('Next exited');
    try { const response = await fetch(origin, { signal: AbortSignal.timeout(5000) }); if (response.ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  browser = await chromium.launch();
  const a = await browser.newContext(), b = await browser.newContext(), anonymous = await browser.newContext();
  for (const context of [a, b, anonymous]) context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  await check('public SSR/CSR with Auth mapped makes no Auth request and exposes no Node entry', async () => {
    const page = await anonymous.newPage(), requests = [];
    page.on('request', request => requests.push(new URL(request.url()).pathname));
    const response = await page.goto(origin); const html = await response.text();
    await page.getByRole('button', { name: 'English', exact: true }).waitFor();
    assert(html.includes('Public page without identity')); assert(!requests.some(path => path.includes('/auth/')));
    assert(!html.includes(mf.origin)); await page.close();
  });
  const userPassword = randomBytes(20).toString('hex');
  const users = [];
  for (const [context, username] of [[a, 'shell_user_a'], [b, 'shell_user_b']]) {
    const response = await context.request.post(origin + `/api/auth/realms/default-client/connections/${connectionKey}/register`, {
      headers: { Origin: origin }, data: { username, password: userPassword },
    });
    const body = await response.json(); assert.equal(body.code, 200, JSON.stringify(body)); users.push(body.data.user.userId);
  }
  assert.notEqual(users[0], users[1]);
  const pageA = await a.newPage(), pageA2 = await a.newPage(), pageB = await b.newPage(), pageAnon = await anonymous.newPage();
  await check('real browser/Node Auth MF returns isolated A/B/anonymous identities', async () => {
    await Promise.all([pageA.goto(origin + '/auth'), pageA2.goto(origin + '/auth'), pageB.goto(origin + '/auth'), pageAnon.goto(origin + '/auth')]);
    for (const [page, user] of [[pageA, users[0]], [pageA2, users[0]], [pageB, users[1]], [pageAnon, 'anonymous']]) {
      await page.locator('#csr-user').filter({ hasText: user }).waitFor(); assert.equal(await page.locator('#ssr-user').textContent(), user);
    }
    assert(mf.requests.includes('/mf/auth/remoteEntry.js'));
    await pageA.screenshot({ path: resolve(artifacts, 'authenticated-desktop.png'), fullPage: true });
  });
  await check('same-user renewal retains cache; expired SSR access rotates both HttpOnly Cookies in writable boundary', async () => {
    await pageA.getByRole('button', { name: 'Save scoped cache' }).click();
    await pageA.getByText('Saved public theme and current user draft').waitFor();
    const before = await a.cookies();
    const expired = await command('expired-client-access', { token: before.find(cookie => cookie.name === 'clientAccessToken').value });
    await a.addCookies([{ name: 'clientAccessToken', value: expired.token, url: origin, httpOnly: true }]);
    const response = await pageA.reload();
    assert((await response.text()).includes(`id="ssr-user">${users[0]}`), 'Renewed identity must be in original server HTML');
    await pageA.locator('#csr-user').filter({ hasText: users[0] }).waitFor();
    assert.equal(await pageA.locator('#ssr-user').textContent(), users[0]);
    const after = await a.cookies();
    for (const name of ['clientAccessToken', 'clientRefreshToken']) {
      const cookie = after.find(cookie => cookie.name === name); assert(cookie.httpOnly);
      assert.notEqual(cookie.value, before.find(cookie => cookie.name === name).value);
    }
    assert.equal((await response.headersArray()).filter(header => header.name.toLowerCase() === 'set-cookie').length, 2);
    assert(await pageA.evaluate(() => [...Object.values(localStorage)].some(value => value.includes('dark'))));
    assert(await pageA.evaluate(userId => [...Object.values(localStorage)].some(value => value.includes(userId)), users[0]));
    await pageA.getByRole('button', { name: 'Refresh session', exact: true }).click();
    await pageA.locator('#csr-user').filter({ hasText: users[0] }).waitFor();
  });
  await check('two-tab sign-out rechecks backend; clears old user cache but retains public preference', async () => {
    await pageA.getByRole('button', { name: 'Check protected API' }).click();
    await pageA.locator('#protected-result').filter({ hasText: 'Protected request accepted' }).waitFor();
    await pageA.getByRole('button', { name: 'Sign out', exact: true }).click();
    for (const page of [pageA, pageA2]) await page.locator('#csr-user').filter({ hasText: 'anonymous' }).waitFor();
    for (const page of [pageA, pageA2]) assert(!(await page.locator('body').innerText()).includes(users[0]), 'Retired SSR identity must also leave the visible page');
    await pageA2.getByRole('button', { name: 'Check protected API' }).click();
    await pageA2.locator('#protected-result').filter({ hasText: 'Protected request rejected' }).waitFor();
    assert(!await pageA.evaluate(userId => [...Object.values(localStorage)].some(value => value.includes(userId)), users[0]));
    assert(await pageA.evaluate(() => [...Object.values(localStorage)].some(value => value.includes('dark'))));
    assert.equal(await pageB.locator('#csr-user').textContent(), users[1]);
  });
  await check('selected AuthUI performs a real password login and other tab verifies the same stable userId', async () => {
    await pageA.screenshot({ path: resolve(artifacts, 'anonymous-login.png'), fullPage: true });
    await pageA.getByLabel('Username', { exact: true }).fill('shell_user_a');
    await pageA.getByLabel('Password', { exact: true }).fill(userPassword);
    await pageA.getByRole('button', { name: 'Sign in with password' }).click();
    for (const page of [pageA, pageA2]) await page.locator('#csr-user').filter({ hasText: users[0] }).waitFor();
    const html = await a.request.get(origin + '/auth').then(response => response.text());
    assert(html.includes(users[0]));
    const chunks = await readFile(resolve(root, 'packages/auth-ui/dist/AuthProvider.js'), 'utf8');
    assert(!chunks.includes('require("@mosaic-base/auth-sdk")')); assert(!chunks.includes('createBrowserAuthClient'));
    await pageA.setViewportSize({ width: 390, height: 844 }); await pageA.screenshot({ path: resolve(artifacts, 'authenticated-mobile.png'), fullPage: true });
    assert.equal(await pageA.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  });
  await check('same-origin proxy rejects foreign writes and expired/revoked refresh cannot restore a session', async () => {
    const rejected = await anonymous.request.post(origin + '/api/auth/session/logout', { headers: { Origin: 'https://foreign.test' } });
    assert.equal(rejected.status(), 403);
    await pageA.getByRole('button', { name: 'Sign out', exact: true }).click();
    await pageA.locator('#csr-user').filter({ hasText: 'anonymous' }).waitFor();
    const response = await a.request.post(origin + '/api/auth/session/refresh', { headers: { Origin: origin } });
    const body = await response.json(); assert(response.status() === 401 || body.code === 401);
    assert.equal(errors.length, 0, 'Browser runtime errors');
  });
  await check('deployment-selected Node MF extension appears in current source catalog and issues a real platform Session', async () => {
    assert(mf.requests.includes('/mf/auth-test-provider/remoteEntry.js'));
    assert((await api('auth/onboarding/catalog', { token })).some(item => item.providerKind === 'mf-fixture'));
    const source = await api('auth/onboarding/sources', { method: 'POST', token, body: { providerKind: 'mf-fixture', displayName: 'Test-only signed upstream', values: {} } });
    const connectionKey = source.sourceKey, connectionId = String(source.source.connectionId);
    await api(`auth/control/connections/${connectionKey}/status`, { method: 'POST', token, body: { enabled: true } });
    await api('auth/control/realms/default-client/connections', { method: 'POST', token, body: { connectionId, enabled: true } });
    const context = await browser.newContext();
    async function begin() {
      const response = await context.request.post(origin + '/api/auth/realms/default-client/begin', { headers: { Origin: origin }, data: { connectionKey } });
      const body = await response.json(); assert.equal(body.code, 200); return body.data;
    }
    function sign(transaction, overrides = {}) {
      const payload = { transactionId: transaction.transactionId, connectionId, subject: 'fixture-upstream-user', expiresAt: Date.now() + 60000, nonce: randomUUID(), ...overrides };
      const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
      return body + '.' + createHmac('sha256', proofKey).update(body).digest('base64url');
    }
    async function complete(transaction, proof) {
      const response = await context.request.post(origin + `/api/auth/transactions/${transaction.transactionId}/complete`, { headers: { Origin: origin }, data: { values: { proof } } });
      const body = await response.json(); assert(!JSON.stringify(body).includes('must-never-escape')); return { response, body };
    }
    const first = await begin(), proof = sign(first);
    const accepted = await complete(first, proof); assert.equal(accepted.body.code, 200, JSON.stringify(accepted.body));
    const userId = accepted.body.data.user.userId; assert(userId && userId !== 'fixture-upstream-user');
    const session = await context.request.get(origin + '/api/auth/session').then(response => response.json());
    assert.equal(session.data.user.userId, userId);
    assert((await context.cookies()).filter(cookie => ['clientAccessToken', 'clientRefreshToken'].includes(cookie.name)).every(cookie => cookie.httpOnly));
    const replay = await complete(first, proof); assert(replay.response.status() >= 400 || replay.body.code !== 200);
    const second = await begin(); assert.equal((await complete(second, sign(second))).body.data.user.userId, userId);
    for (const overrides of [{ expiresAt: Date.now() - 1000 }, { connectionId: 'other-connection' }, { sensitive: true }]) {
      const transaction = await begin(), result = await complete(transaction, sign(transaction, overrides));
      assert(result.response.status() >= 400 || result.body.code !== 200);
    }
    const invalid = await begin(), invalidResult = await complete(invalid, 'unsigned-fixture');
    assert(invalidResult.response.status() >= 400 || invalidResult.body.code !== 200);
    const paused = await begin();
    await api(`auth/control/connections/${connectionKey}/status`, { method: 'POST', token, body: { enabled: false, sessionAction: 'revoke' } });
    const rejected = await complete(paused, sign(paused)); assert(rejected.response.status() >= 400 || rejected.body.code !== 200);
    const after = await context.request.get(origin + '/api/auth/session').then(response => response.json()); assert.equal(after.data.authenticated, false);
    const protectedRead = await context.request.get(origin + '/api/auth/identifiers'); assert.equal(protectedRead.status(), 401);
    const disabled = await context.request.post(origin + '/api/auth/realms/default-client/begin', { headers: { Origin: origin }, data: { connectionKey } });
    assert.notEqual((await disabled.json()).code, 200);
    await context.close();
  });
  await check('undeployed Driver and code URL in Connection cannot load arbitrary Auth code', async () => {
    const before = mf.requests.length;
    const response = await fetch(`http://127.0.0.1:${corePort}/api/auth/control/connections`, { method: 'POST', headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ connectionKey: 'not-deployed', driverKey: 'undeployed-mf', publicConfig: { entry: mf.origin + '/mf/unauthorized/remoteEntry.js' } }) });
    assert(response.status >= 400); assert.equal(mf.requests.length, before);
    assert.equal((await fetch(origin + '/mf/auth-test-provider/remoteEntry.js')).status, 404);
  });
  await writeFile(resolve(artifacts, 'verification.json'), JSON.stringify({ checks, browserErrors: errors, fixture: 'temporary SQLite/Core; real platform local-password credentials/transactions/Sessions; MF upstream proofs are signed local fixtures, not a real cloud provider' }, null, 2));
  await Promise.all(['failure.log', 'failure.json'].map(file => rm(resolve(artifacts, file), { force: true })));
  console.log(`Auth acceptance passed: ${checks.length} checks`);
} catch (error) {
  await writeFile(resolve(artifacts, 'failure.log'), logs);
  await writeFile(resolve(artifacts, 'failure.json'), JSON.stringify({ message: error.message, checks, errors }, null, 2));
  throw error;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) { server.kill('SIGTERM'); await once(server, 'exit'); }
  await mf?.close();
  if (core.exitCode === null) { try { await command('stop'); } catch { core.kill('SIGTERM'); } }
}
