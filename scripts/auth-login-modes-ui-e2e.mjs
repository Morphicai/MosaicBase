#!/usr/bin/env node
/** Actual React supplier component in the dev Portal; API is an explicitly labelled fixture. */
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const require = createRequire(new URL('../packages/optimus-ui/package.json', import.meta.url));
const expect = require('@playwright/test').expect.configure({ timeout: 15000 });
const origin = process.env.AUTH_E2E_PORTAL_ORIGIN || 'http://localhost:8086';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname));
const artifacts = '.dev/auth-acceptance/login-modes-ui'; await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const checks = [], transactions = new Map();
let signedIn = false, completeCalls = 0, beginCalls = 0, delayAuthentication = false, finishDelay;
const config = { realmKey: 'default-client', name: 'Fixture', version: 'modes', methods: [
  { connectionKey: 'custom', kind: 'custom-login', mode: 'custom-ui', ui: { componentKey: 'example-login' }, slug: 'custom', icon: 'custom', name: 'Custom supplier', displayOrder: 0 },
  { connectionKey: 'missing', kind: 'custom-login', mode: 'custom-ui', ui: { componentKey: 'not-installed' }, slug: 'custom', icon: 'custom', name: 'Missing component', displayOrder: 1 },
  { connectionKey: 'form', kind: 'custom-form', mode: 'form', slug: 'email', icon: 'email', name: 'Standard form', displayOrder: 2, form: { version: 1, fields: [{ id: 'account', type: 'text', label: 'Form account', required: true }], actions: [{ key: 'collect', label: 'Continue form' }] } },
] };
try {
  const context = await browser.newContext(), page = await context.newPage();
  await page.route('**/api/auth/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ code: status, data }) });
    if (path.endsWith('/public-config')) return reply(config);
    if (path === '/api/auth/session') return reply({ authenticated: signedIn, realmKey: signedIn ? config.realmKey : null, user: signedIn ? { userId: 'fixture-user', nickname: 'Component User' } : null });
    if (path.endsWith('/begin')) {
      beginCalls++; const body = req.postDataJSON(), id = randomUUID(), token = randomBytes(32).toString('base64url');
      const method = config.methods.find(item => item.connectionKey === body.connectionKey); assert.ok(method);
      transactions.set(id, { token, connectionKey: body.connectionKey, cancelled: false, busy: false }); return reply({ transactionId: id, transactionToken: token, mode: method.mode, ui: method.ui, form: method.form });
    }
    const id = path.split('/')[4], tx = transactions.get(id); assert.ok(tx, 'A known transaction is required');
    const body = req.postDataJSON(); assert.equal(body.transactionToken, tx.token, 'SDK must preserve the owner credential privately');
    if (path.endsWith('/cancel')) { if (tx.busy) return reply(null, 409); tx.cancelled = true; return reply({ cancelled: true }); }
    assert.equal(tx.cancelled, false);
    if (path.includes('/actions/')) {
      const action = path.split('/').at(-1);
      if (tx.connectionKey === 'form') {
        if (action === 'collect') return reply({ data: {}, form: { version: 1, fields: [{ id: 'passphrase', type: 'password', label: 'Form passphrase', secret: true, required: true }], actions: [{ key: 'authenticate', label: 'Authorize form' }] } });
        assert.equal(action, 'authenticate'); assert.deepEqual(body.values, { passphrase: 'fixture-private' });
        tx.ticket = randomBytes(32).toString('base64url'); return reply({ data: {}, completionTicket: tx.ticket });
      }
      if (action === 'prepare') { assert.deepEqual(body.values, { selection: { category: 'account' } }); return reply({ data: { message: 'Continue' } }); }
      assert.equal(action, 'authenticate'); assert.deepEqual(body.values, { account: 'fixture-account', passphrase: 'fixture-private' });
      if (delayAuthentication) { tx.busy = true; await new Promise(resolve => { finishDelay = resolve; }); tx.busy = false; }
      tx.ticket = randomBytes(32).toString('base64url'); return reply({ data: {}, completionTicket: tx.ticket });
    }
    if (path.endsWith('/complete')) { completeCalls++; assert.equal(body.completionTicket, tx.ticket); signedIn = true; return reply({ user: { userId: 'response-user-is-not-authoritative' } }); }
    throw new Error('Unexpected fixture request path');
  });
  await page.goto(origin + '/examples/auth-custom-ui');
  await expect(page.getByRole('button', { name: 'Continue with supplier' })).toBeVisible();
  const selection = page.getByLabel('Sign-in method');
  const before = beginCalls; await selection.selectOption('missing');
  await expect(page.getByRole('alert').filter({ hasText: 'not installed' })).toBeVisible(); assert.equal(beginCalls, before);
  checks.push('missing-component-does-not-begin');

  await selection.selectOption('custom'); await page.getByRole('button', { name: 'Continue with supplier' }).click();
  await page.getByLabel('Supplier account').fill('fixture-account'); await page.getByLabel('Supplier passphrase').fill('fixture-private');
  for (const tx of transactions.values()) assert.equal((await page.content()).includes(tx.token), false);
  await page.getByRole('button', { name: 'Authorize account' }).click();
  await expect(page.getByText('Signed in as Component User.', { exact: true })).toBeVisible(); assert.equal(completeCalls, 1);
  checks.push('supplier-owned-flow-private-owner-verified-platform-user');
  await page.screenshot({ path: artifacts + '/custom-ui-completed.png', fullPage: true });

  signedIn = false; await page.goto(origin + '/examples/auth-custom-ui');
  await page.getByRole('button', { name: 'Cancel supplier login' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Login cancelled' })).toBeVisible(); assert.equal(signedIn, false);
  checks.push('explicit-cancellation');

  await page.goto(origin + '/examples/auth-custom-ui'); await page.getByRole('button', { name: 'Continue with supplier' }).click();
  await page.getByLabel('Supplier account').fill('fixture-account'); await page.getByLabel('Supplier passphrase').fill('fixture-private');
  delayAuthentication = true; await page.getByRole('button', { name: 'Authorize account' }).click();
  await expect.poll(() => Boolean(finishDelay)).toBe(true);
  await selection.selectOption('form'); await expect(page.getByLabel('Form account')).toBeVisible();
  finishDelay(); await expect.poll(() => [...transactions.values()].some(tx => tx.ticket && tx.cancelled)).toBe(true);
  assert.equal(completeCalls, 1); assert.equal(signedIn, false);
  checks.push('switch-ignores-late-supplier-completion');
  delayAuthentication = false;
  await page.getByLabel('Form account').fill('fixture-account');
  await page.getByRole('button', { name: 'Continue form' }).click();
  await page.getByLabel('Form passphrase').fill('fixture-private');
  await page.getByRole('button', { name: 'Authorize form' }).click();
  await expect(page.getByText('Signed in as Component User.', { exact: true })).toBeVisible();
  assert.equal(completeCalls, 2); checks.push('form-actions-next-schema-same-session-handoff');
  await writeFile(artifacts + '/report.json', JSON.stringify({ status: 'passed', apiFixture: true, checks }, null, 2));
  console.log(JSON.stringify({ status: 'passed', apiFixture: true, checks }));
  await context.close();
} finally { finishDelay?.(); await browser.close(); }
