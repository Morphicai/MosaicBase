#!/usr/bin/env node
/** Real dev publication acceptance. Uses an existing CLI administrator actor and restores the selected binding. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { chromium } from 'playwright';
import { runCli } from '../packages/optimus-cli/src/cli.mjs';
import { ActorSession } from '../packages/optimus-cli/src/core/actor-session.mjs';
import { loadTarget } from '../packages/optimus-cli/src/core/target.mjs';
import { Redactor } from '../packages/optimus-cli/src/core/output.mjs';
import { createAuthClient, createFetchTransport, createServerAuthClient } from '../packages/auth-sdk/dist/index.js';

const require = createRequire(new URL('../packages/optimus-ui/package.json', import.meta.url));
const expect = require('@playwright/test').expect.configure({ timeout: 15000 });
const target = loadTarget(process.env);
const adminOrigin = process.env.AUTH_E2E_ADMIN_ORIGIN || 'http://localhost:8082';
const portalOrigin = process.env.AUTH_E2E_PORTAL_ORIGIN || 'http://localhost:8086';
for (const origin of [target.origin, adminOrigin, portalOrigin]) {
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname), 'Publication acceptance requires local dev services');
}
const actorName = process.env.AUTH_E2E_ADMIN_ACTOR || 'probe-admin';
const realmKey = process.env.AUTH_E2E_REALM_KEY || 'default-client';
const artifacts = resolve(process.env.AUTH_E2E_ARTIFACT_DIR || '.dev/auth-acceptance/project-publication');
await mkdir(artifacts, { recursive: true, mode: 0o700 });
const redactor = new Redactor();
const actor = new ActorSession(target, actorName, redactor);
await actor.load();
assert.ok(actor.bearer, 'Log in with an administrator CLI actor before running this acceptance');
const checks = [];
const report = { startedAt: new Date().toISOString(), realmKey, checks, upstreamSignInTested: false };
const stage = name => { report.stage = name; console.log(JSON.stringify({ stage: name })); };

async function cli(args, body, as = actorName) {
  let output = '';
  const exitCode = await runCli([...args, '--as', as, '--json', ...(body ? ['--body-stdin'] : [])], {
    env: process.env, stdin: Readable.from(body ? JSON.stringify(body) : ''),
    stdout: { write: value => { output += value; } },
  });
  const result = JSON.parse(output);
  assert.equal(exitCode, 0, 'CLI transport failed');
  assert.equal(result.transportOk, true);
  assert.equal(result.businessCode, 200, `API failed: ${result.message || result.httpStatus}`);
  return result.data;
}
const summary = () => cli(['api', 'call', 'GET', '/api/auth/control/summary']);
const bindingPath = connection => `/api/auth/control/realms/${encodeURIComponent(realmKey)}/connections/${encodeURIComponent(connection.connectionKey)}`;
const sdk = createAuthClient({ realmKey, transport: createFetchTransport({ apiBaseUrl: target.origin + '/api' }) });
const serverSdk = createServerAuthClient({ realmKey, apiBaseUrl: target.origin + '/api', requestHeaders: {} });
async function publicConfig(published, connection) {
  const config = await cli(['auth', 'methods', '--realm', realmKey], undefined, 'anonymous');
  const client = await sdk.getConfig();
  const server = await serverSdk.getConfig();
  assert.equal(client.error, null, 'SDK public configuration failed');
  assert.equal(server.error, null, 'SSR SDK public configuration failed');
  assert.deepEqual(client.data, config);
  assert.deepEqual(server.data, config);
  assert.equal(config.methods.some(method => method.connectionKey === connection.connectionKey), published);
  const order = config.methods.map(method => method.displayOrder);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  return config;
}
const bindingState = data => data.bindings.map(({ realmConnectionId, realmId, connectionId, enabled, isDefault, displayOrder, bindingConfig }) =>
  ({ realmConnectionId, realmId, connectionId, enabled, isDefault, displayOrder, bindingConfig }))
  .sort((a, b) => String(a.realmConnectionId).localeCompare(String(b.realmConnectionId)));
const before = await summary();
const administrator = await cli(['api', 'call', 'GET', '/api/user/one/info']);
assert.equal(Number(administrator.type), 0, 'The publication flow requires a real super-administrator actor');
const administratorView = { id: String(administrator.id), type: administrator.type, fullName: 'Publication acceptance', username: administrator.account };
const realm = before.realms.find(row => row.realmKey === realmKey);
assert.ok(realm?.enabled, 'An enabled existing project is required');
const integrations = await cli(['api', 'call', 'GET', '/api/auth/onboarding/integrations']);
const connection = before.connections.find(row => {
  const binding = before.bindings.find(item => String(item.realmId) === String(realm.realmId) && String(item.connectionId) === String(row.connectionId));
  if (process.env.AUTH_E2E_CONNECTION_KEY) return row.connectionKey === process.env.AUTH_E2E_CONNECTION_KEY;
  return binding?.bindingConfig?.displayName && !binding.isDefault && row.enabled && row.check?.configuration === 'passed' &&
    integrations.some(item => String(item.integrationId) === String(row.integrationId) && item.providerKind === 'supabase');
});
assert.ok(connection, 'Choose an imported redirect method with an existing binding (AUTH_E2E_CONNECTION_KEY)');
const integration = integrations.find(row => String(row.integrationId) === String(connection.integrationId));
assert.ok(integration, 'This flow publishes from an existing provider source');
const original = before.bindings.find(row => String(row.realmId) === String(realm.realmId) && String(row.connectionId) === String(connection.connectionId));
assert.ok(original?.bindingConfig?.displayName, 'An existing named binding is required for exact restoration');
report.connectionKey = connection.connectionKey;
const displayName = original.bindingConfig.displayName.slice(0, 80) + ' · 自动验收';
const displayOrder = original.displayOrder === 1000 ? 999 : original.displayOrder + 1;
let mutated = false;
let browser;
let admin;

// Selectors confirmed on the running Ant Design UI, 2026-10-03. Scope to visible tab panels to exclude retained hidden tabs.
async function projectPanel(page) {
  await page.getByRole('tab', { name: '项目登录', exact: true }).click();
  const panel = page.getByRole('tabpanel', { name: '项目登录', exact: true });
  await expect(panel.getByRole('columnheader', { name: '项目发布', exact: true })).toBeVisible();
  const selector = panel.locator('.auth-project-selector .ant-select');
  await expect(selector).toBeVisible();
  if (await selector.locator('.ant-select-selection-item').getAttribute('title') !== realm.name) {
    await selector.locator('.ant-select-selector').click();
    await page.locator('.ant-select-item-option-content').getByText(realm.name, { exact: true }).click();
  }
  return panel;
}
async function verifyProject(page, config, published) {
  const panel = await projectPanel(page);
  const row = panel.locator('tr[data-row-key]').filter({ hasText: connection.connectionKey });
  await expect(row).toHaveCount(1);
  await expect(row.getByText(published ? '已发布' : '未发布', { exact: true })).toBeVisible();
  const ids = await panel.locator('tr[data-row-key]').evaluateAll(rows => rows.map(row => row.dataset.rowKey));
  assert.deepEqual(ids.sort(), before.connections.map(row => row.connectionKey).sort());
  const preview = panel.getByRole('region', { name: '项目登录按钮预览' });
  await expect(preview.getByText('正在读取项目公开登录配置…')).toHaveCount(0);
  await expect(preview.getByText('读取登录预览失败')).toHaveCount(0);
  await expect(preview.locator('.auth-preview-button')).toHaveText(config.methods.map(method => method.name));
  if (published) {
    await expect(row.getByText(displayName, { exact: true })).toBeVisible();
    await expect(row.getByRole('cell', { name: String(displayOrder), exact: true })).toBeVisible();
  }
  return row;
}
async function verifyPortal(page, config) {
  await page.goto(portalOrigin + '/auth', { waitUntil: 'domcontentloaded' });
  const methods = config.methods.filter(method => method.interaction === 'redirect');
  const buttons = page.locator('[data-testid^="auth-redirect-"]');
  await expect(buttons).toHaveCount(methods.length);
  for (let index = 0; index < methods.length; index += 1) await expect(buttons.nth(index)).toContainText(methods[index].name);
  const ids = await page.locator('[data-testid^="auth-redirect-"]').evaluateAll(buttons => buttons.map(button => button.dataset.testid));
  assert.deepEqual(ids, methods.map(method => 'auth-redirect-' + method.connectionKey));
}

try {
  stage('prepare unpublished binding');
  mutated = true; // Restore even if the transport fails after the server applied the write.
  await cli(['api', 'call', 'POST', bindingPath(connection)], { enabled: false, sessionAction: 'pause' });
  const unpublished = await publicConfig(false, connection);
  stage('open actual admin and Portal');
  browser = await chromium.launch({ channel: process.env.AUTH_E2E_BROWSER_CHANNEL || 'chrome', headless: true });
  const adminContext = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
  await adminContext.addInitScript(({ token, origin, user }) => {
    if (location.origin !== origin) return;
    localStorage.setItem('access-token', 'Bearer ' + token);
    localStorage.setItem('user', JSON.stringify(user));
  }, { token: actor.bearer, origin: adminOrigin, user: administratorView });
  admin = await adminContext.newPage();
  const portalContext = await browser.newContext();
  const portal = await portalContext.newPage();
  await admin.goto(adminOrigin + '/#/auth-console', { waitUntil: 'domcontentloaded' });
  await admin.getByText('接入认证来源', { exact: true }).waitFor();
  await verifyProject(admin, unpublished, false);
  stage('verify unpublished Portal');
  await verifyPortal(portal, unpublished);
  checks.push('unpublished: project row retained, public API/SDK/SSR/Portal hidden');
  stage('publish from source UI');

  await admin.getByRole('tab', { name: '认证来源', exact: true }).click();
  const sourcePanel = admin.getByRole('tabpanel', { name: '认证来源', exact: true });
  await sourcePanel.locator('.auth-source-list-item').filter({ hasText: integration.displayName }).click();
  // The source ID is visually truncated by AntD; use its stable upstream method row key.
  const methodRow = sourcePanel.locator('tr[data-row-key=' + JSON.stringify(connection.upstreamMethodKey) + ']');
  const otherPublications = before.bindings.filter(binding => binding.enabled && String(binding.connectionId) === String(connection.connectionId) && String(binding.realmId) !== String(realm.realmId)).length;
  await expect(methodRow.getByText(otherPublications ? `已发布 · ${otherPublications} 个项目` : '未发布', { exact: true })).toBeVisible();
  const publicationAction = otherPublications ? '管理发布' : '发布到项目';
  await expect(methodRow.getByRole('button', { name: publicationAction, exact: true })).toBeEnabled();
  await methodRow.getByRole('button', { name: publicationAction, exact: true }).click();
  const drawer = admin.getByRole('dialog');
  await expect(drawer.getByText(otherPublications ? '管理项目发布' : '发布到项目', { exact: true })).toBeVisible();
  await drawer.locator('.ant-select-selector').click();
  await admin.locator('.ant-select-item-option-content').getByText(realm.name, { exact: true }).click();
  await drawer.getByLabel('前台按钮名称').fill(displayName);
  await drawer.getByLabel('展示顺序').fill(String(displayOrder));
  await expect(drawer.getByRole('button', { name: /^发\s*布$/ })).toBeEnabled();
  await drawer.getByRole('button', { name: /^发\s*布$/ }).click();
  await expect(drawer).toBeHidden();
  await expect(methodRow.getByText(`已发布 · ${otherPublications + 1} 个项目`, { exact: true })).toBeVisible();
  await expect(methodRow.getByRole('button', { name: '管理发布', exact: true })).toBeEnabled();
  await expect(methodRow.getByRole('button', { name: '发布到项目', exact: true })).toHaveCount(0);
  await admin.screenshot({ path: resolve(artifacts, 'published-source.png'), fullPage: true });
  checks.push('source publication count and manage action update after publishing');
  const saved = (await summary()).bindings.find(row => String(row.realmId) === String(realm.realmId) && String(row.connectionId) === String(connection.connectionId));
  assert.equal(saved.enabled, true);
  assert.equal(saved.bindingConfig.displayName, displayName);
  assert.equal(saved.displayOrder, displayOrder);
  const published = await publicConfig(true, connection);
  assert.equal(published.methods.find(method => method.connectionKey === connection.connectionKey).name, displayName);
  await verifyProject(admin, published, true);
  await admin.screenshot({ path: resolve(artifacts, 'published-project.png'), fullPage: true });
  await admin.reload();
  await verifyProject(admin, published, true);
  await verifyPortal(portal, published);
  await portal.screenshot({ path: resolve(artifacts, 'published-portal.png'), fullPage: true });
  checks.push('source UI publish: binding, list, preview, refresh, API/SDK/SSR/Portal names/IDs/order agree');
  stage('unpublish from project UI');

  const row = await verifyProject(admin, published, true);
  await row.getByRole('button', { name: '管理发布', exact: true }).click();
  const manager = admin.getByRole('dialog');
  await expect(manager.getByText('此项目已发布', { exact: true })).toBeVisible();
  await expect(manager.getByRole('button', { name: '保存展示', exact: true })).toBeDisabled();
  await expect(manager.getByRole('button', { name: /^发\s*布$/ })).toHaveCount(0);
  await manager.getByRole('button', { name: '取消此项目发布', exact: true }).click();
  await expect(manager).toBeHidden();
  await expect(row.getByText('未发布', { exact: true })).toBeVisible();
  const removed = await publicConfig(false, connection);
  await verifyProject(admin, removed, false);
  await verifyPortal(portal, removed);
  checks.push('project UI unpublish: row retained, preview/API/SDK/SSR/Portal removed');
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = redactor.text(error.message);
  await admin?.screenshot({ path: resolve(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  try {
    if (mutated) {
      await cli(['api', 'call', 'POST', bindingPath(connection)], {
        enabled: original.enabled, isDefault: original.isDefault, displayOrder: original.displayOrder,
        bindingConfig: original.bindingConfig, sessionAction: 'pause',
      });
      assert.deepEqual(bindingState(await summary()), bindingState(before));
      report.originalBindingsRestored = true;
      checks.push('original publication settings restored; pause used throughout, existing sessions not revoked');
    }
  } catch (error) {
    report.status = 'failed'; report.restoreError = redactor.text(error.message); process.exitCode = 1;
  }
  sdk.dispose();
  await browser?.close();
  await writeFile(resolve(artifacts, 'result.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
  console.log(JSON.stringify(report));
}
