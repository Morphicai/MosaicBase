#!/usr/bin/env node
/** Actual React supplier component in an isolated Next app; API is an explicitly labelled fixture. */
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { expect as playwrightExpect } from 'playwright/test';
const expect = playwrightExpect.configure({ timeout: 15000 });
const root = resolve(import.meta.dirname, '..');
const artifacts = resolve(root, '.dev/auth-acceptance/login-modes-ui'); await mkdir(artifacts, { recursive: true });
const fixture = await mkdtemp(join(artifacts, 'fixture-'));
let browser, server, serverLog = '';
const checks = [], transactions = new Map();
let signedIn = false, completeCalls = 0, beginCalls = 0, delayAuthentication = false, finishDelay;
const config = { realmKey: 'default-client', name: 'Fixture', version: 'modes', methods: [
  { connectionKey: 'custom', kind: 'custom-login', mode: 'custom-ui', ui: { componentKey: 'example-login' }, slug: 'custom', icon: 'custom', name: 'Custom supplier', displayOrder: 0 },
  { connectionKey: 'missing', kind: 'custom-login', mode: 'custom-ui', ui: { componentKey: 'not-installed' }, slug: 'custom', icon: 'custom', name: 'Missing component', displayOrder: 1 },
  { connectionKey: 'google-a', kind: 'google', mode: 'redirect', slug: 'google', icon: 'google', name: 'Google A', displayOrder: 3, logo: { url: '/auth-ui-fixture/light.svg', darkUrl: '/auth-ui-fixture/dark.svg' } },
  { connectionKey: 'google-b', kind: 'google', mode: 'redirect', slug: 'google', icon: 'google', name: 'Google B', displayOrder: 4 },
  { connectionKey: 'broken-logo', kind: 'microsoft', mode: 'redirect', slug: 'microsoft', icon: 'microsoft', name: 'Microsoft', displayOrder: 5, logo: { url: '/auth-ui-fixture/broken.svg' } },
  { connectionKey: 'failure', kind: 'custom-login', mode: 'custom-ui', slug: 'custom', icon: 'custom', name: 'Failure example', displayOrder: 6, ui: { componentKey: 'example-rendering-failure' } },
  { connectionKey: 'lazy', kind: 'custom-login', mode: 'custom-ui', slug: 'custom', icon: 'custom', name: 'Lazy supplier', displayOrder: 7, ui: { componentKey: 'example-lazy' } },
  { connectionKey: 'form', kind: 'custom-form', mode: 'form', slug: 'email', icon: 'email', name: 'Standard form', displayOrder: 2, form: { version: 1, fields: [{ id: 'account', type: 'text', label: 'Form account', required: true }], actions: [{ key: 'collect', label: 'Continue form' }] } },
] };
try {
  const tcp = createServer().listen(0, '127.0.0.1');
  await once(tcp, 'listening');
  const port = tcp.address().port;
  await new Promise((done, fail) => tcp.close(error => error ? fail(error) : done()));
  const origin = 'http://127.0.0.1:' + port;
  const routeDir = join(fixture, 'app/examples/auth-custom-ui');
  await mkdir(routeDir, { recursive: true });
  const source = join(root, 'examples/auth-provider-custom-ui');
  for (const file of ['DemoPage.tsx', 'ExampleLogin.tsx', 'RenderingFailureExample.tsx']) {
    await copyFile(join(source, file), join(routeDir, file === 'DemoPage.tsx' ? 'page.tsx' : file));
  }
  await writeFile(join(fixture, 'app/layout.tsx'), 'export default function Layout({ children }: { children: React.ReactNode }) { return <html lang="en"><body>{children}</body></html> }');
  await writeFile(join(fixture, 'app/page.tsx'), 'export default function Page() { return <p>Auth test fixture</p> }');
  const next = createRequire(import.meta.url).resolve('next/dist/bin/next');
  server = spawn(process.execPath, [next, 'dev', '--webpack', '--hostname', '127.0.0.1', '-p', String(port)], {
    cwd: fixture, env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', data => { serverLog = (serverLog + data).slice(-6000); });
  let ready = false;
  for (let i = 0; i < 90 && server.exitCode === null; i++) {
    ready = await fetch(origin, { signal: AbortSignal.timeout(1000) }).then(res => res.ok, () => false);
    if (ready) break;
    await delay(250);
  }
  assert(ready, 'Auth fixture did not start');
  browser = await chromium.launch({ channel: process.env.AUTH_E2E_BROWSER_CHANNEL, headless: true, timeout: 30000 });
  const context = await browser.newContext(), page = await context.newPage();
  await page.route('**/auth-ui-fixture/*.svg', route => route.request().url().endsWith('broken.svg')
    ? route.fulfill({ status: 404, body: 'Missing image' })
    : route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="8" fill="#2155a5"/></svg>' }));
  // Exact method-path selectors inspected on the dev page, 2026-10-04; names need not be unique.
  const select = async key => {
    const button = page.locator(`button[data-auth-connection="${key}"]`);
    await button.click();
  };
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
  await expect(page.getByRole('tablist', { name: 'Sign-in methods' })).toBeVisible();
  assert.equal(beginCalls, 0, 'Custom suppliers must not start merely because they are listed');
  await expect(page.getByRole('tab', { name: 'Standard form', exact: true })).toHaveAttribute('aria-selected', 'true');
  const formBox = await page.getByRole('tabpanel').boundingBox();
  const socialBox = await page.getByRole('group', { name: 'Other sign-in methods' }).boundingBox();
  assert.ok(formBox.y + formBox.height <= socialBox.y, 'Input content must precede the social icons');
  assert.deepEqual(await page.getByRole('group', { name: 'Other sign-in methods' }).getByRole('button').allTextContents(), ['', '', '']);
  await page.getByRole('tab', { name: 'Standard form', exact: true }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Missing component', exact: true })).toBeFocused();
  assert.equal(beginCalls, 0, 'Keyboard focus does not begin a supplier transaction');
  await page.keyboard.press('End');
  await expect(page.getByRole('tab', { name: 'Lazy supplier', exact: true })).toBeFocused();
  checks.push('form-first-tabs-social-icon-footer-and-keyboard-navigation');
  const googleA = page.locator('button[data-auth-connection="google-a"]');
  const googleB = page.locator('button[data-auth-connection="google-b"]');
  await expect(googleA).toBeVisible(); await expect(googleB).toBeVisible();
  await expect(googleA.locator('img')).toHaveAttribute('src', '/auth-ui-fixture/light.svg');
  await expect.poll(() => googleA.locator('img').evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await expect(googleB.locator('svg path[fill="#4285F4"]')).toHaveCount(1);
  await expect(page.locator('button[data-auth-connection="broken-logo"] svg path[fill="#F25022"]')).toHaveCount(1);
  await page.getByLabel('Preview theme').selectOption('dark');
  await expect(googleA.locator('img')).toHaveAttribute('src', '/auth-ui-fixture/dark.svg');
  await expect(page.locator('.mosaic-auth')).toHaveAttribute('data-theme', 'dark');
  assert.equal(await page.locator('.mosaic-auth').evaluate(panel => getComputedStyle(panel).backgroundColor), 'rgb(21, 28, 40)');
  await page.getByLabel('Preview layout').selectOption('embedded');
  assert.equal(await page.locator('.mosaic-auth').evaluate(panel => getComputedStyle(panel).borderTopWidth), '0px');
  await page.setViewportSize({ width: 320, height: 760 });
  assert.equal(await page.locator('.mosaic-auth').evaluate(panel => panel.scrollWidth <= panel.clientWidth), true);
  await page.screenshot({ path: artifacts + '/mobile-dark-embedded.png', fullPage: true });
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.getByLabel('Preview theme').selectOption('light'); await page.getByLabel('Preview layout').selectOption('card');
  checks.push('logo-image-theme-failure-fallback-and-independent-same-slug-paths', 'responsive-embedded-theme', 'custom-components-start-only-after-selection');
  const before = beginCalls; await select('missing');
  await expect(page.getByRole('alert').filter({ hasText: 'not installed' })).toBeVisible(); assert.equal(beginCalls, before);
  checks.push('missing-component-does-not-begin');

  await select('custom'); await page.getByRole('button', { name: 'Continue with supplier' }).click();
  await page.screenshot({ path: artifacts + '/custom-login-content.png', fullPage: true });
  await page.getByLabel('Supplier account').fill('fixture-account'); await page.getByLabel('Supplier passphrase').fill('fixture-private');
  for (const tx of transactions.values()) assert.equal((await page.content()).includes(tx.token), false);
  await page.getByRole('button', { name: 'Authorize account' }).click();
  await expect(page.getByText('Signed in as Component User.', { exact: true })).toBeVisible(); assert.equal(completeCalls, 1);
  checks.push('supplier-owned-flow-private-owner-verified-platform-user');
  await page.screenshot({ path: artifacts + '/custom-ui-completed.png', fullPage: true });

  signedIn = false; await page.goto(origin + '/examples/auth-custom-ui');
  await select('custom'); await page.getByRole('button', { name: 'Cancel supplier login' }).click();
  await expect(page.getByRole('tablist', { name: 'Sign-in methods' })).toBeVisible();
  await expect(page.locator('.mosaic-auth').getByRole('alert')).toHaveCount(0); assert.equal(signedIn, false);
  checks.push('explicit-cancellation');

  await page.goto(origin + '/examples/auth-custom-ui'); await select('custom'); await page.getByRole('button', { name: 'Continue with supplier' }).click();
  await page.getByLabel('Supplier account').fill('fixture-account'); await page.getByLabel('Supplier passphrase').fill('fixture-private');
  delayAuthentication = true; await page.getByRole('button', { name: 'Authorize account' }).click();
  await expect.poll(() => Boolean(finishDelay)).toBe(true);
  await select('form'); await expect(page.getByLabel('Form account')).toBeVisible();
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
  signedIn = false; await page.goto(origin + '/examples/auth-custom-ui');
  await select('failure');
  await page.getByRole('button', { name: 'Simulate component failure' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'could not be loaded' })).toBeVisible();
  await page.screenshot({ path: artifacts + '/component-error-recovery.png', fullPage: true });
  await expect.poll(() => [...transactions.values()].filter(tx => tx.connectionKey === 'failure' && tx.cancelled).length).toBeGreaterThan(0);
  const retries = beginCalls;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Simulate component failure' })).toBeVisible();
  assert.ok(beginCalls > retries);
  await select('lazy');
  await expect(page.getByRole('button', { name: 'Continue with supplier' })).toBeVisible();
  await select('form');
  await expect(page.getByRole('tablist', { name: 'Sign-in methods' })).toBeVisible();
  assert.equal(signedIn, false);
  checks.push('rendering-error-cancels-transaction-and-retry-remounts', 'local-lazy-component-and-tab-switching');
  await page.screenshot({ path: artifacts + '/method-selection.png', fullPage: true });
  await writeFile(artifacts + '/report.json', JSON.stringify({ status: 'passed', apiFixture: true, checks }, null, 2));
  console.log(JSON.stringify({ status: 'passed', apiFixture: true, checks }));
  await context.close();
} catch (error) {
  process.stderr.write(serverLog);
  throw error;
} finally {
  finishDelay?.();
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await Promise.race([exited, delay(2500)]);
  }
  await rm(fixture, { recursive: true, force: true });
}
