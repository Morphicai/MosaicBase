#!/usr/bin/env node
/** Browser contract test against a local platform fixture; no Google credentials or real user data. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { statSync } from 'node:fs';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const portal = resolve(root, 'packages/optimus-next');
const nextBuild = resolve(portal, '.next/BUILD_ID');
const buildTime = statSync(nextBuild).mtimeMs;
for (const dependency of ['packages/auth-sdk/dist/client.js', 'packages/auth-ui/dist/AuthPanel.js']) {
  if (statSync(resolve(root, dependency)).mtimeMs > buildTime) {
    throw new Error(`${dependency} changed after the Next production build; rebuild optimus-next before running this fixture`);
  }
}
let googleEnabled = true;
let passwordEnabled = true;
let secondGoogleEnabled = false;
let secondPasswordEnabled = false;
let registrationEnabled = false;
let configUnavailable = false;
const beginAttempts = [];
const user = { userId: 'fixture-user', username: 'fixture', nickname: 'Fixture User', email: 'fixture@example.test', emailSource: 'provider', status: 'active' };

const json = (response, value, status = 200, extraHeaders = {}) => {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', ...extraHeaders });
  response.end(JSON.stringify({ code: status, data: value }));
};
const cookies = (request) => request.headers.cookie || '';
const has = (request, name, value) => cookies(request).split(';').some((item) => item.trim() === `${name}=${value}`);
const policy = () => ({ identifierKinds: ['email'], password: { minimumLength: 8, maximumLength: 128 }, registrationEnabled, recoveryEnabled: false, requireVerifiedIdentifier: false });

const gateway = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://fixture.local').pathname;
  if (path === '/api/public/zone-routes') return json(response, []);
  if (path === '/api/auth/realms/default-client/public-config') {
    if (configUnavailable) return json(response, null, 503);
    const methods = [
      ...(googleEnabled ? [{ connectionKey: 'google-main', kind: 'google', mode: 'redirect', name: 'Google', slug: 'google', icon: 'google', displayOrder: 0 }] : []),
      ...(passwordEnabled ? [{ connectionKey: 'username-password', kind: 'password', mode: 'form', name: 'Password', slug: 'username-password', icon: 'username-password', displayOrder: 1, credentialRequest: policy() }] : []),
      ...(secondGoogleEnabled ? [{ connectionKey: 'google-second', kind: 'google', mode: 'redirect', name: 'Google B', slug: 'google', icon: 'google', displayOrder: 0 }] : []),
      ...(secondPasswordEnabled ? [{ connectionKey: 'password-second', kind: 'password', mode: 'form', name: 'Password B', slug: 'username-password', icon: 'username-password', displayOrder: 1, credentialRequest: { ...policy(), identifierKinds: ['username'] } }] : []),
    ];
    return json(response, { realmKey: 'default-client', name: 'Fixture Realm', version: '1', methods });
  }
  if (path === '/api/auth/session' && request.method === 'GET') {
    return json(response, has(request, 'clientAccessToken', 'valid')
      ? { authenticated: true, user, realmKey: 'default-client' }
      : { authenticated: false, user: null, realmKey: null });
  }
  if (path === '/api/auth/session/refresh' && request.method === 'POST') {
    if (!has(request, 'clientRefreshToken', 'valid')) return json(response, null, 401);
    return json(response, null, 200, { 'Set-Cookie': [
      'clientAccessToken=valid; Path=/; HttpOnly; SameSite=Lax',
      'clientRefreshToken=valid; Path=/; HttpOnly; SameSite=Lax',
    ] });
  }
  if (path === '/api/auth/links/pending' && request.method === 'GET') return json(response, { required: has(request, 'authPendingLink', 'valid') });
  if (path === '/api/auth/links/pending/complete' && request.method === 'POST') {
    if (!has(request, 'authPendingLink', 'valid') || !has(request, 'clientAccessToken', 'valid')) return json(response, null, 403);
    return json(response, { linked: true, userId: user.userId }, 200, { 'Set-Cookie': 'authPendingLink=; Path=/; HttpOnly; Max-Age=0' });
  }
  if (path === '/api/auth/session/logout' && request.method === 'POST') {
    return json(response, null, 200, { 'Set-Cookie': [
      'clientAccessToken=; Path=/; HttpOnly; Max-Age=0',
      'clientRefreshToken=; Path=/; HttpOnly; Max-Age=0',
    ] });
  }
  if (path === '/api/auth/realms/default-client/begin' && request.method === 'POST') {
    let body = '';
    for await (const chunk of request) body += chunk;
    const input = JSON.parse(body || '{}');
    beginAttempts.push(input.connectionKey);
    if (input.connectionKey === 'google-main' && googleEnabled) return json(response, { transactionId: 'google-tx', mode: 'redirect', authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?fixture=1' });
    if (input.connectionKey === 'google-second' && secondGoogleEnabled) return json(response, { transactionId: 'google-tx-2', mode: 'redirect', authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?fixture=2' });
    if (input.connectionKey === 'username-password' && passwordEnabled) return json(response, { transactionId: 'password-tx', mode: 'form' });
    if (input.connectionKey === 'password-second' && secondPasswordEnabled) return json(response, { transactionId: 'password-tx-2', mode: 'form' });
    return json(response, null, 404);
  }
  if ((path === '/api/auth/transactions/password-tx/complete' || path === '/api/auth/transactions/password-tx-2/complete') && request.method === 'POST') {
    let body = '';
    for await (const chunk of request) body += chunk;
    const input = JSON.parse(body || '{}');
    const expectedKind = path.includes('password-tx-2') ? 'username' : 'email';
    if (input.identifierKind !== expectedKind || !input.password) return json(response, null, 400);
    return json(response, { user }, 200, { 'Set-Cookie': [
      'clientAccessToken=valid; Path=/; HttpOnly; SameSite=Lax',
      'clientRefreshToken=valid; Path=/; HttpOnly; SameSite=Lax',
    ] });
  }
  if (path.endsWith('/register') && registrationEnabled) return json(response, { user }, 200, { 'Set-Cookie': [
    'clientAccessToken=valid; Path=/; HttpOnly; SameSite=Lax',
    'clientRefreshToken=valid; Path=/; HttpOnly; SameSite=Lax',
  ] });
  if (path === '/api/client-user/profile') return json(response, has(request, 'clientAccessToken', 'valid') ? user : null, has(request, 'clientAccessToken', 'valid') ? 200 : 401);
  return json(response, null, 404);
});

const listen = (server) => new Promise((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen(server.address().port)));
const close = (server) => new Promise((resolveClose) => server.close(resolveClose));
const waitForHttp = async (url) => {
  for (let attempt = 0; attempt < 80; attempt++) {
    try { await fetch(url); return; } catch { await new Promise((done) => setTimeout(done, 250)); }
  }
  throw new Error(`Portal did not start: ${url}`);
};

const gatewayPort = await listen(gateway);
const portalPort = 31000 + Math.floor(Math.random() * 1000);
const next = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(portalPort)], {
  cwd: portal,
  env: { ...process.env, OPTIMUS_GATEWAY_URL: `http://127.0.0.1:${gatewayPort}`, NEXT_TELEMETRY_DISABLED: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
next.stdout.on('data', (chunk) => { output += String(chunk); });
next.stderr.on('data', (chunk) => { output += String(chunk); });

let browser;
try {
  const base = `http://127.0.0.1:${portalPort}`;
  await waitForHttp(base + '/auth');
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(`${page.url()}: ${error.message}`));

  await page.goto(base + '/');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  const loginDialog = page.getByRole('dialog', { name: 'Sign in' });
  await loginDialog.getByTestId('auth-redirect-google-main').waitFor();
  await loginDialog.getByRole('button', { name: 'Sign in with password' }).waitFor();
  await page.keyboard.press('Escape');
  await loginDialog.waitFor({ state: 'hidden' });

  const modalContext = await browser.newContext();
  const modalPage = await modalContext.newPage();
  await modalPage.goto(base + '/pricing');
  await modalPage.getByRole('button', { name: 'Sign In', exact: true }).click();
  const passwordDialog = modalPage.getByRole('dialog', { name: 'Sign in' });
  await passwordDialog.getByLabel('Email').fill('fixture@example.test');
  await passwordDialog.getByLabel('Password').fill('long-password');
  await passwordDialog.getByRole('button', { name: 'Sign in with password' }).click();
  await passwordDialog.waitFor({ state: 'hidden' });
  assert.equal(new URL(modalPage.url()).pathname, '/pricing');
  await modalPage.getByRole('button', { name: 'Fixture User' }).waitFor();
  await modalContext.close();

  const initialAuth = await page.goto(base + '/auth');
  assert((await initialAuth.text()).includes('Continue with Google'), 'Google method should be in the first SSR HTML');
  await page.getByTestId('auth-redirect-google-main').waitFor();
  await page.getByRole('button', { name: 'Sign in with password' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Create an account' }).count(), 0);
  assert.equal(await page.getByLabel('Identifier type').count(), 0);
  await page.getByLabel('Email').fill('fixture@example.test');
  await page.getByLabel('Password').fill('long-password');
  await page.getByRole('button', { name: 'Sign in with password' }).click();
  await page.waitForURL(base + '/');
  await page.goto(base + '/auth');
  await page.getByText('Signed in as Fixture User.').waitFor();
  const browserCookies = await context.cookies();
  assert(browserCookies.some((cookie) => cookie.name === 'clientAccessToken' && cookie.httpOnly));
  assert.equal(await page.evaluate(() => document.cookie.includes('clientAccessToken')), false);

  const second = await context.newPage();
  await second.goto(base + '/auth');
  await second.getByText('Signed in as Fixture User.').waitFor();
  const secondHydrated = second.waitForResponse((response) => response.url().includes('/api/auth/session') && response.request().method() === 'GET');
  const profile = await second.goto(base + '/profile');
  assert((await profile.text()).includes('Fixture User'));
  await secondHydrated;

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in with password' }).waitFor();
  try { await second.getByRole('button', { name: 'Sign In', exact: true }).first().waitFor({ timeout: 5000 }); }
  catch {
    console.error('Cross-tab state:', (await second.locator('body').innerText()).slice(0, 500));
    console.error('Remaining fixture Cookies:', (await context.cookies()).map((cookie) => cookie.name));
    throw new Error('Cross-tab sign-out was not reflected in the second tab');
  }
  await second.goto(base + '/auth');
  await second.getByRole('button', { name: 'Sign in with password' }).waitFor();

  googleEnabled = false;
  registrationEnabled = true;
  await page.reload();
  await page.getByRole('button', { name: 'Create an account' }).waitFor();
  assert.equal(await page.getByTestId('auth-redirect-google-main').count(), 0);

  await page.goto(base + '/');
  await page.getByRole('button', { name: 'Sign Up', exact: true }).click();
  const registerDialog = page.getByRole('dialog', { name: 'Create account' });
  await registerDialog.getByRole('button', { name: 'Create account' }).waitFor();
  await registerDialog.getByRole('button', { name: 'Close sign-in dialog' }).click();
  await registerDialog.waitFor({ state: 'hidden' });
  await page.goto(base + '/auth');

  passwordEnabled = false;
  await page.reload();
  await page.getByText('No sign-in methods are enabled for this project.').waitFor();

  configUnavailable = true;
  await page.reload();
  await page.getByText('Sign-in methods are temporarily unavailable.').waitFor();
  configUnavailable = false;
  passwordEnabled = true;
  await page.getByRole('button', { name: 'Retry' }).click();
  await page.getByRole('button', { name: 'Sign in with password' }).waitFor();

  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Email').fill('new@example.test');
  await page.getByLabel('Password').fill('long-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL(base + '/');
  await context.clearCookies();

  await context.addCookies([{ name: 'clientRefreshToken', value: 'valid', url: base, httpOnly: true }]);
  const refreshed = await page.goto(base + '/profile');
  assert((await refreshed.text()).includes('Fixture User'));
  await context.clearCookies();
  await context.addCookies([
    { name: 'clientAccessToken', value: 'expired', url: base, httpOnly: true },
    { name: 'clientRefreshToken', value: 'valid', url: base, httpOnly: true },
  ]);
  const expired = await page.goto(base + '/profile');
  assert((await expired.text()).includes('Fixture User'));
  await context.clearCookies();
  await context.addCookies([{ name: 'clientAccessToken', value: 'revoked', url: base, httpOnly: true }]);
  await page.goto(base + '/profile');
  await page.waitForURL(base + '/auth?redirect=/profile');
  await context.clearCookies();
  googleEnabled = true;
  const googlePage = await context.newPage();
  await googlePage.route('https://accounts.google.com/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Google redirect fixture</h1>' });
  });
  await googlePage.goto(base + '/auth');
  await googlePage.getByTestId('auth-redirect-google-main').click();
  await googlePage.getByRole('heading', { name: 'Google redirect fixture' }).waitFor();
  secondGoogleEnabled = true;
  secondPasswordEnabled = true;
  const multiPage = await context.newPage();
  await multiPage.route('https://accounts.google.com/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Second Google redirect fixture</h1>' });
  });
  await multiPage.goto(base + '/auth');
  const multiConfig = await multiPage.evaluate(async () => (await (await fetch('/api/auth/realms/default-client/public-config', { cache: 'no-store' })).json()).data.methods.map((method) => method.connectionKey));
  assert.deepEqual(multiConfig, ['google-main', 'username-password', 'google-second', 'password-second']);
  await multiPage.getByTestId('auth-redirect-google-main').waitFor();
  await multiPage.getByTestId('auth-redirect-google-second').waitFor();
  assert.deepEqual(await multiPage.getByRole('group', { name: 'Sign-in methods' }).getByRole('button', { name: /^Password/ }).allTextContents(), ['Password B', 'Password']);
  await multiPage.locator('button[data-auth-connection="password-second"]').click();
  await multiPage.getByLabel('Username').waitFor();
  const beforeSecondGoogle = beginAttempts.length;
  await multiPage.getByTestId('auth-redirect-google-second').click();
  await multiPage.getByRole('heading', { name: 'Second Google redirect fixture' }).waitFor();
  assert.deepEqual(beginAttempts.slice(beforeSecondGoogle), ['google-second']);

  const passwordPage = await context.newPage();
  await passwordPage.goto(base + '/auth');
  await passwordPage.locator('button[data-auth-connection="password-second"]').click();
  await passwordPage.getByLabel('Username').fill('fixture');
  await passwordPage.getByLabel('Password', { exact: true }).fill('long-password');
  const beforeSecondPassword = beginAttempts.length;
  await passwordPage.getByRole('button', { name: 'Sign in with password' }).click();
  await passwordPage.waitForURL(base + '/');
  assert.deepEqual(beginAttempts.slice(beforeSecondPassword), ['password-second']);

  const disabledContext = await browser.newContext();
  const disabledPage = await disabledContext.newPage();
  await disabledPage.goto(base + '/auth');
  await disabledPage.locator('button[data-auth-connection="password-second"]').click();
  await disabledPage.getByLabel('Username').fill('fixture');
  await disabledPage.getByLabel('Password', { exact: true }).fill('long-password');
  secondPasswordEnabled = false;
  const beforeDisabledPassword = beginAttempts.length;
  await disabledPage.getByRole('button', { name: 'Sign in with password' }).click();
  await disabledPage.getByText('The selected sign-in method is no longer available. Choose another method to continue.').waitFor();
  assert.deepEqual(beginAttempts.slice(beforeDisabledPassword), ['password-second']);
  assert.equal(await disabledPage.locator('button[data-auth-connection="password-second"]').count(), 0);
  assert.equal(await disabledPage.getByRole('button', { name: 'Sign in with password' }).count(), 0);
  await disabledContext.close();

  const disabledGoogleContext = await browser.newContext();
  const disabledGooglePage = await disabledGoogleContext.newPage();
  await disabledGooglePage.goto(base + '/auth');
  await disabledGooglePage.getByTestId('auth-redirect-google-second').waitFor();
  secondGoogleEnabled = false;
  const beforeDisabledGoogle = beginAttempts.length;
  await disabledGooglePage.getByTestId('auth-redirect-google-second').click();
  await disabledGooglePage.getByText('Auth request failed').waitFor();
  assert.deepEqual(beginAttempts.slice(beforeDisabledGoogle), ['google-second']);
  await disabledGooglePage.getByTestId('auth-redirect-google-second').waitFor({ state: 'hidden' });
  await disabledGoogleContext.close();
  await context.addCookies([
    { name: 'clientAccessToken', value: 'valid', url: base, httpOnly: true },
    { name: 'authPendingLink', value: 'valid', url: base, httpOnly: true },
  ]);
  const pendingPage = await context.newPage();
  await pendingPage.goto(base + '/auth?auth_link=required');
  await pendingPage.getByRole('button', { name: 'Complete account linking' }).click();
  await pendingPage.waitForURL(base + '/');
  assert.equal((await context.cookies(base)).some((cookie) => cookie.name === 'authPendingLink' && cookie.value === 'valid'), false);
  assert.equal(pageErrors.length, 0, pageErrors.join('; '));
  console.log('Auth Portal fixture E2E passed: shared page/dialog, multiple Google and password methods with exact Connection selection, disabled-path no-fallback behavior, pending link completion, SSR profile, Cookie, cross-tab logout, empty/error/retry, expired and revoked sessions.');
} catch (error) {
  console.error(output.slice(-3000));
  throw error;
} finally {
  await browser?.close();
  next.kill('SIGTERM');
  await close(gateway);
}
