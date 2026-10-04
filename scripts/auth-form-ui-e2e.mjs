#!/usr/bin/env node
/** Real Portal UI plus explicitly mocked supplier branches. Selectors observed on /auth, 2026-10-03. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
const require = createRequire(new URL('../packages/optimus-ui/package.json', import.meta.url));
const expect = require('@playwright/test').expect.configure({ timeout: 15000 });
const origin = process.env.AUTH_E2E_PORTAL_ORIGIN || 'http://localhost:8086';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname));
const artifacts = '.dev/auth-acceptance/form-ui'; await mkdir(artifacts, { recursive: true });
console.log('Launching browser acceptance');
const browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 30000 });
console.log('Browser ready');
const checks = [];
try {
  const context = await browser.newContext(); const page = await context.newPage();
  let config;
  await expect.poll(async () => {
    const response = await context.request.get(origin + '/api/auth/realms/default-client/public-config');
    const body = await response.json();
    if (body.code === 200) config = body.data;
    return body.code;
  }, { message: 'Dev Auth API must finish startup before browser acceptance' }).toBe(200);
  const email = config.methods.find(method => method.slug === 'email' && method.form);
  const native = config.methods.find(method => method.slug === 'username-password'); assert.ok(email && native);
  await page.goto(origin + '/auth');
  // Method buttons inspected on the dev /auth page, 2026-10-04.
  const select = key => page.locator(`button[data-auth-connection="${key}"]`).click();
  await select(email.connectionKey);
  await expect(page.getByRole('textbox', { name: '邮箱', exact: true })).toBeVisible(); await expect(page.getByLabel('密码', { exact: true })).toBeVisible();
  await expect(page.getByRole('form', { name: email.name })).toHaveCount(1);
  await expect(page.getByRole('tab', { name: email.name, exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('textbox', { name: '邮箱', exact: true }).fill('fixture@example.com'); await page.getByLabel('密码', { exact: true }).fill('fixture-private');
  await select(native.connectionKey); await expect(page.getByLabel('Username', { exact: true })).toBeVisible();
  await select(email.connectionKey); await expect(page.getByRole('textbox', { name: '邮箱', exact: true })).toHaveValue(''); await expect(page.getByLabel('密码', { exact: true })).toHaveValue('');
  assert.ok(!(await page.getByRole('tablist', { name: 'Sign-in methods' }).innerText()).includes(email.connectionKey));
  await page.screenshot({ path: artifacts + '/email-switch-fixed.png', fullPage: true });
  checks.push({ name: 'actual-dev-email-selection', passed: true, supplierMocked: false }); await context.close();

  const fixture = await browser.newContext(), view = await fixture.newPage();
  const form = { version: 1, operations: ['signIn', 'signUp'], fields: [
    { id: 'account', type: 'text', label: 'Account email', semantic: 'identifier', required: true, inputMode: 'email' },
    { id: 'passphrase', type: 'password', label: 'Passphrase', semantic: 'password', required: true, secret: true },
  ] };
  const methods = [
    { connectionKey: 'fixture-form', kind: 'custom-email', slug: 'email', name: 'Fixture email', icon: 'email', displayOrder: 0, mode: 'form', form },
    { connectionKey: 'fixture-qr', kind: 'custom-qr', slug: 'custom-qr', name: 'Fixture QR', icon: 'custom', displayOrder: 1, mode: 'form', challenge: { kind: 'otp', challengeId: 'initial', status: 'pending', expiresAt: new Date(Date.now()+120000).toISOString() } },
    { connectionKey: 'fixture-otp', kind: 'custom-otp', slug: 'custom-otp', name: 'Fixture OTP', icon: 'custom', displayOrder: 2, mode: 'form', challenge: { kind: 'otp', challengeId: 'initial', status: 'pending', expiresAt: new Date(Date.now()+120000).toISOString() } },
    { connectionKey: 'fixture-custom', kind: 'custom', slug: 'custom', name: 'Fixture custom', icon: 'custom', displayOrder: 3, mode: 'form', form: { version: 1, fields: [{ id: 'captcha', type: 'custom', renderer: 'custom.captcha', label: 'Custom captcha', required: true }] } },
  ];
  let signedIn = false, attempt = 0, operation, selected, polls = 0;
  const expiresAt = new Date(Date.now() + 120000).toISOString();
  const challenge = kind => ({ kind, challengeId: 'fixture-challenge', status: 'pending', expiresAt, ...(kind === 'qrcode' ? { payload: 'fixture:short-lived-approval', polling: { intervalMs: 250, timeoutMs: 5000 } } : { form: { version: 1, fields: [{ id: 'verification', type: 'otp', label: 'Verification code', required: true, secret: true, validation: { length: 6 }, inputMode: 'numeric' }] } }) });
  await view.route('**/api/auth/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ code: status, data }) });
    if (path.endsWith('/public-config')) return reply({ ...config, defaultConnectionKey: 'fixture-form', methods });
    if (path === '/api/auth/session') return reply({ authenticated: signedIn, realmKey: signedIn ? config.realmKey : null, user: signedIn ? { userId: 'fixture-user', username: 'Fixture' } : null });
    if (path.endsWith('/begin')) {
      const body = request.postDataJSON(); operation = body.operation || 'signIn'; selected = body.connectionKey; polls = 0;
      return reply({ transactionId: 'fixture-transaction', mode: 'form', ...(selected === 'fixture-form' ? { form } : { challenge: challenge(selected === 'fixture-qr' ? 'qrcode' : 'otp') }) });
    }
    if (path.endsWith('/status')) { polls++; return reply({ ...challenge(selected === 'fixture-qr' ? 'qrcode' : 'otp'), status: selected === 'fixture-qr' ? polls === 1 ? 'scanned' : 'confirmed' : 'pending' }); }
    if (path.endsWith('/complete')) {
      const body = request.postDataJSON();
      if (selected === 'fixture-form') {
        assert.deepEqual(Object.keys(body.values).sort(), ['account', 'passphrase']);
        if (operation === 'signUp') return reply({ verificationRequired: true, message: 'Confirm your email before signing in.' });
        if (++attempt === 1) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'invalid_credentials', message: 'Fixture invalid credentials' }) });
      }
      if (selected === 'fixture-otp') assert.deepEqual(body.values, { verification: '123456' });
      if (selected === 'fixture-qr') assert.deepEqual(body.values, {});
      signedIn = true; return reply({ user: { userId: 'fixture-user' } });
    }
    return route.continue();
  });
  await view.goto(origin + '/auth'); await view.locator('button[data-auth-connection=\"fixture-form\"]').click();
  await view.getByLabel('Account email').fill('fixture@example.com'); await view.getByLabel('Passphrase').fill('fixture-private');
  await view.getByRole('form').getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(view.getByRole('alert').filter({ hasText: 'Fixture invalid credentials' })).toBeVisible();
  await expect(view.getByLabel('Passphrase')).toHaveValue('');
  await view.getByRole('button', { name: 'Create an account', exact: true }).click();
  await view.getByLabel('Account email').fill('fixture@example.com'); await view.getByLabel('Passphrase').fill('fixture-private');
  await view.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(view.getByRole('status').filter({ hasText: 'Confirm your email' })).toBeVisible(); assert.equal(operation, 'signUp'); assert.equal(signedIn, false);
  await expect(view.getByLabel('Passphrase')).toHaveValue('');
  checks.push({ name: 'custom-field-ids-error-retry-signup-confirmation', passed: true, supplierMocked: true });

  await view.locator('button[data-auth-connection=\"fixture-custom\"]').click();
  await expect(view.getByRole('alert').filter({ hasText: 'No local renderer' })).toBeVisible();
  await expect(view.getByRole('form').getByRole('button')).toBeDisabled();
  checks.push({ name: 'unknown-renderer-blocks-submission', passed: true, supplierMocked: true });

  await view.locator('button[data-auth-connection=\"fixture-otp\"]').click();
  await view.getByRole('button', { name: 'Start Fixture OTP' }).click();
  await view.getByLabel('Verification code').fill('123456');
  await view.getByRole('form').getByRole('button', { name: 'Continue' }).click();
  await view.waitForURL(url => url.pathname === '/'); assert.equal(signedIn, true);
  checks.push({ name: 'otp-form-completes-session', passed: true, supplierMocked: true });

  signedIn = false; await view.goto(origin + '/auth'); await view.locator('button[data-auth-connection=\"fixture-qr\"]').click();
  await view.getByRole('button', { name: 'Start Fixture QR' }).click();
  await expect(view.locator('svg').filter({ has: view.locator('title', { hasText: 'Scan to sign in' }) })).toBeVisible();
  await view.waitForURL(url => url.pathname === '/'); assert.equal(signedIn, true); assert.ok(polls >= 2);
  checks.push({ name: 'local-qr-progress-complete-session', passed: true, supplierMocked: true });
  await fixture.close();
  await writeFile(artifacts + '/report.json', JSON.stringify({ status: 'passed', checks }, null, 2));
  console.log(JSON.stringify({ status: 'passed', checks }));
} finally { await browser.close(); }
