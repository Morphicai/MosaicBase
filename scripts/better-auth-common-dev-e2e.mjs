#!/usr/bin/env node
/** Uses existing dev publication; creates one local testing.invalid account, preserves all provider settings. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';
const apiOrigin = 'http://localhost:8084', portalOrigin = 'http://localhost:8086', supplierOrigin = 'http://127.0.0.1:8106';
for (const url of [apiOrigin + '/api/setup/status', supplierOrigin + '/health', portalOrigin + '/auth']) {
  const deadline = Date.now() + 45000; let ready = false;
  while (!ready && Date.now() < deadline) {
    try { ready = (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok; } catch {}
    if (!ready) await delay(500);
  }
  assert.ok(ready, 'Start the current Auth dev services before acceptance');
}
const configResponse = await fetch(apiOrigin + '/api/auth/realms/default-client/public-config');
const config = (await configResponse.json()).data;
const method = config.methods.find(item => item.connectionKey.startsWith('better-auth-') && item.kind === 'email' && item.mode === 'redirect');
assert.ok(method, 'Publish a Better Auth email method in the current dev Realm');
const directory = await (await fetch(supplierOrigin + '/auth/methods')).json();
assert.ok(directory.methods.some(item => item.methodKey === 'email' && item.capabilities.signUp), 'Current dev email registration must be enabled');
const account = 'common-' + randomBytes(6).toString('hex') + '@testing.invalid', password = randomBytes(24).toString('base64url') + '!a1';
const browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined, headless: true });
try {
  const context = await browser.newContext(), page = await context.newPage();
  await page.goto(supplierOrigin + '/login'); await page.getByRole('button', { name: '创建新账号', exact: true }).click();
  await page.getByLabel('邮箱', { exact: true }).fill(account); await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByLabel('昵称').fill('Common methods acceptance'); await page.getByRole('button', { name: '注册并继续', exact: true }).click();
  await page.waitForURL(supplierOrigin + '/account');
  await page.getByRole('button', { name: '退出此认证来源' }).click(); await page.waitForURL(supplierOrigin + '/login');
  await page.goto(portalOrigin + '/auth', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('auth-redirect-' + method.connectionKey).click(); await page.waitForURL(url => url.origin === supplierOrigin && url.pathname === '/login');
  await page.getByLabel('邮箱', { exact: true }).fill(account); await page.getByLabel('密码', { exact: true }).fill(password); await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL(url => url.origin === portalOrigin);
  const session = await (await context.request.get(apiOrigin + '/api/auth/session')).json(); assert.equal(session.data.authenticated, true); assert.match(session.data.user.userId, /^[a-f0-9-]{36}$/);
  await page.goto(portalOrigin + '/profile'); await page.getByText('Common methods acceptance', { exact: true }).first().waitFor();
  await mkdir('.dev/auth-acceptance', { recursive: true }); await page.screenshot({ path: '.dev/auth-acceptance/better-common-dev-portal.png', fullPage: true });
  assert.equal((await context.request.post(apiOrigin + '/api/auth/session/logout')).status(), 200);
  assert.equal((await (await context.request.get(apiOrigin + '/api/auth/session')).json()).data.authenticated, false);
  const report = { status: 'passed', realDev: true, methodKey: method.connectionKey, accountRetained: true, providerSettingsChanged: false,
    checks: ['supplier-UI-registration', 'supplier-logout', 'Portal-exact-method-login', 'signed-OIDC-platform-session', 'profile', 'platform-logout'], cloudSocialLogin: false };
  await writeFile('.dev/auth-acceptance/better-common-dev-report.json', JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report));
} finally { await browser.close(); }
