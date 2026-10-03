#!/usr/bin/env node
/** Dev Portal renderer and SDK with an explicitly simulated SMS/API fixture. Sends no real SMS. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const require = createRequire(new URL('../packages/optimus-ui/package.json', import.meta.url));
const expect = require('@playwright/test').expect.configure({ timeout: 15000 });
const origin = process.env.AUTH_E2E_PORTAL_ORIGIN || 'http://localhost:8086';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname));
const artifacts = '.dev/auth-acceptance/phone-ui'; await mkdir(artifacts, { recursive: true });
const phoneHelp = '请填写 +国际区号和手机号，例如 +15555550100；无需密码';
const form = { version: 1, operations: ['signIn', 'signUp'], fields: [{ id: 'phone', type: 'text', label: '手机号', help: phoneHelp, required: true, inputMode: 'tel', validation: { format: 'phone' } }], actions: [{ key: 'send', label: '发送验证码', fieldIds: ['phone'] }] };
const phoneMethod = { connectionKey: 'phone-fixture', kind: 'phone', slug: 'phone', icon: 'phone', name: '手机号验证码', mode: 'form', displayOrder: 0, form };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
let signedIn = false, sends = 0, attempts = 0, begins = 0, operation, owner, ticket, completeCalls = 0, linking = false;
const checks = [];
try {
  const context = await browser.newContext(), page = await context.newPage();
  const user = { userId: 'fixture-phone-user', phone: '+15555550100', phoneVerified: true, phoneSource: 'provider' };
  const verifiedForm = notice => ({ version: 1, fields: [{ id: 'code', type: 'otp', label: '短信验证码', required: true, secret: true, inputMode: 'numeric' }], actions: [{ key: 'verify', label: '验证并登录', fieldIds: ['code'] }, { key: 'resend', label: '重新发送', fieldIds: [], availableAt: new Date(Date.now()+3000).toISOString() }], notice });
  await page.route('**/api/auth/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const reply = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ code: 200, data }) });
    if (path.endsWith('/public-config')) return reply({ realmKey: 'default-client', name: 'Fixture', version: 'phone', methods: [phoneMethod] });
    if (path === '/api/auth/session') return reply({ authenticated: signedIn, user: signedIn ? user : null, realmKey: signedIn ? 'default-client' : null });
    if (path.endsWith('/session/logout')) { signedIn = false; return reply(null); }
    if (path.endsWith('/begin')) { begins++; owner = randomBytes(32).toString('base64url'); operation = req.postDataJSON().operation || 'signIn'; return reply({ transactionId: 'phone-transaction', transactionToken: owner, mode: 'form', form }); }
    const body = req.postDataJSON();
    if (path.endsWith('/cancel')) return reply({ cancelled: true });
    assert.equal(body.transactionToken, owner);
    if (path.endsWith('/actions/send')) {
      if (body.values.phone === '55555550100') return reply({ data: {}, form: { ...form, notice: { kind: 'error', message: '手机号需包含国际区号，以 + 开头，例如 +15555550100' } } });
      sends++; assert.deepEqual(body.values, { phone: '+15555550100' }); return reply({ data: {}, form: verifiedForm({ kind: 'info', message: '短信已请求发送，请输入收到的验证码' }) });
    }
    if (path.endsWith('/actions/resend')) { sends++; assert.deepEqual(body.values, {}); return reply({ data: {}, form: verifiedForm({ kind: 'info', message: '短信已重新请求发送' }) }); }
    if (path.endsWith('/actions/verify')) {
      attempts++;
      if (body.values.code === '000000') return reply({ data: {}, form: verifiedForm({ kind: 'error', message: '验证码无效，请重试' }) });
      assert.deepEqual(body.values, { code: '123456' }); ticket = randomBytes(32).toString('base64url'); return reply({ data: {}, completionTicket: ticket });
    }
    if (path.endsWith('/complete')) {
      completeCalls++; assert.equal(body.completionTicket, ticket);
      if (linking) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'link_required', message: '需要完成账号关联验证' }) });
      signedIn = true; return reply({ user });
    }
    throw new Error('Unexpected phone fixture request');
  });
  await page.goto(origin + '/auth?redirect=/auth', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('textbox', { name: '手机号', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '手机号', exact: true })).toHaveAccessibleDescription(phoneHelp);
  assert.equal(await page.locator('input[type=password]').count(), 0);
  await page.getByRole('textbox', { name: '手机号', exact: true }).fill('55555550100');
  await page.getByRole('button', { name: '发送验证码', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '手机号需包含国际区号' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '手机号', exact: true })).toHaveValue('55555550100');
  assert.equal(sends, 0); assert.equal(begins, 1); assert.equal(signedIn, false);
  await page.screenshot({ path: artifacts + '/phone-format-help.png', fullPage: true });
  checks.push('phone-country-code-help-correctable-error');
  await page.getByRole('textbox', { name: '手机号', exact: true }).fill('+15555550100');
  await page.getByRole('button', { name: '发送验证码', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '短信验证码', exact: true })).toBeVisible();
  assert.equal(begins, 1);
  await expect(page.getByRole('button', { name: /重新发送/ })).toBeDisabled(); assert.equal(signedIn, false);
  await page.getByRole('textbox', { name: '短信验证码', exact: true }).fill('000000');
  await page.getByRole('button', { name: '验证并登录', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '验证码无效' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '短信验证码', exact: true })).toHaveValue(''); assert.equal(completeCalls, 0);
  checks.push('phone-input-send-cooldown-error-retry');
  await expect(page.getByRole('button', { name: '重新发送', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '重新发送', exact: true }).click(); assert.equal(sends, 2);
  await page.getByRole('textbox', { name: '短信验证码', exact: true }).fill('123456');
  await page.getByRole('button', { name: '验证并登录', exact: true }).click();
  await expect(page.getByText('Signed in as +15555550100.', { exact: true })).toBeVisible(); assert.equal(completeCalls, 1); assert.equal(attempts, 2);
  checks.push('resend-owner-ticket-platform-session-phone-display');
  await page.screenshot({ path: artifacts + '/phone-session.png', fullPage: true });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Signed in as +15555550100.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '手机号', exact: true })).toBeVisible(); assert.equal(signedIn, false);
  checks.push('reload-session-signout');
  await page.goto(origin + '/auth', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.getByRole('textbox', { name: '手机号', exact: true }).fill('+15555550100');
  await page.getByRole('button', { name: '发送验证码', exact: true }).click(); assert.equal(operation, 'signUp');
  checks.push('explicit-signup-operation');
  linking = true;
  await page.getByRole('textbox', { name: '短信验证码', exact: true }).fill('123456');
  await page.getByRole('button', { name: '验证并登录', exact: true }).click();
  await expect(page.getByText('Sign in to your existing account again to link this method.', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '手机号', exact: true })).toBeVisible(); assert.equal(signedIn, false);
  checks.push('phone-collision-shows-independent-linking');
  await writeFile(artifacts + '/report.json', JSON.stringify({ status: 'passed', apiFixture: true, realSmsSent: false, checks }, null, 2));
  console.log(JSON.stringify({ status: 'passed', apiFixture: true, realSmsSent: false, checks }));
  await context.close();
} finally { await browser.close(); }
