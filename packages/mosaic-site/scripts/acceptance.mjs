import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { randomBytes, randomUUID, createHmac, createHash } from 'node:crypto';
import { provisionReferenceSite } from '../../../scripts/lib/reference-site-fixture.mjs';

const root = resolve(import.meta.dirname, '../../..'), artifacts = resolve(import.meta.dirname, '../artifacts/p4');
await mkdir(artifacts, { recursive: true });
const requireRoot = createRequire(resolve(root, 'package.json')), requireCore = createRequire(resolve(root, 'packages/optimus-api/package.json'));
const { chromium } = requireRoot('playwright');
const environment = { ...Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]])), OPTIMUS_INTERNAL_CALL_SECRET: randomBytes(32).toString('hex') };
const previewSecret = randomBytes(32).toString('hex');
const core = fork(resolve(root, 'examples/mosaic-shell/scripts/isolated-core.cjs'), [], { cwd: resolve(root, 'packages/optimus-api'), env: { ...environment, MOSAIC_PREVIEW_SECRET: previewSecret }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
let logs = '', port, application, portal, browser, independent, externalIngress, zone;
core.stdout.on('data', value => { logs += value; }); core.stderr.on('data', value => { logs += value; });
const checks = [], errors = [];
const check = async (name, run) => { await run(); checks.push({ name, passed: true }); console.log(`PASS ${name}`); };
function command(action, extra = {}) {
  const id = randomUUID(); return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { core.off('message', listen); reject(new Error('Fixture command timed out')); }, 10000);
    function listen(message) { if (message.id === id) { clearTimeout(timer); core.off('message', listen); message.ok ? resolve(message.data) : reject(new Error(message.error)); } }
    core.on('message', listen); core.send({ id, action, ...extra });
  });
}
async function freePort() { const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const value = server.address().port; await new Promise(resolve => server.close(resolve)); return value; }
let adminToken;
async function api(path, { method = 'GET', body, token = adminToken } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/api/${path}`, { method, headers: { ...(token ? { Authorization: token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const result = await response.json(); assert(response.ok && result.code === 200, `${method} ${path}: HTTP ${response.status} ${result.message || result.msg || ''}`); return result.data;
}
function signPreview(articleId) { const body = JSON.stringify({ articleId: String(articleId), expiresAt: Date.now() + 60000 }); return Buffer.from(body).toString('base64url') + '.' + createHmac('sha256', previewSecret).update(body).digest('base64url'); }
try {
  port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Core startup timed out')), 90000);
    core.on('message', message => { if (message.type === 'ready') { clearTimeout(timer); resolve(message.port); } else if (message.type === 'failure') { clearTimeout(timer); reject(new Error(message.error)); } });
    core.once('exit', () => { clearTimeout(timer); reject(new Error('Core exited')); });
  });
  const password = randomBytes(20).toString('hex');
  await api('setup/initialize', { method: 'POST', body: { account: 'admin', password, siteName: 'Reference site acceptance' } });
  const login = await api('login', { method: 'POST', body: { account: 'admin', password, captchaId: 'isolated-reference-site', verifyCode: '1111' } });
  adminToken = login.accessToken.startsWith('Bearer ') ? login.accessToken : `Bearer ${login.accessToken}`;
  const origin = `http://127.0.0.1:${await freePort()}`;
  application = await provisionReferenceSite({ apiUrl: `http://127.0.0.1:${port}/api`, token: adminToken, origin, getIdentity: serviceKey => command('service-identity', { serviceKey }) });
  zone = createHttpServer((req, res) => {
    const chunks = []; req.on('data', value => chunks.push(value)); req.on('end', () => {
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ url: req.url, method: req.method, body: Buffer.concat(chunks).toString(),
        gateway: req.headers['x-optimus-gateway'], plane: req.headers['x-optimus-plane'], cookie: req.headers.cookie || '' }));
    });
  });
  await new Promise(resolve => zone.listen(0, '127.0.0.1', resolve));
  const zoneConfig = { key: 'site-zone', name: 'Routing-only fixture', baseUrl: `http://127.0.0.1:${zone.address().port}`, entryType: 'zone', scope: 'site-zone', pathPrefix: '/site-zone',
    gatewayTargets: { page: { serviceKey: 'site-zone', basePath: '/site-zone' } }, enabled: true };
  await api('system/services', { method: 'POST', body: zoneConfig });
  const site = await api('site'); site.publicUrl = origin; site.copy['en-US'].name = 'Mosaic reference v1'; site.copy['zh-CN'].name = '马赛克参考站';
  await api('site', { method: 'PUT', body: site });
  const entry = await api('system/i18n/entries', { method: 'POST', body: { namespace: 'portal', key: 'blog.searchPlaceholder', translations: { 'en-US': 'MF search v1', 'zh-CN': 'MF 搜索词条' } } });
  const category = await api('category', { method: 'POST', body: { name: 'Site acceptance', code: 'site-acceptance' } });
  const sharp = requireCore('sharp'), bytes = await sharp({ create: { width: 96, height: 64, channels: 3, background: '#3868bf' } }).png().toBuffer();
  async function upload(accessType, name) {
    const form = new FormData(); form.set('business', 'article-image'); form.set('accessType', accessType); form.set('file', new Blob([bytes], { type: 'image/png' }), name);
    const response = await fetch(origin + '/api/files/upload', { method: 'POST', headers: { Authorization: adminToken }, body: form });
    const result = await response.json(); assert.equal(result.code, 200); return result.data[0];
  }
  const source = await api('auth/onboarding/sources', { method: 'POST', body: { providerKind: 'username-password', displayName: 'Site local sign-in', values: { allowUsername: true, allowEmail: false, allowPhone: false, registrationEnabled: true, minimumPasswordLength: 10, maximumPasswordLength: 128 } } });
  await api(`auth/control/connections/${source.sourceKey}/status`, { method: 'POST', body: { enabled: true } });
  await api('auth/control/realms/default-client/connections', { method: 'POST', body: { connectionId: String(source.source.connectionId), enabled: true, isDefault: true } });
  const runtimeEnvironment = { ...environment, ...application.environment, NODE_ENV: 'production', PORT: new URL(origin).port, MOSAIC_LISTEN_HOST: '127.0.0.1' };
  portal = spawn(process.execPath, [resolve(root, 'packages/optimus-next/dist/main.js')], { cwd: root, env: runtimeEnvironment, stdio: ['ignore', 'pipe', 'pipe'] });
  portal.stdout.on('data', value => { logs += value; }); portal.stderr.on('data', value => { logs += value; });
  for (let i = 0; i < 100; i++) {
    if (portal.exitCode !== null) throw new Error('Portal exited; inspect acceptance log');
    try { if ((await fetch(origin + '/api/health', { signal: AbortSignal.timeout(5000) })).ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const publicFile = await upload('public', 'Reference blue.png'), privateFile = await upload('private', 'Reference private.png');
  const article = await api('article', { method: 'POST', body: { title: 'Layered composition v1', slug: 'layered-composition', categoryId: Number(category.id), language: 'en-US', content: `<p>Real published composition body v1</p><img src="${publicFile.url}" alt="Reference diagram">`, coverImages: [publicFile.url], seoTitle: 'MF composition SEO' } });
  await api(`article/${article.id}/publish`, { method: 'POST' });
  const translated = await api('article', { method: 'POST', body: { title: '分层组合设计', slug: 'fenceng-zuhe', categoryId: Number(category.id), language: 'zh-CN', translationGroup: article.translationGroup, content: '<p>真实中文发布正文</p>' } });
  await api(`article/${translated.id}/publish`, { method: 'POST' });
  browser = await chromium.launch(); const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  const firstPageAt = Date.now();
  const page = await context.newPage(), requests = []; page.on('request', request => requests.push(new URL(request.url()).pathname));
  await check('real internal Zone directory and Core Gateway preserve deep paths/query/body, strip refresh Cookie and reject a cached disabled route', async () => {
    const response = await fetch(origin + '/site-zone/deep/path?filter=one', { method: 'POST', headers: { Cookie: 'clientRefreshToken=must-not-reach-zone; publicPreference=light' }, body: 'zone request bytes' });
    assert.equal(response.status, 200); const data = await response.json();
    assert.equal(data.url, '/site-zone/deep/path?filter=one'); assert.equal(data.method, 'POST'); assert.equal(data.body, 'zone request bytes');
    assert.equal(data.gateway, '1'); assert.equal(data.plane, 'page'); assert(!data.cookie.includes('clientRefreshToken')); assert(data.cookie.includes('publicPreference=light'));
    await api('system/services/site-zone', { method: 'PUT', body: { ...zoneConfig, enabled: false } });
    assert.equal((await fetch(origin + '/site-zone/deep/path')).status, 404);
  });
  await check('separate Portal and reference application serve real SSR, SEO and public MF without Auth requests', async () => {
    const clientRead = page.waitForResponse(response => response.url().includes('/api/public/site') && response.ok());
    const response = await page.goto(origin + '/en-US'); assert.equal(response.status(), 200);
    const html = await response.text(); assert(html.includes('Mosaic reference v1')); assert(!html.includes(application.mf.origin)); assert(!html.includes(`127.0.0.1:${port}`)); assert(!html.includes('47729/ws')); assert(!html.includes('HarnessScript'));
    await clientRead;
    assert(!requests.some(path => path.startsWith('/api/auth/'))); assert(requests.some(path => path.startsWith('/mf/shell/')));
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), origin + '/en-US');
    await page.screenshot({ path: resolve(artifacts, 'home-desktop.png'), fullPage: true });
  });
  await check('published articles and translated peers render in original HTML; missing language and content return 404', async () => {
    const response = await page.goto(origin + '/en-US/blog/layered-composition'); assert.equal(response.status(), 200);
    const html = await response.text(); assert(html.includes('Real published composition body v1')); assert(html.includes('MF composition SEO'));
    assert(html.includes('/zh-CN/blog/fenceng-zuhe')); assert.equal(await page.locator('html').getAttribute('lang'), 'en-US');
    assert.equal((await fetch(origin + '/en-US/blog/not-present')).status, 404); assert.equal((await fetch(origin + '/fr-FR/blog')).status, 404);
    await page.screenshot({ path: resolve(artifacts, 'article-desktop.png'), fullPage: true });
    await page.goto(origin + '/en-US/blog'); await page.screenshot({ path: resolve(artifacts, 'blog-list-desktop.png'), fullPage: true });
    await page.goto(origin + '/en-US/blog/layered-composition');
  });
  await check('Portal preserves uploaded PNG bytes/MIME; articles consume the same URL and private media stays denied', async () => {
    const response = await fetch(new URL(publicFile.url, origin)); assert.equal(response.status, 200); assert.match(response.headers.get('content-type'), /image\/png/);
    assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'), createHash('sha256').update(bytes).digest('hex'));
    assert([401, 403, 404].includes((await fetch(new URL(privateFile.url, origin))).status));
    assert(await page.locator('img').filter({ visible: true }).count() > 0);
    await page.waitForFunction(() => [...document.images].some(image => image.complete && image.naturalWidth === 96));
  });
  await check('draft edits stay private, selected article MF serves authorized preview, and republishing updates SSR/sitemap', async () => {
    await api(`article/${article.id}`, { method: 'PUT', body: { title: 'Layered composition v2', content: '<p>Private draft composition v2</p>' } });
    assert((await fetch(origin + '/en-US/blog/layered-composition').then(r => r.text())).includes('Real published composition body v1'));
    assert.equal((await fetch(origin + `/en-US/preview/${article.id}`)).status, 404);
    assert.equal((await fetch(origin + `/en-US/preview/${article.id}?token=invalid`)).status, 404);
    const preview = await fetch(origin + `/en-US/preview/${article.id}?token=${signPreview(article.id)}`); assert.equal(preview.status, 200); assert((await preview.text()).includes('Private draft composition v2'));
    await page.goto(origin + `/en-US/preview/${article.id}?token=${signPreview(article.id)}`);
    await page.screenshot({ path: resolve(artifacts, 'authorized-preview.png'), fullPage: true });
    await api(`article/${article.id}/publish`, { method: 'POST' });
    const updated = await fetch(origin + '/en-US/blog/layered-composition').then(r => r.text()); assert(updated.includes('Private draft composition v2')); assert(!updated.includes('Real published composition body v1'));
    const sitemap = await fetch(origin + '/sitemap.xml').then(r => r.text()); assert(sitemap.includes('/en-US/blog/layered-composition')); assert(!sitemap.includes('/preview/'));
    await api(`article/${translated.id}/archive`, { method: 'POST' }); assert.equal((await fetch(origin + '/zh-CN/blog/fenceng-zuhe')).status, 404);
  });
  await check('managed translations update real MF SSR/CSR and public readers send no Cookie', async () => {
    await page.goto(origin + '/docs/sdk/i18n'); await page.getByTestId('sdk-i18n-client-value').filter({ hasText: 'MF search v1' }).waitFor();
    assert.equal(await page.getByTestId('sdk-i18n-value').textContent(), 'MF search v1');
    await api(`system/i18n/entries/${entry.id}`, { method: 'PUT', body: { translations: { 'en-US': 'MF search v2', 'zh-CN': 'MF 搜索更新' } } });
    await page.getByRole('button', { name: 'Clear cache and reload', exact: true }).click(); await page.getByTestId('sdk-i18n-client-value').filter({ hasText: 'MF search v2' }).waitFor();
    assert((await fetch(origin + '/docs/sdk/i18n').then(r => r.text())).includes('MF search v2'));
    await page.screenshot({ path: resolve(artifacts, 'translations-desktop.png'), fullPage: true });
  });
  await check('optional browser MF failure retains published SSR and explicit retry loads the selected capability', async () => {
    const fresh = await browser.newContext(), broken = await fresh.newPage();
    await broken.route('**/mf/shell/mf-manifest.json', route => route.fulfill({ status: 503, body: 'unavailable' }));
    await broken.goto(origin + '/en-US/blog/layered-composition'); await broken.getByRole('button', { name: 'Retry capabilities' }).waitFor();
    assert((await broken.locator('body').innerText()).includes('Private draft composition v2'));
    await broken.unroute('**/mf/shell/mf-manifest.json'); await broken.getByRole('button', { name: 'Retry capabilities' }).click();
    await broken.getByRole('button', { name: 'Retry capabilities' }).waitFor({ state: 'hidden' }); await fresh.close();
  });
  await check('selected Auth MF signs in and profile uses platform identity; two-tab logout removes private data', async () => {
    const userPassword = randomBytes(20).toString('hex');
    const signup = await context.request.post(origin + `/api/auth/realms/default-client/connections/${source.sourceKey}/register`, { data: { username: 'site_visitor', password: userPassword } }); assert.equal((await signup.json()).code, 200);
    await page.goto(origin + '/profile'); await page.getByRole('heading', { name: 'site_visitor', exact: true }).waitFor();
    const before = await context.cookies(), expired = await command('expired-client-access', { token: before.find(cookie => cookie.name === 'clientAccessToken').value });
    await context.addCookies([{ name: 'clientAccessToken', value: expired.token, url: origin, httpOnly: true }]);
    const renewed = await page.reload(); assert((await renewed.text()).includes('site_visitor'));
    assert.equal((await renewed.headersArray()).filter(header => header.name.toLowerCase() === 'set-cookie').length, 2);
    const after = await context.cookies();
    for (const name of ['clientAccessToken', 'clientRefreshToken']) assert.notEqual(before.find(cookie => cookie.name === name).value, after.find(cookie => cookie.name === name).value);
    const second = await context.newPage(); await second.goto(origin + '/profile'); await second.getByRole('heading', { name: 'site_visitor', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Sign out', exact: true }).last().click();
    await second.waitForURL(url => url.pathname === '/auth'); assert(!(await second.locator('body').innerText()).includes('site_visitor'));
    await page.goto(origin + '/auth?redirect=/profile'); await page.getByLabel('Username', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Sign in with password' }).click({ trial: true });
    await page.screenshot({ path: resolve(artifacts, 'sign-in.png'), fullPage: true });
    await page.getByLabel('Username', { exact: true }).fill('site_visitor'); await page.getByLabel('Password', { exact: true }).fill(userPassword);
    await page.getByRole('button', { name: 'Sign in with password' }).click(); await page.waitForURL(url => url.pathname === '/profile'); await page.getByRole('heading', { name: 'site_visitor', exact: true }).waitFor();
    await page.screenshot({ path: resolve(artifacts, 'profile-desktop.png'), fullPage: true }); await second.close();
  });
  await check('updated brand and all bilingual documentation remain rendered, searchable and responsive', async () => {
    site.copy['en-US'].name = 'Mosaic reference v2'; await api('site', { method: 'PUT', body: site });
    assert((await fetch(origin + '/en-US').then(r => r.text())).includes('Mosaic reference v2'));
    // The full documentation runner below checks every bilingual route without a duplicate scan here.
    await page.goto(origin + '/docs/sdk/i18n?locale=zh-CN'); await page.getByTestId('sdk-i18n-client-value').filter({ hasText: 'MF 搜索更新' }).waitFor(); await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: resolve(artifacts, 'documentation-mobile.png'), fullPage: true });
    assert.equal(errors.length, 0, errors.join('; '));
  });
  await check('unavailable optional browser Auth preserves public SSR without retaining the projected private identity', async () => {
    const blockedContext = await browser.newContext(); await blockedContext.addCookies(await context.cookies());
    const blockedPage = await blockedContext.newPage();
    await blockedPage.route('**/mf/auth/mf-manifest.json', route => route.fulfill({ status: 503, body: 'unavailable' }));
    await blockedPage.goto(origin + '/en-US/blog/layered-composition');
    await blockedPage.getByRole('button', { name: 'Retry capabilities' }).waitFor();
    const visible = await blockedPage.locator('body').innerText(); assert(visible.includes('Private draft composition v2')); assert(!visible.includes('site_visitor'));
    await blockedContext.close();
  });
  await check('reference site starts independently and the server-only ingress can select its external renderer', async () => {
    const sitePort = await freePort(), nextRequire = createRequire(resolve(root, 'packages/mosaic-site/package.json'));
    independent = spawn(process.execPath, [nextRequire.resolve('next/dist/bin/next'), 'start', '-p', String(sitePort), '-H', '127.0.0.1'], {
      cwd: resolve(root, 'packages/mosaic-site'), env: runtimeEnvironment, stdio: ['ignore', 'pipe', 'pipe'],
    });
    independent.stdout.on('data', value => { logs += value; }); independent.stderr.on('data', value => { logs += value; });
    const siteOrigin = `http://127.0.0.1:${sitePort}`;
    for (let i = 0; i < 80; i++) { try { if ((await fetch(siteOrigin + '/api/health')).ok) break; } catch {} await new Promise(resolve => setTimeout(resolve, 100)); }
    assert.equal((await fetch(siteOrigin + '/api/health').then(r => r.json())).role, 'reference-site');
    const { createPortal } = requireRoot(resolve(root, 'packages/optimus-next/dist/server'));
    externalIngress = createPortal({ apiBaseUrl: application.environment.MOSAIC_API_URL, siteUrl: siteOrigin });
    await new Promise(resolve => externalIngress.listen(0, '127.0.0.1', resolve));
    const response = await fetch(`http://127.0.0.1:${externalIngress.address().port}/en-US/blog/layered-composition`);
    assert.equal(response.status, 200); assert((await response.text()).includes('Private draft composition v2'));
  });
  await check('displayed MF SDK examples compile and execute the selected Node mappings against the isolated Core', async () => {
    const runner = spawn(process.execPath, [resolve(import.meta.dirname, 'check-doc-examples.mjs')], { cwd: root, env: runtimeEnvironment, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; runner.stdout.on('data', value => { output += value; }); runner.stderr.on('data', value => { output += value; });
    const [code] = await once(runner, 'exit'); assert.equal(code, 0, output); assert(output.includes('"compiledExamples":12'));
  });
  await check('documentation search/keyboard/TOC/mobile/theme and site locale soft navigation remain interactive', async () => {
    // Keep the real public 120/minute limiter intact; do not exhaust it with back-to-back suites.
    const remainingWindow = Math.max(0, 61_000 - (Date.now() - firstPageAt));
    if (remainingWindow) await new Promise(resolve => setTimeout(resolve, remainingWindow));
    for (const script of ['documentation-acceptance.mjs', 'locale-navigation-acceptance.mjs']) {
      const runner = spawn(process.execPath, [resolve(import.meta.dirname, script), origin], { cwd: root, env: runtimeEnvironment, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = ''; runner.stdout.on('data', value => { output += value; }); runner.stderr.on('data', value => { output += value; });
      const [code] = await once(runner, 'exit'); assert.equal(code, 0, `${script}: ${output}`);
      await writeFile(resolve(artifacts, script.replace('.mjs', '.log')), output);
    }
  });
  await writeFile(resolve(artifacts, 'verification.json'), JSON.stringify({ checks, errors, fixture: 'temporary Core/SQLite and actual local files/credentials; real selected MF/Next production/Node Portal' }, null, 2));
  await rm(resolve(artifacts, 'failure.log'), { force: true }); console.log(`P4 passed ${checks.length} checks`);
} catch (error) { await writeFile(resolve(artifacts, 'failure.log'), logs); throw error; }
finally {
  await browser?.close();
  if (externalIngress) { externalIngress.closeAllConnections(); await new Promise(resolve => externalIngress.close(resolve)); }
  if (zone) { zone.closeAllConnections(); await new Promise(resolve => zone.close(resolve)); }
  for (const process of [portal, independent]) if (process && process.exitCode === null) { process.kill('SIGTERM'); await once(process, 'exit'); }
  await application?.close(); if (core.exitCode === null) { try { await command('stop'); } catch { core.kill('SIGTERM'); } }
}
