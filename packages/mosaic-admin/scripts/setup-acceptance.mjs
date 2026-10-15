import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const root = resolve(import.meta.dirname, '../../..');
const adminDir = join(root, 'packages/mosaic-admin');
const apiDir = join(root, 'packages/optimus-api');
const requireAdmin = createRequire(join(adminDir, 'package.json'));
const requireApi = createRequire(join(apiDir, 'package.json'));
const { chromium, expect } = requireAdmin('@playwright/test');
const artifacts = mkdtempSync(join(tmpdir(), 'mosaic-setup-'));
const runtime = join(artifacts, 'runtime');
mkdirSync(runtime, { mode: 0o700 });
const buildDir = '.next/setup-' + randomUUID();
const generated = ['next-env.d.ts', 'tsconfig.json'].map(name => [join(adminDir, name), readFileSync(join(adminDir, name))]);
const safeEnv = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const secret = () => randomBytes(32).toString('base64');
const port = () => new Promise(resolve => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const checks = [];
const redisName = 'mosaic-setup-' + randomUUID();
let core, admin, browser, redis;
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
  const redisPort = await port(), redisPassword = secret();
  const redisEnv = { ...safeEnv, REDIS_PASSWORD: redisPassword };
  redis = spawn('docker', ['run', '--rm', '--name', redisName, '-p', `127.0.0.1:${redisPort}:6379`, '-e', 'REDIS_PASSWORD', 'redis:7.4.2-alpine', 'sh', '-c', 'exec redis-server --save "" --appendonly no --requirepass "$REDIS_PASSWORD"'], { env: redisEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  redis.stdout.on('data', () => {}); redis.stderr.on('data', () => {});
  const Redis = requireApi('ioredis');
  const redisClient = new Redis({ host: '127.0.0.1', port: redisPort, password: redisPassword, lazyConnect: true, retryStrategy: () => null });
  redisClient.on('error', () => {});
  try {
    for (let i = 0; i < 60; i++) {
      try { await redisClient.connect(); assert.equal(await redisClient.ping(), 'PONG'); break; }
      catch { redisClient.disconnect(); if (i === 59) throw Error('Isolated Redis did not start'); await delay(500); }
    }
  } finally { redisClient.disconnect(); }
  const apiOrigin = 'http://127.0.0.1:' + apiPort;
  const origin = 'http://127.0.0.1:' + adminPort;
  const coreEnv = {
    ...safeEnv, NODE_ENV: 'production', DATABASE_PROVIDER: 'sqlite', DB_SYNCHRONIZE: 'false',
    NODE_PATH: join(root, 'node_modules'),
    SQLITE_DATABASE_PATH: join(runtime, 'setup.sqlite'), CACHE_PROVIDER: 'redis', STORAGE_PROVIDER: 'local',
    REDIS_HOST: '127.0.0.1', REDIS_PORT: String(redisPort), REDIS_PASSWORD: redisPassword, REDIS_DB: '1',
    STORAGE_DATA_DIR: join(runtime, 'media'), LOG_DIR: join(runtime, 'logs'), UPLOAD_TEMP_PATH: join(runtime, 'uploads'),
    APP_PORT: String(apiPort), APP_LISTEN_HOST: '127.0.0.1', TEST_MODE: 'false', BYPASS_CAPTCHA: 'false',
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
  const adminEnv = { ...safeEnv, NODE_ENV: 'production', MOSAIC_API_URL: apiOrigin + '/api', MOSAIC_ADMIN_PUBLIC_URL: origin, MOSAIC_ADMIN_OUTPUT_DIR: buildDir };
  const build = start([requireAdmin.resolve('next/dist/bin/next'), 'build'], adminDir, adminEnv, join(artifacts, 'admin-build.log'));
  const code = await new Promise(resolve => build.once('exit', resolve));
  assert.equal(code, 0, 'Admin production build failed');
  admin = start([requireAdmin.resolve('next/dist/bin/next'), 'start', '-p', String(adminPort), '-H', '127.0.0.1'], adminDir, adminEnv, join(runtime, 'admin.log'));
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
  await expect(page.getByRole('img', { name: 'Verification code', exact: true })).toBeVisible();
  await check('production rejects an unknown captcha rather than bypassing it', async () => {
    const response = await page.request.post(origin + '/api/session', { headers: { Origin: origin }, data: { account, password, captchaId: 'unknown', verifyCode: '0000' } });
    assert.equal(response.status(), 400); assert.equal((await response.json()).error, 'invalidCaptcha');
  });
  const captchaPath = join(artifacts, 'captcha.png'), answerPath = join(runtime, 'captcha-answer.txt');
  await page.getByRole('img', { name: 'Verification code', exact: true }).screenshot({ path: captchaPath, scale: 'device' });
  console.log('CAPTCHA_IMAGE ' + captchaPath); console.log('CAPTCHA_ANSWER_FILE ' + answerPath);
  // Human/agent reads the actual rendered image. No token, fixed image or cache bypass.
  for (let i = 0; !existsSync(answerPath) && i < 480; i++) await delay(500);
  assert(existsSync(answerPath), 'Real captcha input timed out');
  const answer = readFileSync(answerPath, 'utf8').trim(); rmSync(answerPath);
  assert(/^\d{4}$/.test(answer), 'Expected four digits from the captcha image');
  await page.locator('[name=verifyCode]').fill(answer);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(origin + '/');
  await check('real captcha login preserves the exact password and safe HttpOnly session', async () => {
    const response = await page.request.get(origin + '/api/me'); assert.equal(response.status(), 200);
    const user = await response.json(); assert.equal(user.account, account); assert.equal(user.type, 0);
    for (const key of ['password', 'salt', 'accessToken']) assert(!Object.hasOwn(user, key));
    const cookie = (await context.cookies()).find(cookie => cookie.name === 'mosaic_admin_session'); assert(cookie.httpOnly); assert.equal(cookie.sameSite, 'Lax');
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
  await page.screenshot({ path: join(artifacts, 'login-zh-mobile.png'), fullPage: true });
  assert.deepEqual(errors, []);
  writeFileSync(join(artifacts, 'result.json'), JSON.stringify({ checks, production: true, testBypass: false, artifacts }, null, 2));
  completed = true;
  console.log('Artifacts: ' + artifacts);
} catch (error) {
  if (browser) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: join(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
  console.error('Setup acceptance failed: ' + error.message + '; artifacts: ' + artifacts);
  throw error;
} finally {
  await browser?.close(); await stop(admin); await stop(core); await stop(redis);
  await new Promise(resolve => execFile('docker', ['rm', '-f', redisName], { timeout: 10000 }, () => resolve()));
  for (const [path, content] of generated) writeFileSync(path, content);
  // All generated secrets, logs, database, captcha answer and media are disposable.
  if (completed) rmSync(runtime, { recursive: true, force: true });
}
