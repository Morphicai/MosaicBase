#!/usr/bin/env node
/** Current dev managed supplier → published method → OIDC → CLI platform Session. No cloud social login. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { runCli } from '../packages/optimus-cli/src/cli.mjs';
import { ActorSession } from '../packages/optimus-cli/src/core/actor-session.mjs';
import { ApiClient } from '../packages/optimus-cli/src/core/request.mjs';
import { Redactor } from '../packages/optimus-cli/src/core/output.mjs';
const require = createRequire(new URL('../packages/optimus-cli/package.json', import.meta.url)), { createAuthClient } = require('@mosaic-base/auth-sdk');
const origin = process.env.AUTH_E2E_API_ORIGIN || 'http://localhost:8084', stateDirectory = '.dev/auth-acceptance/better-managed-cli-state';
const portalOrigin = process.env.AUTH_E2E_PORTAL_ORIGIN || 'http://localhost:8086';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(origin).hostname), 'Use a local development Gateway');
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(portalOrigin).hostname), 'Use a local development Portal');
const env = { ...process.env, OPTIMUS_CLI_TARGET: 'dev', OPTIMUS_CLI_ORIGIN: origin, OPTIMUS_CLI_STATE_DIR: stateDirectory };
const cli = async (actor, args, body) => {
  let output = '';
  const exit = await runCli([...args, '--as', actor, '--json', ...(body ? ['--body-stdin'] : [])], { env, stdin: Readable.from(body ? JSON.stringify(body) : ''), stdout: { write: value => { output += value; } } });
  const result = JSON.parse(output); assert.equal(exit, 0); assert.equal(result.transportOk, true); assert.equal(result.businessCode, 200); return result;
};
const paired = (await cli('admin', ['api', 'call', 'POST', '/api/auth/onboarding/default-better-auth'], { makeDefault: true })).data;
assert.equal(paired.ready, true); assert.equal(paired.isDefault, true);
const root = '/api/auth/onboarding/integrations/' + encodeURIComponent(paired.sourceKey);
const before = (await cli('admin', ['api', 'call', 'GET', root + '/settings'])).data;
const email = before.values.methods.find(method => method.methodKey === 'email'); assert.ok(email?.enabled, 'Enable Better Auth email before running this acceptance');
const saved = (await cli('admin', ['api', 'call', 'POST', root + '/settings'], { operationKey: 'configure', expectedRevision: before.revision, input: { key: 'email', values: { enabled: true, registrationEnabled: email.registrationEnabled } } })).data;
assert.ok(Number(saved.revision) > Number(before.revision));
const directory = (await cli('admin', ['api', 'call', 'GET', root + '/methods'])).data;
assert.ok(directory.methods.some(method => method.methodKey === 'email' && method.supported));
const imported = (await cli('admin', ['api', 'call', 'POST', root + '/methods/email/import'], {})).data;
const summary = (await cli('admin', ['api', 'call', 'GET', '/api/auth/control/summary'])).data;
const realm = summary.realms.find(item => item.realmKey === 'default-client'), connection = summary.connections.find(item => item.connectionKey === imported.connectionKey);
const binding = summary.bindings.find(item => String(item.realmId) === String(realm.realmId) && String(item.connectionId) === String(connection.connectionId));
if (!binding) await cli('admin', ['api', 'call', 'POST', '/api/auth/control/realms/default-client/connections'], { connectionId: String(connection.connectionId), enabled: true, displayOrder: 5 });
else if (!binding.enabled) await cli('admin', ['api', 'call', 'POST', '/api/auth/control/realms/default-client/connections/' + encodeURIComponent(imported.connectionKey)], { enabled: true });
const target = { name: 'dev', origin, stateDirectory }, redactor = new Redactor(), actorName = 'better-managed-user', actor = new ActorSession(target, actorName, redactor);
const client = new ApiClient({ target, session: actor, redactor }), auth = createAuthClient({ realmKey: 'default-client', transport: client.authTransport() });
const publicConfig = await auth.getConfig(); assert.equal(publicConfig.error, null); assert.equal(publicConfig.data.defaultConnectionKey, paired.connectionKey);
const selectedDefault = await auth.begin({}); assert.equal(selectedDefault.error, null);
assert.equal(client.calls.at(-1).data.mode, 'redirect'); assert.equal(new URL(selectedDefault.data.authorizationUrl).origin, new URL(directory.integration.publicConfig.issuer).origin);
await auth.cancel(selectedDefault.data.transactionId);
const supplierOrigin = new URL(directory.integration.publicConfig.issuer).origin;
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(supplierOrigin).hostname), 'This script provisions only a local Better Auth supplier');
const account = `optimus-managed-${randomBytes(8).toString('hex')}@testing.invalid`, password = 'Aa1!' + randomBytes(24).toString('base64url'); redactor.remember(password);
const supplier = async (path, body, headers = {}) => {
  const response = await fetch(supplierOrigin + path, { method: body ? 'POST' : 'GET', headers: { origin: supplierOrigin, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual', signal: AbortSignal.timeout(10000) });
  assert.ok(response.status >= 200 && response.status < 400, 'Supplier request must succeed'); return response;
};
const registered = await supplier('/api/auth/sign-up/email', { email: account, password, name: 'Managed Auth acceptance' }); redactor.collect(await registered.json());
async function login(connectionKey) {
  const begun = await auth.begin({ connectionKey }); assert.equal(begun.error, null);
  const redirect = await fetch(begun.data.authorizationUrl, { redirect: 'manual', signal: AbortSignal.timeout(10000) }); assert.equal(redirect.status, 302);
  const page = new URL(redirect.headers.get('location'), supplierOrigin);
  const signed = await supplier('/api/auth/sign-in/email', { email: account, password, oauth_query: page.search.slice(1) });
  const body = await signed.json(); redactor.collect(body); assert.ok(body.url);
  const callback = new URL(body.url); assert.equal(callback.origin, new URL(origin).origin);
  assert.equal((await client.request('GET', callback.pathname + callback.search)).httpStatus, 302);
  const result = await client.request('GET', '/api/auth/session'); assert.equal(result.data.authenticated, true); return result.data.user.userId;
}
try {
  const userId = await actor.run(async () => login(imported.connectionKey));
  assert.match(userId, /^[0-9a-f-]{36}$/);
  assert.equal((await cli(actorName, ['auth', 'session'])).data.user.userId, userId);
  assert.equal((await cli(actorName, ['auth', 'refresh'])).data.user.userId, userId);
  await cli(actorName, ['auth', 'logout']); assert.equal((await cli(actorName, ['auth', 'session'])).data.authenticated, false);
  const same = await actor.run(async () => login(paired.connectionKey)); assert.equal(same, userId);
  await cli(actorName, ['auth', 'logout']);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext(), page = await context.newPage();
    await page.goto(portalOrigin + '/auth', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('auth-redirect-' + imported.connectionKey).click();
    await page.waitForURL(url => url.origin === supplierOrigin && url.pathname === '/login');
    await page.getByRole('textbox', { name: '邮箱', exact: true }).fill(account);
    await page.getByLabel('密码', { exact: true }).fill(password);
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.waitForURL(url => url.origin === portalOrigin);
    const session = await (await context.request.get(origin + '/api/auth/session')).json();
    assert.equal(session.data.authenticated, true); assert.equal(session.data.user.userId, userId);
    await page.goto(portalOrigin + '/profile', { waitUntil: 'domcontentloaded' });
    await page.getByText('Managed Auth acceptance', { exact: true }).first().waitFor();
    await page.screenshot({ path: '.dev/auth-acceptance/better-managed-portal.png', fullPage: true });
    const loggedOut = await context.request.post(origin + '/api/auth/session/logout'); assert.equal(loggedOut.status(), 200);
    assert.equal((await (await context.request.get(origin + '/api/auth/session')).json()).data.authenticated, false);
    await context.close();
  } finally { await browser.close(); }
  const report = { status: 'passed', sourceKey: paired.sourceKey, defaultConnectionKey: paired.connectionKey, exactEmailConnectionKey: imported.connectionKey,
    realLocalSupplier: true, cloudSocialLogin: false, testAccountRetained: true,
    checks: ['CLI-managed-settings-save-and-observe', 'method-import-and-publication', 'exact-email-OIDC-cookie-session', 'CLI-refresh-logout', 'same-user-hosted-and-exact-path', 'default-supplier', 'real-Portal-supplier-page-callback-profile-logout'] };
  await mkdir('.dev/auth-acceptance', { recursive: true }); await writeFile('.dev/auth-acceptance/better-managed-dev-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { auth.dispose(); await cli(actorName, ['auth', 'logout']).catch(() => undefined); }
