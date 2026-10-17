import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { Redactor } from '../src/core/output.mjs';
import { createChallenge, verifySolution } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';

const binary = fileURLToPath(new URL('../bin/optimus.mjs', import.meta.url));
let server, origin, directory;
const requests = [];
const sessionIds = new Set();
const sensitive = 'fixture-private-cookie-2026';
const adminToken = 'fixture-private-admin-2026';

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'optimus-cli-test-'));
  server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const input = Buffer.concat(chunks).toString();
    const body = input ? JSON.parse(input) : null;
    requests.push({ path: request.url, method: request.method, cookie: request.headers.cookie || '', authorization: request.headers.authorization, body });
    response.setHeader('content-type', 'application/json');
    response.setHeader('x-optimus-request-id', 'fixture-request-id');
    const json = (value, status = 200) => { response.statusCode = status; response.end(JSON.stringify(value)); };
    if (request.url === '/api/auth/realms/default-client/public-config') {
      return json({ code: 200, data: { realmKey: 'default-client', name: 'Fixture', version: 'v1', methods: [
        { connectionKey: 'password-main', kind: 'password', mode: 'form', displayOrder: 0 },
      ] } });
    }
    if (request.url === '/api/auth/realms/default-client/begin') {
      return json({ code: 200, data: { transactionId: 'fixture-transaction', mode: 'form' } });
    }
    if (request.url === '/api/auth/transactions/fixture-transaction/complete') {
      if (body.values?.password !== 'fixture-password') return json({ code: 'invalid_password', message: `rejected ${body.values?.password}` }, 401);
      sessionIds.add(sensitive);
      response.setHeader('set-cookie', [`clientAccessToken=${sensitive}; Path=/; HttpOnly; SameSite=Lax; Max-Age=300`,
        'clientRefreshToken=fixture-private-refresh; Path=/; HttpOnly; Max-Age=300']);
      return json({ code: 200, data: { user: { userId: 'fixture-user' } } });
    }
    if (request.url === '/api/auth/session') {
      const authenticated = sessionIds.has(sensitive) && String(request.headers.cookie).includes(`clientAccessToken=${sensitive}`);
      return json({ code: 200, data: { authenticated, user: authenticated ? { userId: 'fixture-user' } : null,
        realmKey: authenticated ? 'default-client' : null } });
    }
    if (request.url === '/api/auth/session/logout') {
      sessionIds.delete(sensitive);
      response.setHeader('set-cookie', ['clientAccessToken=; Path=/; HttpOnly; Max-Age=0', 'clientRefreshToken=; Path=/; HttpOnly; Max-Age=0']);
      return json({ code: 200, data: null });
    }
    if (request.url === '/api/login') {
      if (body.account === 'protected-admin') {
        if (!body.altcha) return json({ code: 200005, data: { protection: { challengeRequired: true, retryAfterSeconds: 0 } } }, 201);
        const { challenge, solution } = JSON.parse(Buffer.from(body.altcha, 'base64').toString());
        const result = await verifySolution({ challenge, solution, deriveKey, hmacSignatureSecret: sensitive, hmacKeySignatureSecret: sensitive });
        if (!result.verified) return json({ code: 200005 }, 201);
      }
      return json({ code: 200, data: { accessToken: `Bearer ${adminToken}`, user: { account: 'fixture-admin' } } }, 201);
    }
    if (request.url === '/api/login/challenge') {
      return json({ code: 200, data: await createChallenge({ algorithm: 'PBKDF2/SHA-256', cost: 1000, counter: 700,
        expiresAt: new Date(Date.now() + 300000), deriveKey, hmacSignatureSecret: sensitive, hmacKeySignatureSecret: sensitive }) }, 201);
    }
    if (request.url === '/admin-fixture') {
      return json({ code: request.headers.authorization === `Bearer ${adminToken}` ? 200 : 401,
        data: { receivedBearer: request.headers.authorization || null } });
    }
    if (request.url === '/cookie-path') {
      response.setHeader('set-cookie', ['restricted=path-private; Path=/private; HttpOnly',
        'foreign=domain-private; Domain=unrelated.invalid; Path=/; HttpOnly']);
      return json({ code: 200, data: null });
    }
    if (request.url === '/redirect') {
      response.setHeader('location', 'https://unrelated.invalid/');
      return json({ code: 302 }, 302);
    }
    if (request.url === '/slow') return setTimeout(() => json({ code: 200 }), 150);
    if (request.url === '/concurrent/a' || request.url === '/concurrent/b') {
      const name = request.url.endsWith('/a') ? 'cookieA' : 'cookieB';
      const finish = () => { response.setHeader('set-cookie', `${name}=concurrent-private; Path=/; HttpOnly`); json({ code: 200 }); };
      if (name === 'cookieA') return setTimeout(finish, 200);
      return finish();
    }
    if (request.url === '/forbidden') return json({ code: 'permission_denied', message: 'Forbidden' }, 403);
    if (request.url === '/echo') return json({ code: 200, data: { body, cookie: request.headers.cookie || null, api_key: body?.api_key } });
    return json({ code: 'not_found' }, 404);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
});

function cli(args, extra = {}, stdin = '') {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [binary, ...args, '--json'], {
      env: { ...process.env, OPTIMUS_CLI_ORIGIN: origin, OPTIMUS_CLI_STATE_DIR: directory, ...extra },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.stdin.end(stdin);
    child.on('exit', (code) => {
      try { resolve({ code, stdout, stderr, result: JSON.parse(stdout) }); } catch { reject(new Error(`Invalid CLI output: ${stdout} ${stderr}`)); }
    });
  });
}

test('password login shares real Cookie state between CLI processes without exposing credentials', async () => {
  const result = await cli(['auth', 'password', '--as', 'user-a', '--identifier', 'fixture-user', '--password-env', 'CLI_TEST_PASSWORD'],
    { CLI_TEST_PASSWORD: 'fixture-password' });
  assert.equal(result.code, 0);
  assert.equal(result.result.data.user.userId, 'fixture-user');
  assert.deepEqual(result.result.calls.map((call) => call.path), ['/api/auth/realms/default-client/public-config',
    '/api/auth/realms/default-client/begin', '/api/auth/transactions/fixture-transaction/complete', '/api/auth/session']);
  for (const value of [sensitive, 'fixture-password', 'fixture-private-refresh']) assert.equal(result.stdout.includes(value), false);
  const session = await cli(['auth', 'session', '--as', 'user-a']);
  assert.equal(session.result.data.authenticated, true);
  const info = await cli(['session', 'show', '--as', 'user-a']);
  assert.equal(info.result.data.cookies.length, 2);
  assert.equal(info.stdout.includes(sensitive), false);
  const files = (await readdir(directory)).filter((file) => file.endsWith('.user-a.json'));
  assert.equal(files.length, 1);
  assert.equal((await stat(join(directory, files[0]))).mode & 0o777, 0o600);
});

test('actors and target labels never share credentials; anonymous makes no session file', async () => {
  const userB = await cli(['auth', 'session', '--as', 'user-b']);
  assert.equal(userB.result.data.authenticated, false);
  const anotherTarget = await cli(['auth', 'session', '--as', 'user-a'], { OPTIMUS_CLI_TARGET: 'another-dev' });
  assert.equal(anotherTarget.result.data.authenticated, false);
  await cli(['auth', 'session']);
  assert.equal((await readdir(directory)).some((file) => file.includes('.anonymous.')), false);
});

test('logout clears Cookie state and the next process sees anonymous', async () => {
  const logout = await cli(['auth', 'logout', '--as', 'user-a']);
  assert.equal(logout.code, 0);
  assert.equal(logout.result.calls[0].cookieChanges.every((change) => change.action === 'clear'), true);
  assert.equal((await cli(['auth', 'session', '--as', 'user-a'])).result.data.authenticated, false);
});

test('HTTP denial is a fact; optional status expectations control the exit code', async () => {
  const plain = await cli(['api', 'call', 'GET', '/forbidden']);
  assert.equal(plain.code, 0);
  assert.equal(plain.result.httpStatus, 403);
  assert.equal(plain.result.businessCode, 'permission_denied');
  assert.equal((await cli(['api', 'call', 'GET', '/forbidden', '--expect-status', '403'])).code, 0);
  assert.equal((await cli(['api', 'call', 'GET', '/forbidden', '--expect-status', '200'])).code, 3);
});

test('generic stdin JSON is usable for new APIs and sensitive keys are redacted', async () => {
  const response = await cli(['api', 'call', 'POST', '/echo', '--body-stdin'], {}, JSON.stringify({
    title: 'CLI business object', password: 'secret-password', api_key: 'secret-api-key', state: 'draft',
  }));
  assert.equal(response.result.data.body.title, 'CLI business object');
  assert.equal(response.result.data.body.state, 'draft');
  assert.equal(response.stdout.includes('secret-password'), false);
  assert.equal(response.stdout.includes('secret-api-key'), false);
});

test('JSON templates resolve nested environment fields without writing or exposing secrets', async () => {
  const file = join(directory, 'configuration-template.json');
  const template = { providerKind: 'google', input: { clientId: { $env: 'CLIENT_ID' },
    client_secret: { $env: 'CLIENT_SECRET' } }, labels: [{ $env: 'PUBLIC_VERSION' }] };
  await writeFile(file, JSON.stringify(template));
  const before = await readFile(file, 'utf8');
  const output = await cli(['api', 'call', 'POST', '/echo', '--body-template', file], {
    CLIENT_ID: 'public-client-id', CLIENT_SECRET: 'template-private-secret', PUBLIC_VERSION: '1',
  });
  assert.equal(output.code, 0);
  assert.equal(requests.at(-1).body.input.client_secret, 'template-private-secret');
  assert.equal(output.result.data.body.input.clientId, 'public-client-id');
  assert.deepEqual(output.result.data.body.labels, ['1']);
  assert.equal(output.stdout.includes('template-private-secret'), false);
  assert.equal(await readFile(file, 'utf8'), before);
  const requestCount = requests.length;
  const missing = await cli(['api', 'call', 'POST', '/echo', '--body-template', file]);
  assert.equal(missing.code, 1);
  assert.equal(requests.length, requestCount);
});

test('redaction preserves password policy and public OAuth authorize URLs while hiding proofs and credentials', () => {
  const redactor = new Redactor();
  const input = { password: { minimumLength: 8, maximumLength: 128 },
    runtimeSecretFields: [{ key: 'clientSecret', label: 'Google Client Secret', type: 'secret', required: true }],
    authorizationUrl: 'https://accounts.google.com/authorize?state=public-csrf&nonce=public-nonce',
    callback: '/api/auth/callback?code=secret-code&state=public-csrf',
    access_token: 'secret-access', nested: { tokens: { private: 'secret-nested' } },
    echo: 'secret-access secret-nested' };
  const safe = redactor.sanitize(input);
  assert.deepEqual(redactor.sanitize({ googleSecretConfigured: false }), { googleSecretConfigured: false });
  assert.equal(redactor.sanitize({ googleSecretConfigured: 'raw-private-secret' }).googleSecretConfigured, '[REDACTED]');
  assert.deepEqual(safe.password, { minimumLength: 8, maximumLength: 128 });
  assert.deepEqual(safe.runtimeSecretFields, input.runtimeSecretFields);
  assert.equal(safe.authorizationUrl, input.authorizationUrl);
  assert.equal(JSON.stringify(safe).includes('secret-'), false);
  assert.equal(redactor.sanitize({ runtimeSecretFields: [{ key: 'clientSecret', value: 'schema-private-secret' }] }).runtimeSecretFields, '[REDACTED]');
});

test('admin login stores a Bearer for subsequent requests and redacts its echoed value', async () => {
  const login = await cli(['auth', 'admin-login', '--as', 'admin', '--account', 'fixture-admin', '--password-env', 'ADMIN_PASSWORD'], { ADMIN_PASSWORD: 'fixture-admin-password' });
  assert.equal(login.code, 0);
  assert.equal(login.stdout.includes(adminToken), false);
  const check = await cli(['api', 'call', 'GET', '/admin-fixture', '--as', 'admin']);
  assert.equal(check.result.businessCode, 200);
  assert.equal(check.stdout.includes(adminToken), false);
  await cli(['session', 'clear', '--as', 'admin']);
  const cleared = await cli(['api', 'call', 'GET', '/admin-fixture', '--as', 'admin']);
  assert.equal(cleared.result.businessCode, 401);
});
test('protected administrator login computes an actual PoW without captcha flags', async () => {
  const start = requests.length;
  const login = await cli(['auth', 'admin-login', '--as', 'protected', '--account', 'protected-admin', '--password-env', 'ADMIN_PASSWORD'], { ADMIN_PASSWORD: 'fixture-admin-password' });
  assert.equal(login.code, 0);
  assert.deepEqual(requests.slice(start).map(request => request.path), ['/api/login', '/api/login/challenge', '/api/login']);
  assert.equal(typeof requests.at(-1).body.altcha, 'string');
  assert.equal(login.stdout.includes(adminToken), false);
});

test('explicit Bearer injection is scoped to one actor request and is not persisted', async () => {
  const result = await cli(['api', 'call', 'GET', '/admin-fixture', '--as', 'temporary-admin', '--bearer-env', 'ADMIN_TOKEN'], { ADMIN_TOKEN: adminToken });
  assert.equal(result.result.businessCode, 200);
  assert.equal(result.stdout.includes(adminToken), false);
  assert.equal((await cli(['api', 'call', 'GET', '/admin-fixture', '--as', 'temporary-admin'])).result.businessCode, 401);
});

test('cookie domain/path rules apply and redirects do not follow an external host', async () => {
  const cookies = await cli(['api', 'call', 'GET', '/cookie-path', '--as', 'path-test']);
  assert.equal(cookies.result.cookieChanges.find((change) => change.name === 'foreign').action, 'rejected');
  await cli(['api', 'call', 'GET', '/echo', '--as', 'path-test']);
  assert.equal(requests.at(-1).cookie, '');
  await cli(['api', 'call', 'GET', '/private/page', '--as', 'path-test']);
  assert.equal(requests.at(-1).cookie, 'restricted=path-private');
  const redirect = await cli(['api', 'call', 'GET', '/redirect', '--as', 'path-test']);
  assert.equal(redirect.code, 0);
  assert.equal(redirect.result.httpStatus, 302);
});

test('network timeout has a separate exit code', async () => {
  const response = await cli(['api', 'call', 'GET', '/slow', '--timeout-ms', '40']);
  assert.equal(response.code, 2);
  assert.equal(response.result.error.code, 'timeout');
});

test('invalid paths, literal credentials and wrong flags fail before making a request', async () => {
  const count = requests.length;
  for (const args of [
    ['api', 'call', 'GET', '//unrelated.invalid/path'],
    ['api', 'call', 'GET', '/\\unrelated.invalid'],
    ['api', 'call', 'GET', 'https://unrelated.invalid'],
    ['api', 'call', 'GET', '/echo', '--password', 'never-print-this'],
    ['auth', 'session', '--body-stdin'],
    ['api', 'call', 'GET', '/echo', '--header', 'Authorization=never-print-this'],
  ]) {
    const result = await cli(args);
    assert.equal(result.code, 1);
    assert.equal(result.stdout.includes('never-print-this'), false);
  }
  assert.equal(requests.length, count);
});

test('local clear recovers a corrupted session without revoking remote sessions', async () => {
  await cli(['api', 'call', 'GET', '/cookie-path', '--as', 'corrupted']);
  const file = (await readdir(directory)).find((item) => item.endsWith('.corrupted.json'));
  await writeFile(join(directory, file), 'invalid');
  const reset = await cli(['session', 'clear', '--as', 'corrupted']);
  assert.equal(reset.code, 0);
  assert.equal(reset.result.data.remoteSessionRevoked, false);
  assert.equal((await readdir(directory)).includes(file), false);
});

test('expired local actor state is not sent to an API', async () => {
  await cli(['api', 'call', 'GET', '/cookie-path', '--as', 'expired']);
  const file = join(directory, (await readdir(directory)).find((item) => item.endsWith('.expired.json')));
  const value = JSON.parse(await readFile(file, 'utf8'));
  value.expiresAt = Date.now() - 1;
  await writeFile(file, JSON.stringify(value));
  await cli(['api', 'call', 'GET', '/private/page', '--as', 'expired']);
  assert.equal(requests.at(-1).cookie, '');
});

test('concurrent commands for one actor retain both Cookie updates', async () => {
  const first = cli(['api', 'call', 'GET', '/concurrent/a', '--as', 'concurrent']);
  const deadline = Date.now() + 2000;
  while (!requests.some((request) => request.path === '/concurrent/a')) {
    assert.ok(Date.now() < deadline, 'First CLI request never arrived');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const second = cli(['api', 'call', 'GET', '/concurrent/b', '--as', 'concurrent']);
  const result = await Promise.all([first, second]);
  assert.equal(result.every((item) => item.code === 0), true);
  const stored = await cli(['session', 'show', '--as', 'concurrent']);
  assert.deepEqual(stored.result.data.cookies.map((cookie) => cookie.name).sort(), ['cookieA', 'cookieB']);
});

test('browser handoff imports only Gateway auth Cookies, verifies them and keeps the browser open', async (t) => {
  const { chromium } = await import('playwright');
  const systemChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const executablePath = process.env.OPTIMUS_CLI_TEST_CHROME ||
    (existsSync(chromium.executablePath()) ? chromium.executablePath() : existsSync(systemChrome) ? systemChrome : null);
  if (!executablePath) { t.skip('A local Chrome executable is needed for real browser handoff'); return; }
  const reserve = createServer();
  await new Promise((resolve) => reserve.listen(0, '127.0.0.1', resolve));
  const debugPort = reserve.address().port;
  await new Promise((resolve) => reserve.close(resolve));
  const endpoint = `http://127.0.0.1:${debugPort}`;
  const context = await chromium.launchPersistentContext(join(directory, 'browser-profile'), {
    executablePath, headless: true, args: [`--remote-debugging-port=${debugPort}`],
  });
  const browser = context.browser();
  try {
    const registered = await context.request.post(`${origin}/api/auth/transactions/fixture-transaction/complete`,
      { data: { values: { password: 'fixture-password' } } });
    assert.equal(registered.status(), 200);
    await context.addCookies([{ name: 'unrelated-browser-cookie', value: 'unrelated-private-cookie', url: origin }]);
    assert.equal((await context.cookies(origin)).some((cookie) => cookie.name === 'clientAccessToken'), true);
    const page = await context.newPage();
    await page.goto(`${origin}/api/auth/session`);
    const inspector = await chromium.connectOverCDP(endpoint);
    let selected;
    try {
      const contexts = inspector.contexts();
      for (let index = 0; index < contexts.length; index++) {
        if ((await contexts[index].cookies(origin)).some((cookie) => cookie.name === 'clientAccessToken')) selected = index;
      }
    } finally { await inspector.close(); }
    assert.notEqual(selected, undefined);
    const imported = await cli(['session', 'import-browser', '--as', 'browser-user', '--context-index', String(selected)],
      { OPTIMUS_BROWSER_CDP_URL: endpoint });
    assert.equal(imported.code, 0);
    assert.equal(imported.result.data.imported, true);
    assert.equal(imported.result.data.session.authenticated, true);
    assert.equal(imported.stdout.includes(sensitive), false);
    assert.equal(imported.stdout.includes('unrelated-private-cookie'), false);
    assert.equal(browser.isConnected(), true);
    assert.equal((await cli(['auth', 'session', '--as', 'browser-user'])).result.data.authenticated, true);
    await cli(['api', 'call', 'GET', '/echo', '--as', 'browser-user']);
    assert.equal(requests.at(-1).cookie.includes('unrelated-browser-cookie'), false);
    await cli(['auth', 'logout', '--as', 'browser-user']);
    await cli(['api', 'call', 'GET', '/cookie-path', '--as', 'browser-user']);
    const file = join(directory, (await readdir(directory)).find((item) => item.endsWith('.browser-user.json')));
    const previous = await readFile(file, 'utf8');
    const revoked = await cli(['session', 'import-browser', '--as', 'browser-user', '--context-index', String(selected)],
      { OPTIMUS_BROWSER_CDP_URL: endpoint });
    assert.equal(revoked.result.data.imported, false);
    assert.equal(revoked.result.error.code, 'unverified_browser_session');
    assert.equal(await readFile(file, 'utf8'), previous);
    assert.equal(browser.isConnected(), true);
  } finally { await context.close(); }
});


test('redaction preserves boolean FormSchema secret metadata while hiding password values', () => {
  const redactor = new Redactor();
  const result = redactor.sanitize({ form: { fields: [{ id: 'password', secret: true }] }, password: 'private-value' });
  assert.equal(result.form.fields[0].secret, true);
  assert.equal(result.password, '[REDACTED]');
});


test('custom login completion receipts and opaque adapter values are redacted', () => {
  const redactor = new Redactor(); redactor.rememberOpaque({ supplierSpecific: 'private-value' });
  const result = redactor.sanitize({ completionTicket: 'private-receipt', transactionToken: 'private-owner', values: { supplierSpecific: 'private-value' }, data: { message: 'Continue' } });
  assert.equal(result.completionTicket, '[REDACTED]'); assert.equal(result.transactionToken, '[REDACTED]'); assert.equal(result.values.supplierSpecific, '[REDACTED]');
  assert.equal(JSON.stringify(result).includes('private-'), false); assert.equal(result.data.message, 'Continue');
});
