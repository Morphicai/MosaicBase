import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { runAdminSessionAcceptance } from './admin-session-acceptance.mjs';

const root = resolve(import.meta.dirname, '../../..');
const adminDir = join(root, 'packages/mosaic-admin');
const apiDir = join(root, 'packages/optimus-api');
const requireAdmin = createRequire(join(adminDir, 'package.json'));
const requireApi = createRequire(join(apiDir, 'package.json'));
const { chromium, expect } = requireAdmin('@playwright/test');
const artifacts = realpathSync(mkdtempSync(join(tmpdir(), 'mosaic-setup-')));
const runtime = join(artifacts, 'runtime');
mkdirSync(runtime, { mode: 0o700 });
const buildDir = '.next';
const adminStage = join(root, 'packages', '.mosaic-admin-acceptance-' + randomUUID());
const generated = ['next-env.d.ts', 'tsconfig.json'].map(name => [join(adminDir, name), readFileSync(join(adminDir, name))]);
const safeEnv = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const secret = () => randomBytes(32).toString('base64');
const port = () => new Promise(resolve => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const checks = [];
let core, admin, browser;
let completed = false;
function start(args, cwd, env, log) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', data => writeFileSync(log, data, { flag: 'a', mode: 0o600 }));
  child.stderr.on('data', data => writeFileSync(log, data, { flag: 'a', mode: 0o600 }));
  return child;
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    child.kill('SIGTERM');
  });
}
async function ready(url, child) {
  for (let i = 0; i < 90; i++) {
    if (child.exitCode !== null) throw Error('Process exited before readiness; private logs: ' + runtime);
    try { const r = await fetch(url, { signal: AbortSignal.timeout(2000) }); if (r.ok) return; } catch {}
    await delay(500);
  }
  throw Error('Readiness timed out: ' + new URL(url).pathname);
}
async function check(name, action) { await action(); checks.push(name); console.log('PASS ' + name); }
try {
  assert(existsSync(join(apiDir, 'dist/src/main.js')), 'Build Core before running Setup acceptance');
  cpSync(join(apiDir, 'dist'), join(runtime, 'dist'), { recursive: true });
  cpSync(join(apiDir, 'package.json'), join(runtime, 'package.json'));
  symlinkSync(join(apiDir, 'node_modules'), join(runtime, 'node_modules'), 'dir');
  const apiPort = await port(), adminPort = await port();
  const apiOrigin = 'http://127.0.0.1:' + apiPort;
  const origin = 'http://127.0.0.1:' + adminPort;
  const coreEnv = {
    ...safeEnv, NODE_ENV: 'production', DATABASE_PROVIDER: 'sqlite', DB_SYNCHRONIZE: 'false',
    NODE_PATH: join(root, 'node_modules'),
    SQLITE_DATABASE_PATH: join(runtime, 'setup.sqlite'), CACHE_PROVIDER: 'memory', AUTH_STATE_PROVIDER: 'database', STORAGE_PROVIDER: 'local',
    STORAGE_DATA_DIR: join(runtime, 'media'), LOG_DIR: join(runtime, 'logs'), UPLOAD_TEMP_PATH: join(runtime, 'uploads'),
    APP_PORT: String(apiPort), APP_LISTEN_HOST: '127.0.0.1', TEST_MODE: 'false',
    JWT_SECRET: secret(), CLIENT_USER_JWT_SECRET: secret(), CRYPTO_SECRET: secret(),
    SERVICE_TOKEN_SECRET: secret(), AUTH_SECRET_ENCRYPTION_KEY: secret(), AUTH_IDENTIFIER_LOOKUP_KEY: secret(),
    MOSAIC_PREVIEW_SECRET: secret(), BACKUP_ENABLED: 'false', SITE_DOMAIN: origin, SITE_PUBLIC_URL: 'https://example.test',
  };
  const bootCore = () => start(['dist/src/main.js'], runtime, coreEnv, join(runtime, 'core.log'));
  core = bootCore();
  await ready(apiOrigin + '/api/setup/status', core);
  await check('production empty database is uninstalled without test flags', async () => {
    const value = await (await fetch(apiOrigin + '/api/setup/status')).json();
    assert.equal(value.data.isInitialized, false); assert.equal(value.data.databaseStatus.connected, true);
    assert.equal(value.data.apiStatus.status, 'ok');
    const Sqlite = requireApi('better-sqlite3');
    const database = new Sqlite(coreEnv.SQLITE_DATABASE_PATH, { readonly: true });
    try {
      const hasInfo = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='op_sys_database_info'").get();
      if (hasInfo) assert.equal(database.prepare('SELECT COUNT(*) AS count FROM op_sys_database_info').get().count, 0);
      database.prepare('SELECT COUNT(*) FROM op_sys_service_registry').get();
      assert(database.prepare('SELECT COUNT(*) AS count FROM migrations').get().count > 0);
    } finally { database.close(); }
  });
  // Build a clean sibling app: Next must not read the maintainer's .env.local.
  mkdirSync(adminStage, { mode: 0o700 });
  for (const name of ['src', 'public', 'package.json', 'tsconfig.json', 'next-env.d.ts', 'next.config.ts', 'postcss.config.mjs']) {
    if (existsSync(join(adminDir, name))) cpSync(join(adminDir, name), join(adminStage, name), { recursive: true });
  }
  symlinkSync(join(adminDir, 'node_modules'), join(adminStage, 'node_modules'), 'dir');
  const adminEnv = { ...safeEnv, NODE_ENV: 'production', MOSAIC_API_URL: apiOrigin + '/api', MOSAIC_ADMIN_PUBLIC_URL: origin, MOSAIC_ADMIN_OUTPUT_DIR: buildDir };
  const build = start([requireAdmin.resolve('next/dist/bin/next'), 'build'], adminStage, adminEnv, join(artifacts, 'admin-build.log'));
  const code = await new Promise(resolve => build.once('exit', resolve));
  assert.equal(code, 0, 'Admin production build failed');
  admin = start([requireAdmin.resolve('next/dist/bin/next'), 'start', '-p', String(adminPort), '-H', '127.0.0.1'], adminStage, adminEnv, join(runtime, 'admin.log'));
  await ready(origin + '/setup', admin);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 3 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && /hydrated|Hydration failed/.test(message.text())) errors.push(message.text()); });
  await page.goto(origin + '/login'); await expect(page).toHaveURL(origin + '/setup');
  const account = 'setup_owner'; const password = '  ' + randomBytes(18).toString('hex') + '  ';
  await page.locator('[name=siteName]').fill('Setup acceptance site');
  await page.locator('[name=account]').fill(account);
  await check('anonymous language switch preserves Setup input', async () => {
    await page.getByRole('combobox', { name: '界面语言', exact: true }).click();
    await page.getByRole('option', { name: 'English', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Set up Mosaic Base', exact: true })).toBeVisible();
    assert.equal(await page.locator('[name=account]').inputValue(), account);
    assert.equal(await page.locator('[name=siteName]').inputValue(), 'Setup acceptance site');
  });
  await check('mismatched confirmation never submits installation', async () => {
    let writes = 0; const listener = request => { if (request.url().endsWith('/api/setup') && request.method() === 'POST') writes++; };
    page.on('request', listener);
    await page.locator('[name=password]').fill(password);
    await page.locator('[name=confirmPassword]').fill('different-password');
    await page.getByRole('button', { name: 'Create site', exact: true }).click();
    await expect(page.locator('form [role=alert]')).toContainText('passwords do not match');
    assert.equal(writes, 0); page.off('request', listener);
  });
  await page.setViewportSize({ width: 360, height: 780 });
  await check('Setup fits a narrow viewport', async () => { assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); });
  await page.screenshot({ path: join(artifacts, 'setup-en-mobile.png'), fullPage: true });
  await check('a failed Setup request retains names and clears both passwords', async () => {
    await page.locator('[name=confirmPassword]').fill(password);
    await page.route('**/api/setup', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'unavailable' }) }), { times: 1 });
    await page.getByRole('button', { name: 'Create site', exact: true }).click();
    await expect(page.locator('form [role=alert]')).toContainText('temporarily unavailable');
    assert.equal(await page.locator('[name=account]').inputValue(), account);
    assert.equal(await page.locator('[name=siteName]').inputValue(), 'Setup acceptance site');
    assert.equal(await page.locator('[name=password]').inputValue(), '');
    assert.equal(await page.locator('[name=confirmPassword]').inputValue(), '');
  });
  await check('invalid initialization is rejected without installing', async () => {
    const response = await page.request.post(origin + '/api/setup', { headers: { Origin: origin }, data: { account: 'x', password: 'x', email: 'invalid' } });
    assert.equal(response.status(), 400);
    assert.equal((await (await fetch(apiOrigin + '/api/setup/status')).json()).data.isInitialized, false);
  });
  await page.locator('[name=password]').fill(password); await page.locator('[name=confirmPassword]').fill(password);
  await page.getByRole('button', { name: 'Create site', exact: true }).click();
  await expect(page).toHaveURL(origin + '/login');
  checks.push('empty optional email and name install a self-chosen administrator'); console.log('PASS ' + checks.at(-1));
  await check('installation closes and repeated writes return conflict', async () => {
    const status = await (await fetch(apiOrigin + '/api/setup/status')).json();
    assert.equal(status.data.isInitialized, true); assert.equal(status.data.systemInfo.environment, 'production');
    const response = await page.request.post(origin + '/api/setup', { headers: { Origin: origin }, data: { account, password } }); assert.equal(response.status(), 409);
    await page.goto(origin + '/setup'); await expect(page).toHaveURL(origin + '/login');
  });
  await page.locator('[name=account]').fill(account); await page.locator('[name=password]').fill(password);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await check('ordinary production login needs no image or proof', async () => {
    assert.equal(await page.locator('altcha-widget').count(), 0);
    await page.screenshot({ path: join(artifacts, 'login-en-desktop.png'), fullPage: true, scale: 'css' });
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(origin + '/');
    assert.equal((await page.request.get(origin + '/api/me')).status(), 200);
    const cookie = (await context.cookies()).find(cookie => cookie.name === 'mosaic_admin_session');
    assert(cookie.httpOnly); assert.equal(cookie.sameSite, 'Lax');
  });
  await page.request.delete(origin + '/api/session', { headers: { Origin: origin } });
  await page.goto(origin + '/login');
  await check('cross-origin challenge writes never reach Core', async () => {
    const response = await page.request.post(origin + '/api/login/challenge', { headers: { Origin: 'https://other.test' }, data: { account } });
    assert.equal(response.status(), 403);
  });
  await check('third credential failure triggers real automatic browser PoW', async () => {
    await page.locator('[name=account]').fill(account);
    for (let i = 0; i < 3; i++) {
      await page.locator('[name=password]').fill('incorrect-password');
      const [response] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/session') && r.request().method() === 'POST'), page.getByRole('button', { name: 'Sign in', exact: true }).click()]);
      assert.equal(response.status(), 400);
      assert.equal((await response.json()).protection.challengeRequired, i === 2);
      if (i < 2) assert.equal(await page.locator('altcha-widget').count(), 0);
    }
    await expect(page.locator('altcha-widget')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled({ timeout: 60000 });
    assert.equal(await page.locator('[name=account]').inputValue(), account);
    await page.screenshot({ path: join(artifacts, 'challenge-en-desktop.png'), fullPage: true, scale: 'css' });
  });
  const solved = await page.locator('input[name=altcha]').inputValue();
  assert(solved.length > 100);
  await check('refresh cannot bypass the server requirement', async () => {
    const response = await page.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { account, password } });
    assert.equal(response.status(), 400); assert.equal((await response.json()).error, 'challengeRequired');
  });
  await check('incorrect solution is rejected and valid proof survives a Core restart', async () => {
    const payload = JSON.parse(Buffer.from(solved, 'base64').toString()); payload.solution.derivedKey = '0'.repeat(64);
    const response = await page.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { account, password, altcha: Buffer.from(JSON.stringify(payload)).toString('base64') } });
    assert.equal(response.status(), 400); assert.equal((await response.json()).error, 'challengeRequired');
    await stop(core); core = bootCore(); await ready(apiOrigin + '/api/setup/status', core);
    await page.locator('[name=password]').fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(origin + '/');
  });
  await check('used browser proof cannot be replayed after success', async () => {
    const response = await page.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { account, password, altcha: solved } });
    assert.equal(response.status(), 400); assert.equal((await response.json()).error, 'challengeRequired');
    const me = await (await page.request.get(origin + '/api/me')).json();
    assert.equal(me.account, account);
    for (const key of ['password', 'salt', 'accessToken', 'refreshToken']) assert(!Object.hasOwn(me, key));
    assert.equal(await page.evaluate(() => localStorage.getItem('accessToken')), null);
  });
  await stop(core); core = bootCore(); await ready(apiOrigin + '/api/setup/status', core);
  await check('production restart preserves the installation and administrator', async () => {
    const status = await (await fetch(apiOrigin + '/api/setup/status')).json(); assert.equal(status.data.isInitialized, true);
    assert.equal((await page.request.get(origin + '/api/me')).status(), 200);
    await page.goto(origin + '/setup'); await expect(page).toHaveURL(origin + '/');
  });
  await check('logout returns to the installed bilingual login page', async () => {
    assert.equal((await page.request.delete(origin + '/api/session', { headers: { Origin: origin } })).status(), 200);
    await page.goto(origin + '/login');
    await page.getByRole('combobox', { name: 'Interface language', exact: true }).click();
    await page.getByRole('option', { name: '简体中文', exact: true }).click();
    await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible();
  });
  await page.setViewportSize({ width: 360, height: 780 });
  await page.screenshot({ path: join(artifacts, 'login-zh-mobile.png'), fullPage: true, scale: 'css' });
  await check('Chinese dark mobile challenge supports keyboard and retry without overflow', async () => {
    const mobileAccount = 'not-installed-mobile';
    await page.locator('[name=account]').fill(mobileAccount);
    for (let i = 0; i < 3; i++) {
      await page.locator('[name=password]').fill('incorrect-password');
      await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/session')), page.getByRole('button', { name: '登录', exact: true }).click()]);
    }
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeEnabled({ timeout: 60000 });
    await page.getByRole('button', { name: '切换主题', exact: true }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByRole('button', { name: '重新验证', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeEnabled({ timeout: 60000 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: join(artifacts, 'challenge-zh-dark-mobile.png'), fullPage: true, scale: 'css' });
  });
  await page.screenshot({ path: join(artifacts, 'login-zh-mobile.png'), fullPage: true });
  await runAdminSessionAcceptance({ browser, origin, apiOrigin, account, password, artifacts, check, expect,
    restartCore: async () => { await stop(core); core = bootCore(); await ready(apiOrigin + '/api/setup/status', core); },
    stopCore: async () => { await stop(core); },
    startCore: async () => { core = bootCore(); await ready(apiOrigin + '/api/setup/status', core); },
    io: requireApi('socket.io-client').io,
  });
  assert.deepEqual(errors, []);
  writeFileSync(join(artifacts, 'result.json'), JSON.stringify({ checks, production: true, testBypass: false, artifacts }, null, 2));
  completed = true;
  console.log('Artifacts: ' + artifacts);
} catch (error) {
  if (browser) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
  console.error('Setup acceptance failed: ' + error.message + '; artifacts: ' + artifacts);
  throw error;
} finally {
  await browser?.close(); await stop(admin); await stop(core);
  for (const [path, content] of generated) writeFileSync(path, content);
  // All generated secrets, logs, database and media are disposable.
  rmSync(adminStage, { recursive: true, force: true });
  if (completed) rmSync(runtime, { recursive: true, force: true });
}
