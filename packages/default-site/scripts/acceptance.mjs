import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { cp, mkdir, readFile, readdir, writeFile, rm, symlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { once } from 'node:events';
import { randomBytes, randomUUID, createHmac, createHash } from 'node:crypto';
import { provisionDefaultSite } from '../../../scripts/lib/default-site-fixture.mjs';

const root = resolve(import.meta.dirname, '../../..'), artifacts = resolve(import.meta.dirname, '../artifacts/site-shell-closure');
const staging = resolve(root, 'packages', '.default-site-acceptance-' + randomUUID());
const siteDirectory = staging, portalDirectory = resolve(root, 'packages', '.mosaic-portal-acceptance-' + randomUUID());
await mkdir(artifacts, { recursive: true });
const requireRoot = createRequire(resolve(root, 'package.json')), requireCore = createRequire(resolve(root, 'packages/core/package.json'));
const { chromium } = requireRoot('playwright');
const environment = { ...Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]])), MOSAIC_INTERNAL_CALL_SECRET: randomBytes(32).toString('hex') };
const previewSecret = randomBytes(32).toString('hex');
const origin = `http://127.0.0.1:${await freePort()}`;
const core = fork(resolve(root, 'examples/shell-consumer/scripts/isolated-core.cjs'), [], { cwd: resolve(root, 'packages/core'), env: { ...environment, MOSAIC_PREVIEW_SECRET: previewSecret, MOSAIC_PORTAL_PUBLIC_URL: origin }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
let logs = '', port, application, portal, browser, independent, externalIngress, zone, localeBlog;
core.stdout.on('data', value => { logs += value; }); core.stderr.on('data', value => { logs += value; });
const checks = [], errors = [];
const check = async (name, run) => { await run(); checks.push({ name, passed: true }); console.log(`PASS ${name}`); };
// 页面集已迁出为可选业务(zone-content(split-c-end-business/consolidate-c-end-apps))。标记为可选的检查断言
// /blog/**、/docs/**、预览等迁移路径,需要组合里注册对应业务才成立(4.2 双组合联测覆盖);
// 未注册时打印 SKIP 说明并记录 skipped,不对当前树误报失败,也不把跳过当通过。
let optionalBusinesses = false;
const optionalCheck = async (name, run) => {
  if (!optionalBusinesses) { checks.push({ name, skipped: true }); console.log(`SKIP ${name} — 需注册对应业务(zone-content),4.2 双组合联测覆盖`); return; }
  await check(name, run);
};
function command(action, extra = {}) {
  const id = randomUUID(); return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { core.off('message', listen); reject(new Error('Fixture command timed out')); }, action === 'restart' ? 30_000 : 10_000);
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
function signPreview(article) { const body = JSON.stringify({ aud: 'article-preview', articleId: String(article.id), versionId: article.versionId, language: article.language, expiresAt: Date.now() + 60000 }); return Buffer.from(body).toString('base64url') + '.' + createHmac('sha256', previewSecret).update(body).digest('base64url'); }
async function startLocaleBlog(release) {
  const blogPort = await freePort(), baseUrl = `http://127.0.0.1:${blogPort}`, owner = 'deploy-locale-release-prod';
  const identity = await command('service-identity', { serviceKey: owner });
  localeBlog = spawn(process.execPath, [join(release, 'server.mjs')], { cwd: release, env: {
    ...environment, NODE_ENV: 'production', PORT: String(blogPort), MOSAIC_API_URL: `http://127.0.0.1:${port}/api`,
    MOSAIC_APP_ID: 'mosaic-blog', MOSAIC_SERVICE_KEY: owner, MOSAIC_SERVICE_IDENTITY_SECRET: identity.secret,
    BLOG_CATEGORY: 'site-acceptance', BLOG_PUBLIC_ORIGIN: origin, BLOG_COMMENT_DB: join(staging, 'locale-blog-comments.sqlite'),
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  localeBlog.stdout.on('data', value => { logs += value; }); localeBlog.stderr.on('data', value => { logs += value; });
  let ready = false;
  for (let i = 0; i < 50; i++) {
    if (localeBlog.exitCode !== null) throw new Error('Released blog exited; inspect acceptance log');
    try { if ((await fetch(baseUrl + '/healthz')).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert(ready, 'Released blog did not start');
  await command('deploy-fixture-url', { url: baseUrl });
  const deploy = (path, body, token = adminToken) => api('system/deploy/' + path, { method: 'POST', body, token });
  const target = await deploy('targets', { name: 'locale-fixture-target', driverKey: 'fake', baseUrl: 'fake://locale-fixture', credentialToken: 'fixture-only' });
  const source = await deploy('code-sources', { name: 'locale-fixture-source', kind: 'git-url' });
  const manifestYaml = [
    'name: locale-release', 'domains:', '  prod: locale-release.example.test', 'services:',
    '  - key: web', '    source: { type: git, url: "https://git.example.test/locale-release.git" }',
    '    build: { pack: dockerfile }', '    healthCheck: /healthz', 'grants:',
    '  - { code: "shell-config:read", reason: "Consume selected locale and comment messages SDKs" }',
    '  - { code: "auth:introspect", reason: "Verify comment review authority" }', '',
  ].join('\n');
  const app = await deploy('apps', { codeSourceId: String(source.codeSourceId), repoRef: 'fixture/locale', manifestYaml, serviceScope: 'mosaic-blog' });
  const { editorAccount } = await command('prepare');
  await command('permissions', { perms: ['platform:deploy:read', 'deploy:prod:locale-release'] });
  const { TEST_ADMIN_PASSWORD } = requireCore('./dist/src/shared/testing/credentials.js');
  const operator = await api('login', { method: 'POST', token: null, body: { account: editorAccount, password: TEST_ADMIN_PASSWORD } });
  const operatorToken = operator.accessToken.startsWith('Bearer ') ? operator.accessToken : 'Bearer ' + operator.accessToken;
  const attempt = await deploy(`apps/${app.appId}/deploy`, { envName: 'prod', targetId: String(target.targetId) }, operatorToken);
  assert.equal(attempt.deployment.attemptPhase, 'healthy');
  await deploy(`apps/${app.appId}/integration/approve`, { envName: 'prod', deploymentId: String(attempt.deployment.deploymentId) });
  await api('system/services', { method: 'POST', body: { key: 'mosaic-blog-pages', scope: 'mosaic-blog-pages', name: 'Blog pages',
    baseUrl, entryType: 'zone', pathPattern: '/:locale/blog/*', enabled: true, gatewayTargets: { page: { serviceKey: owner, basePath: '' } } } });
  await api('system/services', { method: 'POST', body: { key: 'mosaic-blog-public-pages', scope: 'mosaic-blog-public-pages', name: 'Blog',
    baseUrl, entryType: 'zone', pathPattern: '/blog/*', enabled: true, gatewayTargets: { page: { serviceKey: owner, basePath: '/blog' } } } });
  assert.equal((await fetch(baseUrl + '/blog')).status, 403);
  assert.equal((await fetch(baseUrl + '/blog/_assets/blog-auth.js')).status, 403);
  await api('system/services', { method: 'POST', body: { key: 'mosaic-blog-comments', scope: 'mosaic-blog-comments', name: 'Blog comments',
    baseUrl: baseUrl + '/manage/comments', embedUrl: baseUrl + '/manage/comments/', entryType: 'embed', trustLevel: 'third-party',
    permCode: 'mosaic-blog-comments:comments:read', enabled: true, gatewayTargets: { admin: { serviceKey: owner, basePath: '/manage/comments' } } } });
  const profiles = {};
  for (const target of ['node', 'browser']) {
    const bindings = {};
    for (const [id, producer, expose, capability] of [
      ['shell', 'shell', './runtime'], ['http', 'shell', './http', 'platform.http'], ['auth', 'auth', './sdk', 'auth.client'],
      ['locale', 'shell', './locale', 'platform.locale'],
      ...(target === 'node' ? [['articles', 'content', './articles', 'content.articles'], ['i18n', 'content', './sdk', 'i18n.messages']] : []),
    ]) {
      const key = `${owner}-${id}-${target}`;
      const entry = target === 'node'
        ? `${application.mf.origin}/mf/${producer === 'content' ? 'i18n' : producer}/mf-manifest.json`
        : `${origin}/mf/${producer}/mf-manifest.json`;
      await api('system/federation/modules', { method: 'POST', body: { key, name: key, target, entry, expose, enabled: true } });
      if (capability) bindings[capability] = key;
    }
    profiles[target] = { shell: `${owner}-shell-${target}`, bindings };
  }
  await api('system/federation/applications/mosaic-blog', { method: 'PUT', body: {
    appId: 'mosaic-blog', name: 'Released blog', enabled: true, ownerServiceKey: owner, entryServiceKeys: ['mosaic-blog-comments'], expectedRevision: 0, ...profiles,
  } });
}
async function buildIsolatedSite() {
  await mkdir(siteDirectory, { recursive: true, mode: 0o700 });
  const source = resolve(root, 'packages/default-site');
  // Next always reads env files in its app directory. Copy only known source files.
  // tailwind.config.js 必拷:globals.css 的 Tailwind v4 @config 指向它,缺失即构建失败。
  for (const name of ['src', 'test', 'public', 'package.json', 'tsconfig.json', 'next-env.d.ts', 'next.config.ts', 'postcss.config.mjs', 'tailwind.config.js']) {
    await cp(join(source, name), join(siteDirectory, name), { recursive: true });
  }
  await symlink(join(source, 'node_modules'), join(siteDirectory, 'node_modules'), 'dir');
  await rm(join(siteDirectory, 'public/mf'), { recursive: true, force: true });
  for (const [producer, pkg] of [['shell', 'shell'], ['content', 'client-sdk'], ['auth', 'auth-sdk']]) {
    await cp(resolve(root, 'packages', pkg, 'dist/mf/browser'), join(siteDirectory, 'public/mf', producer), { recursive: true });
  }
  const nextRequire = createRequire(join(siteDirectory, 'package.json'));
  const build = spawn(process.execPath, [nextRequire.resolve('next/dist/bin/next'), 'build', '--webpack'], {
    cwd: siteDirectory, env: { ...environment, NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = ''; build.stdout.on('data', data => { output += data; }); build.stderr.on('data', data => { output += data; });
  const [code] = await once(build, 'exit');
  await writeFile(resolve(artifacts, 'site-build.log'), output);
  assert.equal(code, 0, 'Isolated production site build failed; inspect site-build.log');
  // Exercise the actual default Portal custom-server composition against that clean app.
  await mkdir(portalDirectory, { recursive: true, mode: 0o700 });
  const portalSource = resolve(root, 'packages/portal');
  for (const name of ['dist', 'package.json']) await cp(join(portalSource, name), join(portalDirectory, name), { recursive: true });
  await mkdir(join(portalDirectory, 'node_modules/@mosaic-base'), { recursive: true });
  for (const entry of await readdir(join(portalSource, 'node_modules'))) {
    if (entry === '@mosaic-base') continue;
    await symlink(join(portalSource, 'node_modules', entry), join(portalDirectory, 'node_modules', entry), 'dir');
  }
  for (const entry of await readdir(join(portalSource, 'node_modules/@mosaic-base'))) {
    await symlink(entry === 'default-site' ? siteDirectory : join(portalSource, 'node_modules/@mosaic-base', entry),
      join(portalDirectory, 'node_modules/@mosaic-base', entry), 'dir');
  }
  assert(!(await readdir(siteDirectory)).some(name => name.startsWith('.env')));
  return JSON.parse(await readFile(join(siteDirectory, 'package.json'), 'utf8')).name;
}
try {
  port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Core startup timed out')), 90000);
    core.on('message', message => { if (message.type === 'ready') { clearTimeout(timer); resolve(message.port); } else if (message.type === 'failure') { clearTimeout(timer); reject(new Error(message.error)); } });
    core.once('exit', () => { clearTimeout(timer); reject(new Error('Core exited')); });
  });
  const password = randomBytes(20).toString('hex');
  await api('setup/initialize', { method: 'POST', body: { account: 'admin', password, siteName: 'Default site acceptance' } });
  const login = await api('login', { method: 'POST', body: { account: 'admin', password,  } });
  adminToken = login.accessToken.startsWith('Bearer ') ? login.accessToken : `Bearer ${login.accessToken}`;
  application = await provisionDefaultSite({ apiUrl: `http://127.0.0.1:${port}/api`, token: adminToken, origin, upgradeLocale: true, getIdentity: serviceKey => command('service-identity', { serviceKey }) });
  zone = createHttpServer((req, res) => {
    const chunks = []; req.on('data', value => chunks.push(value)); req.on('end', () => {
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ url: req.url, method: req.method, body: Buffer.concat(chunks).toString(),
        gateway: req.headers['x-mosaic-gateway'], plane: req.headers['x-mosaic-plane'], cookie: req.headers.cookie || '' }));
    });
  });
  await new Promise(resolve => zone.listen(0, '127.0.0.1', resolve));
  const zoneConfig = { key: 'site-zone', name: 'Routing-only fixture', baseUrl: `http://127.0.0.1:${zone.address().port}`, entryType: 'zone', scope: 'site-zone', pathPattern: '/site-zone/*',
    gatewayTargets: { page: { serviceKey: 'site-zone', basePath: '/site-zone' } }, enabled: true };
  const zoneConfiguration = await api('system/services', { method: 'POST', body: zoneConfig });
  let siteState = await api('site'); const site = siteState.config; site.publicUrl = origin; site.copy['en-US'].name = 'Mosaic reference v1'; site.copy['zh-CN'].name = '马赛克参考站';
  siteState = await api('site', { method: 'PUT', body: {config:site,expectedRevision:siteState.revision} });
  const { list: messages } = await api('system/i18n/entries?namespace=portal');
  const searchWord = messages.find(row => row.key === 'blog.searchPlaceholder');
  const entry = await api('system/i18n/entries/' + searchWord.id, { method: 'PUT', body: {
    expectedRevision: searchWord.rowRevision, translations: { 'en-US': 'MF search v1', 'zh-CN': 'MF 搜索词条' },
  } });
  const category = await api('category', { method: 'POST', body: { name: 'Site acceptance', code: 'site-acceptance' } });
  const sharp = requireCore('sharp'), bytes = await sharp({ create: { width: 96, height: 64, channels: 3, background: '#3868bf' } }).png().toBuffer();
  async function upload(accessType, name) {
    const form = new FormData(); form.set('business', 'article-image'); form.set('purpose', 'article-image'); form.set('uploadId', randomUUID()); form.set('accessType', accessType); form.set('file', new Blob([bytes], { type: 'image/png' }), name);
    const response = await fetch(origin + '/api/files/upload', { method: 'POST', headers: { Authorization: adminToken }, body: form });
    const result = await response.json(); assert.equal(result.code, 200); return result.data[0];
  }
  const source = await api('auth/onboarding/sources', { method: 'POST', body: { providerKind: 'username-password', displayName: 'Site local sign-in', values: { allowUsername: true, allowEmail: false, allowPhone: false, registrationEnabled: true, minimumPasswordLength: 10, maximumPasswordLength: 128 } } });
  await api(`auth/control/connections/${source.sourceKey}/status`, { method: 'POST', body: { enabled: true } });
  await api('auth/control/realms/default-client/connections', { method: 'POST', body: { connectionId: String(source.source.connectionId), enabled: true, isDefault: true } });
  const runtimeEnvironment = { ...environment, ...application.environment, NODE_ENV: 'production', PORT: new URL(origin).port, MOSAIC_LISTEN_HOST: '127.0.0.1', MOSAIC_PORTAL_PUBLIC_URL: origin };
  await check('current default site builds without checkout env and runs in the actual default Portal composition', async () => {
    assert.equal(await buildIsolatedSite(), '@mosaic-base/default-site');
  });
  if (process.env.MOSAIC_LOCALE_BLOG_RELEASE) await startLocaleBlog(resolve(process.env.MOSAIC_LOCALE_BLOG_RELEASE));
  portal = spawn(process.execPath, [join(portalDirectory, 'dist/main.js'), '--embedded-site'], { cwd: staging, env: runtimeEnvironment, stdio: ['ignore', 'pipe', 'pipe'] });
  portal.stdout.on('data', value => { logs += value; }); portal.stderr.on('data', value => { logs += value; });
  for (let i = 0; i < 100; i++) {
    if (portal.exitCode !== null) throw new Error('Portal exited; inspect acceptance log');
    try { if ((await fetch(origin + '/api/health', { signal: AbortSignal.timeout(5000) })).ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const publicFile = await upload('public', 'Reference blue.png'), privateFile = await upload('private', 'Reference private.png');
  let article = await api('article', { method: 'POST', body: { commandId: randomUUID(), title: 'Layered composition v1', slug: 'layered-composition', categoryId: Number(category.id), language: 'en-US', content: `<p>Real published composition body v1</p><img src="${publicFile.url}" alt="Reference diagram">`, coverImages: [publicFile.url], seoTitle: 'MF composition SEO' } });
  article = await api(`article/${article.id}/publish`, { method: 'POST', body: { commandId: randomUUID(), expectedRevision: article.editRevision, versionId: article.versionId } });
  let translated = await api('article', { method: 'POST', body: { commandId: randomUUID(), title: '分层组合设计', slug: 'fenceng-zuhe', categoryId: Number(category.id), language: 'zh-CN', translationGroup: article.translationGroup, content: '<p>真实中文发布正文</p>' } });
  translated = await api(`article/${translated.id}/publish`, { method: 'POST', body: { commandId: randomUUID(), expectedRevision: translated.editRevision, versionId: translated.versionId } });
  browser = await chromium.launch(); const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  // 可选业务探测:blog 页面集已迁出,只有组合里注册了 zone-content 才有 /en-US/blog/**。
  optionalBusinesses = !localeBlog && (await fetch(origin + '/en-US/blog/layered-composition')).status === 200;
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  const firstPageAt = Date.now();
  const page = await context.newPage(), requests = []; page.on('request', request => requests.push(new URL(request.url()).pathname));
  await check('real internal Zone directory and Core Gateway preserve deep paths/query/body, strip refresh Cookie and reject a cached disabled route', async () => {
    const response = await fetch(origin + '/site-zone/deep/path?filter=one', { method: 'POST', headers: { Cookie: 'clientRefreshToken=must-not-reach-zone; publicPreference=light' }, body: 'zone request bytes' });
    assert.equal(response.status, 200); const data = await response.json();
    assert.equal(data.url, '/site-zone/deep/path?filter=one'); assert.equal(data.method, 'POST'); assert.equal(data.body, 'zone request bytes');
    assert.equal(data.gateway, '1'); assert.equal(data.plane, 'page'); assert(!data.cookie.includes('clientRefreshToken')); assert(data.cookie.includes('publicPreference=light'));
    await api('system/services/site-zone', { method: 'PUT', body: { ...zoneConfig, enabled: false, expectedServiceId: zoneConfiguration.id, expectedRevision: zoneConfiguration.configurationRevision } });
    assert.equal((await fetch(origin + '/site-zone/deep/path')).status, 404);
  });
  if (localeBlog) await check('standalone released blog uses platform translations while preserving its Chinese article route', async () => {
    const url = origin + '/zh-CN/blog/fenceng-zuhe';
    const fallback = await fetch(url, { headers: { Cookie: 'mosaic_locale=en-US' } });
    assert.equal(fallback.status, 200);
    assert.match(await fallback.text(), /id="comments" lang="en-US".*?>Comments<\/h2>/s);
    const entry = await api('system/i18n/entries', { method: 'POST', body: {
      namespace: 'mosaic-blog', key: 'comments.heading', translations: { 'en-US': 'Blog feedback', 'zh-CN': '博客读者反馈' },
    } });
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } });
    try {
      const reader = await context.newPage();
      await reader.goto(origin + '/');
      await reader.getByTestId('site-language-trigger').click();
      await reader.locator('[role="menuitemradio"][lang="en-US"]').click();
      await reader.locator('html[lang="en-US"]').waitFor();
      const rendered = await reader.goto(url);
      assert.equal(rendered.status(), 200);
      assert.match(rendered.headers()['cache-control'], /private.*no-store/);
      assert.equal(await reader.locator('html').getAttribute('lang'), 'zh-CN');
      assert.equal(await reader.locator('#comments').getAttribute('lang'), 'en-US');
      await reader.getByRole('heading', { name: '分层组合设计' }).waitFor();
      await reader.getByRole('heading', { name: 'Blog feedback' }).waitFor();
      await api(`system/i18n/entries/${entry.id}`, { method: 'PUT', body: {
        expectedRevision: entry.rowRevision, translations: { 'en-US': '<em>Readers & "comments"</em>', 'zh-CN': '更新后的反馈' },
      } });
      await reader.reload();
      await reader.getByRole('heading', { name: '<em>Readers & "comments"</em>', exact: true }).waitFor();
      assert.equal(await reader.locator('#comments-heading em').count(), 0);
      assert.equal(reader.url(), url);
      const denied = await context.request.post(origin + '/api/mosaic-blog/comments/zh-CN/fenceng-zuhe', {
        headers: { Origin: origin }, form: { body: 'Anonymous cannot comment' },
      });
      assert.equal(denied.status(), 401);
      const signup = await context.request.post(origin + `/api/auth/realms/default-client/connections/${source.sourceKey}/register`, {
        data: { username: 'locale_blog_reader', password: randomBytes(20).toString('hex') },
      });
      assert.equal((await signup.json()).code, 200);
      await reader.reload();
      assert.equal(await reader.locator('#comments form').getAttribute('action'), '/api/mosaic-blog/comments/zh-CN/fenceng-zuhe');
      const body = 'Localized comment for the Chinese article';
      await reader.locator('#comment-body').fill(body);
      await reader.getByRole('button', { name: 'Submit comment', exact: true }).click();
      await reader.getByText('Comment submitted for review.', { exact: true }).waitFor();
      assert(!(await fetch(url).then(response => response.text())).includes(body));
      const delegation = await api('auth/embed/mosaic-blog-comments/session', { method: 'POST', body: {} });
      const adminPath = `http://127.0.0.1:${port}/admin/mosaic-blog-comments/api/comments`;
      const authorization = { Authorization: 'Bearer ' + delegation.token };
      const pending = await fetch(adminPath + '?status=pending', { headers: authorization });
      assert.equal(pending.status, 200);
      const submitted = (await pending.json()).items.find(item => item.body === body);
      assert.equal(submitted?.locale, 'zh-CN');
      const approved = await fetch(adminPath + '/' + submitted.id, { method: 'POST', headers: {
        ...authorization, 'Content-Type': 'application/json',
      }, body: JSON.stringify({ action: 'approve', revision: submitted.revision }) });
      assert.equal(approved.status, 200);
      assert((await fetch(url).then(response => response.text())).includes(body));
      assert(!(await fetch(origin + '/en-US/blog/layered-composition').then(response => response.text())).includes(body));
    } finally { await context.close(); }
  });
  if (localeBlog) await check('neutral blog URLs switch in place, retry failed content reads, and keep comments and drafts attached to their article', async () => {
    const publish = async (title, slug, language) => {
      const draft = await api('article', { method: 'POST', body: { commandId: randomUUID(), title, slug, categoryId: Number(category.id), language, content: `<p>${title}</p>` } });
      return api(`article/${draft.id}/publish`, { method: 'POST', body: { commandId: randomUUID(), expectedRevision: draft.editRevision, versionId: draft.versionId } });
    };
    const original = await publish('仅有中文', 'same-slug', 'zh-CN');
    await publish('Unrelated English article', 'same-slug', 'en-US');
    await api('system/i18n/entries', { method: 'POST', body: { namespace: 'mosaic-blog', key: 'blog.title',
      translations: { 'zh-CN': '发布博客', 'en-US': '<strong>Release & notes</strong>' } } });
    const detail = origin + '/blog/' + translated.id;
    const viewType = 'application/vnd.mosaic.blog+json';
    const fragment = await fetch(detail, { headers: { Accept: viewType, Cookie: 'mosaic_locale=en-US' } });
    assert.equal(fragment.status, 200);
    assert.match(fragment.headers.get('content-type'), /^application\/vnd\.mosaic\.blog\+json/);
    assert.match(fragment.headers.get('cache-control'), /private.*no-store/);
    const blogView = await fragment.json();
    assert.equal(blogView.locale, 'en-US');
    assert.match(blogView.main, /<article lang="en-US">/);
    assert(!blogView.main.includes('<!doctype html>') && !blogView.main.includes('comment-form'));
    const originalResponse = await fetch(origin + '/blog/' + original.id, { headers: { 'Accept-Language': 'en-US' } });
    assert.equal(originalResponse.status, 200);
    const originalHtml = await originalResponse.text();
    assert.match(originalHtml, /published original is shown/);
    assert.match(originalHtml, /<article lang="zh-CN">.*?仅有中文/s);
    assert(!originalHtml.includes('Unrelated English article'));
    assert.equal((await fetch(origin + '/blog/999999999')).status, 404);
    const context = await browser.newContext({ locale: 'zh-CN' });
    try {
      const reader = await context.newPage(), requested = [];
      reader.on('request', request => requested.push(new URL(request.url()).pathname));
      await reader.goto(origin + '/');
      await reader.locator('header a[href="/blog"]').first().click();
      await reader.waitForURL(origin + '/blog');
      await reader.getByRole('heading', { name: '发布博客' }).waitFor();
      await reader.locator(`main a[href="/blog/${translated.id}"]`).waitFor();
      assert(!requested.some(path => path.startsWith('/api/auth/')));
      const picker = reader.locator('[data-blog-locale]');
      const chooseLanguage = async locale => {
        const option = picker.locator(`button[lang="${locale}"]`);
        if (!await option.isVisible()) await picker.locator('summary').click();
        await option.click();
      };
      const changeLanguage = async (locale, heading) => {
        const previous = reader.url();
        const before = await reader.evaluate(() => window.blogDocument = crypto.randomUUID());
        const save = reader.waitForResponse(response => response.url() === origin + '/api/public/locale' && response.request().method() === 'PUT');
        await chooseLanguage(locale);
        assert.equal((await save).status(), 200);
        await reader.getByRole('heading', { name: heading, exact: true }).waitFor();
        assert.equal(reader.url(), previous);
        assert.equal(await reader.evaluate(() => window.blogDocument), before);
      };
      const rejectSave = route => route.request().method() === 'PUT' ? route.fulfill({ status: 503 }) : route.continue();
      await reader.route('**/api/public/locale', rejectSave);
      await chooseLanguage('en-US');
      await picker.getByText('保存语言失败，请重试。', { exact: true }).waitFor();
      assert.equal(reader.url(), origin + '/blog');
      assert.equal(await picker.locator('button[lang="zh-CN"]').getAttribute('aria-pressed'), 'true');
      assert(!(await context.cookies()).some(cookie => cookie.name === 'mosaic_locale'));
      await reader.unroute('**/api/public/locale', rejectSave);
      const rejectView = route => route.request().headers().accept === viewType ? route.fulfill({ status: 503 }) : route.continue();
      await reader.route(origin + '/blog', rejectView);
      await chooseLanguage('en-US');
      await picker.getByText('语言已保存，但内容加载失败。请重新选择该语言以重试。', { exact: true }).waitFor();
      assert.equal(await reader.locator('html').getAttribute('lang'), 'zh-CN');
      assert.equal((await context.cookies()).find(cookie => cookie.name === 'mosaic_locale')?.value, 'en-US');
      await reader.unroute(origin + '/blog', rejectView);
      const retryDocument = await reader.evaluate(() => window.blogDocument = crypto.randomUUID());
      let retryWrites = 0;
      const countWrites = req => { if (req.url() === origin + '/api/public/locale' && req.method() === 'PUT') retryWrites++; };
      reader.on('request', countWrites);
      await chooseLanguage('en-US');
      await reader.getByRole('heading', { name: '<strong>Release & notes</strong>', exact: true }).waitFor();
      assert.equal(await reader.evaluate(() => window.blogDocument), retryDocument);
      assert.equal(retryWrites, 0);
      reader.off('request', countWrites);
      assert.equal(await reader.locator('h1 strong').count(), 0);
      await reader.locator(`main a[href="/blog/${article.id}"]`).waitFor();
      await reader.getByRole('link', { name: 'Layered composition v1', exact: true }).click();
      await reader.waitForURL(origin + '/blog/' + article.id);
      await changeLanguage('zh-CN', '分层组合设计');
      await reader.getByRole('link', { name: '返回文章列表', exact: true }).click();
      await reader.getByRole('link', { name: '分层组合设计' }).click();
      await reader.waitForURL(detail);
      await reader.locator('article[lang="zh-CN"]').waitFor();
      await changeLanguage('en-US', 'Layered composition v1');
      await reader.locator('article[lang="en-US"]').waitFor();
      const password = randomBytes(20).toString('hex'), username = 'neutral_blog_reader';
      const signup = await context.request.post(origin + `/api/auth/realms/default-client/connections/${source.sourceKey}/register`, { data: { username, password } });
      assert.equal((await signup.json()).code, 200);
      await context.clearCookies({ name: 'clientAccessToken' });
      await context.clearCookies({ name: 'clientRefreshToken' });
      await reader.reload();
      await reader.getByRole('link', { name: 'Sign in to comment' }).click();
      const dialog = reader.getByRole('dialog', { name: 'Sign in to Mosaic' });
      await dialog.getByLabel(/^(Username|用户名)$/i).fill(username);
      await dialog.getByLabel(/^(Password|密码)$/i).fill(password);
      await dialog.locator('form button[type=submit]').last().click();
      const form = reader.locator('#comments .comment-form');
      assert.equal(await form.getAttribute('action'), `/api/mosaic-blog/comments/en-US/layered-composition?returnArticle=${translated.id}`);
      const body = 'Neutral comment for the English peer';
      const editor = reader.locator('#comment-body');
      await editor.fill(body);
      await changeLanguage('zh-CN', '分层组合设计');
      assert.equal(await form.getAttribute('action'), `/api/mosaic-blog/comments/zh-CN/fenceng-zuhe?returnArticle=${translated.id}`);
      assert.equal(await editor.inputValue(), '');
      await editor.fill('中文独立草稿');
      await changeLanguage('en-US', 'Layered composition v1');
      assert.equal(await editor.inputValue(), body);
      await reader.getByRole('button', { name: 'Submit comment', exact: true }).click();
      await reader.getByText('Comment submitted for review.', { exact: true }).waitFor();
      assert.equal(reader.url(), detail + '?comment=pending#comments');
      assert(!(await reader.content()).includes(body));
      const delegation = await api('auth/embed/mosaic-blog-comments/session', { method: 'POST', body: {} });
      const adminPath = `http://127.0.0.1:${port}/admin/mosaic-blog-comments/api/comments`, headers = { Authorization: 'Bearer ' + delegation.token };
      const pending = await fetch(adminPath + '?status=pending', { headers });
      const submitted = (await pending.json()).items.find(item => item.body === body);
      assert.equal(submitted?.locale, 'en-US');
      assert.equal(String(submitted.article_id), String(article.id));
      const approved = await fetch(adminPath + '/' + submitted.id, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'approve', revision: submitted.revision }) });
      assert.equal(approved.status, 200);
      await reader.reload();
      await reader.getByText(body, { exact: true }).waitFor();
      await changeLanguage('zh-CN', '分层组合设计');
      assert.equal(await reader.getByText(body, { exact: true }).count(), 0);
    } finally { await context.close(); }
  });
  await check('separate Portal and default application serve real SSR, SEO and public MF without Auth requests', async () => {
    const clientRead = page.waitForResponse(response => response.url().includes('/mf/shell/mf-manifest.json') && response.ok());
    const response = await page.goto(origin + '/'); assert.equal(response.status(), 200);
    const html = await response.text(); assert(html.includes('Mosaic reference v1')); assert(!html.includes(application.mf.origin)); assert(!html.includes(`127.0.0.1:${port}`)); assert(!html.includes('47729/ws')); assert(!html.includes('HarnessScript'));
    await clientRead;
    assert(!requests.some(path => path.startsWith('/api/auth/'))); assert(requests.some(path => path.startsWith('/mf/shell/')));
    assert.equal(new URL(await page.locator('link[rel=canonical]').getAttribute('href')).href, origin + '/');
    await page.screenshot({ path: resolve(artifacts, 'home-desktop.png'), fullPage: true });
  });
  await check('real browser stores the locale and both anonymous HTML and hydration keep the same address', async () => {
    const localeApi = origin + '/api/public/locale';
    const detected = await fetch(localeApi, { headers: { 'Accept-Language': 'zh' } });
    assert.equal(detected.status, 200); assert.equal(detected.headers.get('set-cookie'), null);
    assert.equal((await detected.json()).data.locale, 'zh-CN');
    const invalid = await fetch(localeApi, { method: 'PUT', headers: { Origin: origin.replace('127.0.0.1', 'localhost'), 'Content-Type': 'application/json' }, body: JSON.stringify({ locale: 'zh-CN' }) });
    assert.equal(invalid.status, 403); assert.equal(invalid.headers.get('set-cookie'), null);
    const zh = await fetch(origin + '/', { headers: { 'Accept-Language': 'zh-CN' }, redirect: 'manual' });
    assert.equal(zh.status, 200); assert.match(zh.headers.get('cache-control'), /no-store/); assert.match(await zh.text(), /<html lang="zh-CN"/);
    const en = await fetch(origin + '/', { headers: { 'Accept-Language': 'ja-JP' }, redirect: 'manual' });
    assert.equal(en.status, 200); assert.match(await en.text(), /<html lang="en-US"/);
    const isolated = await browser.newContext({ locale: 'en-US', viewport: { width: 1440, height: 1000 } });
    try {
      const localePage = await isolated.newPage();
      await localePage.goto(origin + '/?locale-check=1#saved');
      const before = await localePage.evaluate(() => window.siteDocument = crypto.randomUUID());
      await localePage.getByTestId('site-language-trigger').click();
      const saved = localePage.waitForResponse(response => response.url() === localeApi && response.request().method() === 'PUT');
      await localePage.locator('[role="menuitemradio"][lang="zh-CN"]').click();
      assert.equal((await saved).status(), 200);
      await localePage.locator('html[lang="zh-CN"]').waitFor();
      await localePage.locator('header').getByText('马赛克参考站', { exact: true }).first().waitFor();
      assert.equal(await localePage.evaluate(() => window.siteDocument), before);
      assert.equal(localePage.url(), origin + '/?locale-check=1#saved');
      const cookie = (await isolated.cookies()).find(cookie => cookie.name === 'mosaic_locale');
      assert(cookie?.httpOnly && cookie.path === '/' && cookie.sameSite === 'Lax');
      const selected = await isolated.request.get(localeApi, { headers: { 'Accept-Language': 'en-US' } });
      assert.deepEqual(await selected.json().then(body => [body.data.locale, body.data.source]), ['zh-CN', 'preference']);
      await localePage.reload();
      assert.equal(await localePage.locator('html').getAttribute('lang'), 'zh-CN');
      await localePage.goto(origin + '/missing-locale-route');
      await localePage.getByRole('heading', { name: '页面未找到' }).waitFor();
      assert.equal((await isolated.request.get(origin + '/manifest.webmanifest').then(r => r.json())).start_url, '/');
    } finally { await isolated.close(); }
  });
  await check('the home and 404 remain readable in English when site language and branding reads fail', async () => {
    await command('site-read-unavailable', { unavailable: true });
    try {
      const response = await fetch(origin + '/', { headers: { 'Accept-Language': 'zh-CN' } });
      assert.equal(response.status, 200);
      assert.match(await response.text(), /<html lang="en-US"/);
      const notFound = await fetch(origin + '/missing-while-site-unavailable');
      assert.equal(notFound.status, 404);
      assert.match(await notFound.text(), /Page Not Found/);
    } finally { await command('site-read-unavailable', { unavailable: false }); }
  });
  await check('locale bindings and public preferences survive a real Core restart on the retained database', async () => {
    const path = 'system/federation/applications/mosaic-default-site';
    const before = await api(path);
    assert(before.node.bindings['platform.locale'] && before.browser.bindings['platform.locale']);
    await command('restart');
    const after = await api(path);
    assert.deepEqual(after, before);
    const response = await fetch(origin + '/', { headers: { Cookie: 'mosaic_locale=zh-CN', 'Accept-Language': 'en-US' } });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<html lang="zh-CN"/);
  });
  await optionalCheck('published articles and translated peers render in original HTML; missing language and content return 404', async () => {
    const response = await page.goto(origin + '/en-US/blog/layered-composition'); assert.equal(response.status(), 200);
    const html = await response.text(); assert(html.includes('Real published composition body v1')); assert(html.includes('MF composition SEO'));
    assert(html.includes('/zh-CN/blog/fenceng-zuhe')); assert.equal(await page.locator('html').getAttribute('lang'), 'en-US');
    assert.equal((await fetch(origin + '/en-US/blog/not-present')).status, 404); assert.equal((await fetch(origin + '/fr-FR/blog')).status, 404);
    await page.screenshot({ path: resolve(artifacts, 'article-desktop.png'), fullPage: true });
    await page.goto(origin + '/en-US/blog'); await page.screenshot({ path: resolve(artifacts, 'blog-list-desktop.png'), fullPage: true });
    await page.goto(origin + '/en-US/blog/layered-composition');
  });
  await optionalCheck('Portal preserves uploaded PNG bytes/MIME; articles consume the same URL and private media stays denied', async () => {
    const response = await fetch(new URL(publicFile.url, origin)); assert.equal(response.status, 200); assert.match(response.headers.get('content-type'), /image\/png/);
    assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'), createHash('sha256').update(bytes).digest('hex'));
    assert([401, 403, 404].includes((await fetch(new URL(privateFile.url, origin))).status));
    assert(await page.locator('img').filter({ visible: true }).count() > 0);
    await page.waitForFunction(() => [...document.images].some(image => image.complete && image.naturalWidth === 96));
  });
  await optionalCheck('draft edits stay private, selected article MF serves authorized preview, and republishing updates SSR/sitemap', async () => {
    article = await api(`article/${article.id}`, { method: 'PUT', body: { commandId: randomUUID(), expectedRevision: article.editRevision, title: 'Layered composition v2', content: '<p>Private draft composition v2</p>' } });
    assert((await fetch(origin + '/en-US/blog/layered-composition').then(r => r.text())).includes('Real published composition body v1'));
    assert.equal((await fetch(origin + `/en-US/preview/${article.id}`)).status, 404);
    assert.equal((await fetch(origin + `/en-US/preview/${article.id}?token=invalid`)).status, 404);
    const preview = await fetch(origin + `/en-US/preview/${article.id}?token=${signPreview(article)}`); assert.equal(preview.status, 200); assert((await preview.text()).includes('Private draft composition v2'));
    await page.goto(origin + `/en-US/preview/${article.id}?token=${signPreview(article)}`);
    await page.screenshot({ path: resolve(artifacts, 'authorized-preview.png'), fullPage: true });
    article = await api(`article/${article.id}/publish`, { method: 'POST', body: { commandId: randomUUID(), expectedRevision: article.editRevision, versionId: article.versionId } });
    const updated = await fetch(origin + '/en-US/blog/layered-composition').then(r => r.text()); assert(updated.includes('Private draft composition v2')); assert(!updated.includes('Real published composition body v1'));
    const sitemap = await fetch(origin + '/sitemap.xml').then(r => r.text()); assert(!sitemap.includes('/en-US/blog/layered-composition')); assert(!sitemap.includes('/preview/'));
    translated = await api(`article/${translated.id}/archive`, { method: 'POST', body: { commandId: randomUUID(), expectedRevision: translated.editRevision } }); assert.equal((await fetch(origin + '/zh-CN/blog/fenceng-zuhe')).status, 404);
  });
  await optionalCheck('managed translations update real MF SSR/CSR and public readers send no Cookie', async () => {
    await page.goto(origin + '/docs/sdk/i18n'); await page.getByTestId('sdk-i18n-client-value').filter({ hasText: 'MF search v1' }).waitFor();
    assert.equal(await page.getByTestId('sdk-i18n-value').textContent(), 'MF search v1');
    await api(`system/i18n/entries/${entry.id}`, { method: 'PUT', body: { expectedRevision: entry.rowRevision, translations: { 'en-US': 'MF search v2', 'zh-CN': 'MF 搜索更新' } } });
    await page.getByRole('button', { name: 'Refresh current language', exact: true }).click(); await page.getByTestId('sdk-i18n-client-value').filter({ hasText: 'MF search v2' }).waitFor();
    assert((await fetch(origin + '/docs/sdk/i18n').then(r => r.text())).includes('MF search v2'));
    await page.screenshot({ path: resolve(artifacts, 'translations-desktop.png'), fullPage: true });
  });
  await optionalCheck('optional browser MF failure retains published SSR and explicit retry loads the selected capability', async () => {
    const fresh = await browser.newContext(), broken = await fresh.newPage();
    await broken.route('**/mf/shell/mf-manifest.json', route => route.fulfill({ status: 503, body: 'unavailable' }));
    await broken.goto(origin + '/en-US/blog/layered-composition'); await broken.getByRole('button', { name: 'Reconnect', exact: true }).waitFor();
    assert((await broken.locator('body').innerText()).includes('Private draft composition v2'));
    await broken.unroute('**/mf/shell/mf-manifest.json'); await broken.getByRole('button', { name: 'Reconnect', exact: true }).click();
    await broken.getByTestId('site-capability-notice').waitFor({ state: 'hidden' }); await fresh.close();
  });
  await optionalCheck('Chinese dark mobile Shell failure is safe, keyboard-retryable and prevents overlapping restarts', async () => {
    const fresh = await browser.newContext({ viewport: { width: 360, height: 780 } }), broken = await fresh.newPage();
    let mode = 'failed', manifestCalls = 0, release, signalPending;
    await broken.addInitScript(() => localStorage.setItem('mosaic-theme', 'dark'));
    await broken.route('**/mf/shell/mf-manifest.json', async route => {
      manifestCalls++;
      if (mode === 'failed') return route.fulfill({ status: 503, body: 'unavailable' });
      if (mode === 'pending') await new Promise(resolve => { release = resolve; signalPending?.(); });
      return route.continue();
    });
    try {
      await broken.goto(origin + '/docs/sdk/i18n?locale=zh-CN');
      // First capture the current UI; this fails on the original English/internal-error banner.
      await broken.getByRole('alert').first().waitFor();
      await broken.screenshot({ path: resolve(artifacts, 'runtime-failure-zh-dark-mobile.png'), fullPage: true });
      const notice = broken.getByRole('alert').filter({ hasText: '部分交互暂不可用' });
      await notice.waitFor();
      const message = await notice.innerText(); assert(!/127\.0\.0\.1|mf-manifest|HTTP 503|MF manifest/.test(message));
      assert.equal(await broken.locator('html').getAttribute('class').then(value => value.includes('dark')), true);
      assert((await broken.getByTestId('documentation-article').innerText()).includes('多语言'));
      assert(await broken.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const retry = notice.getByRole('button', { name: '重新连接', exact: true });
      mode = 'pending'; const before = manifestCalls;
      const pendingRequest = new Promise(resolve => { signalPending = resolve; });
      await retry.focus(); await broken.keyboard.press('Enter');
      await broken.waitForFunction(() => document.querySelector('[data-testid=site-capability-notice]')?.getAttribute('aria-busy') === 'true');
      const busy = broken.getByRole('button', { name: '正在连接…', exact: true });
      assert.equal(await busy.isDisabled(), true);
      await pendingRequest;
      await broken.keyboard.press('Enter'); await broken.keyboard.press('Enter');
      assert.equal(manifestCalls - before, 1);
      await broken.screenshot({ path: resolve(artifacts, 'runtime-retrying-zh-dark-mobile.png'), fullPage: true });
      mode = 'ready'; release();
      await broken.getByRole('button', { name: '正在连接…', exact: true }).waitFor({ state: 'hidden' });
      await broken.getByTestId('sdk-i18n-client-value').filter({ hasText: 'MF 搜索更新' }).waitFor();
      assert.equal(await broken.getByTestId('site-capability-notice').count(), 0);
      await broken.screenshot({ path: resolve(artifacts, 'runtime-recovered-zh-dark-mobile.png'), fullPage: true });
    } finally { release?.(); await fresh.close(); }
  });
  await optionalCheck('domain MF loading failure preserves SSR and reconnect reads real browser translations', async () => {
    const fresh = await browser.newContext(), broken = await fresh.newPage();
    try {
      await broken.route('**/mf/content/mf-manifest.json', route => route.fulfill({ status: 503, body: 'unavailable' }));
      await broken.goto(origin + '/docs/sdk/i18n');
      await broken.getByRole('button', { name: 'Reconnect', exact: true }).waitFor();
      assert.equal(await broken.getByTestId('sdk-i18n-value').filter({ visible: true }).innerText(), 'MF search v2');
      const notice = broken.getByTestId('site-capability-notice');
      assert(!(await notice.innerText()).includes('/mf/'));
      await broken.screenshot({ path: resolve(artifacts, 'runtime-domain-failure-en-desktop.png'), fullPage: true });
      await broken.unroute('**/mf/content/mf-manifest.json');
      await notice.getByRole('button', { name: 'Reconnect', exact: true }).click();
      await broken.getByTestId('sdk-i18n-client-value').filter({ hasText: 'MF search v2' }).waitFor();
      await notice.waitFor({ state: 'hidden' });
    } finally { await fresh.close(); }
  });
  await check('selected Auth MF signs in and profile uses platform identity; two-tab logout removes private data', async () => {
    const userPassword = randomBytes(20).toString('hex');
    const signup = await context.request.post(origin + `/api/auth/realms/default-client/connections/${source.sourceKey}/register`, { data: { username: 'site_visitor', password: userPassword } }); assert.equal((await signup.json()).code, 200);
    const noJavascript = await browser.newContext({ javaScriptEnabled: false });
    await noJavascript.addCookies(await context.cookies());
    try {
      const firstPaint = await noJavascript.newPage();
      await firstPaint.goto(origin + '/profile');
      await firstPaint.locator('header').getByRole('button', { name: 'site_visitor', exact: true }).waitFor();
      await firstPaint.getByRole('heading', { name: 'site_visitor', exact: true }).waitFor();
    } finally { await noJavascript.close(); }
    const delayed = await context.newPage();
    let releaseVerification, verificationStarted;
    const verificationGate = new Promise(resolve => { releaseVerification = resolve; });
    const verificationRequest = new Promise(resolve => { verificationStarted = resolve; });
    const verifyUrl = '**/api/auth/session';
    await delayed.route(verifyUrl, async route => {
      verificationStarted();
      await verificationGate;
      await route.continue();
    });
    try {
      await delayed.goto(origin + '/profile');
      const account = delayed.locator('header').getByRole('button', { name: 'site_visitor', exact: true });
      await Promise.race([verificationRequest, delayed.waitForTimeout(8_000).then(() => { throw new Error('Browser verification did not start'); })]);
      assert(await account.isVisible(), 'SSR account must stay visible while the browser verifies the session');
      assert(await delayed.getByRole('heading', { name: 'site_visitor', exact: true }).isVisible(), 'SSR profile must stay visible during handoff');
      assert.equal(await delayed.getByRole('button', { name: 'Sign out', exact: true }).last().isEnabled(), false);
      releaseVerification();
      await delayed.getByRole('button', { name: 'Sign out', exact: true }).last().click({ trial: true });
      assert(await account.isVisible());
    } finally { releaseVerification(); await delayed.close(); }
    const unavailable = await context.newPage();
    try {
      await unavailable.route(verifyUrl, route => route.fulfill({ status: 503, json: { code: 503, msg: 'Unavailable' } }));
      await unavailable.goto(origin + '/profile');
      await unavailable.getByTestId('site-capability-notice').waitFor();
      assert.equal(await unavailable.getByRole('heading', { name: 'site_visitor', exact: true }).count(), 0);
      assert.equal(await unavailable.locator('header').getByRole('button', { name: 'site_visitor', exact: true }).count(), 0);
    } finally { await unavailable.close(); }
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
    await page.goto(origin + '/auth?redirect=/profile');
    // 标识优先面板(identity-source 2026-11-03 起):先过 Email 探查,非企业域名回落
    // 方法列表,Username/Password 表单才会出现——旧断言直接等 Username 必超时。
    await page.getByLabel('Email', { exact: true }).fill('visitor@example.com');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByLabel('Username', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Sign in with password' }).click({ trial: true });
    await page.screenshot({ path: resolve(artifacts, 'sign-in.png'), fullPage: true });
    await page.getByLabel('Username', { exact: true }).fill('site_visitor'); await page.getByLabel('Password', { exact: true }).fill(userPassword);
    await page.getByRole('button', { name: 'Sign in with password' }).click(); await page.waitForURL(url => url.pathname === '/profile'); await page.getByRole('heading', { name: 'site_visitor', exact: true }).waitFor();
    await page.screenshot({ path: resolve(artifacts, 'profile-desktop.png'), fullPage: true }); await second.close();
    const popupContext = await browser.newContext({ locale: 'en-US', viewport: { width: 390, height: 844 } });
    try {
      const popupPage = await popupContext.newPage();
      await popupPage.goto(origin + '/?return=1#same-page');
      const documentId = await popupPage.evaluate(() => window.siteDocument = crypto.randomUUID());
      const opener = popupPage.getByRole('button', { name: 'Sign In', exact: true });
      await opener.click();
      const dialog = popupPage.getByRole('dialog', { name: 'Sign in', exact: true });
      await dialog.waitFor();
      await popupPage.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert(await opener.evaluate(el => el === document.activeElement));
      await opener.click();
      await dialog.getByLabel('Username', { exact: true }).fill('site_visitor');
      await dialog.getByLabel('Password', { exact: true }).fill(userPassword);
      await popupPage.screenshot({ path: resolve(artifacts, 'sign-in-dialog-mobile.png'), fullPage: true });
      await dialog.getByRole('button', { name: 'Sign in with password' }).click();
      await popupPage.locator('header').getByRole('button', { name: 'site_visitor', exact: true }).waitFor();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(popupPage.url(), origin + '/?return=1#same-page');
      assert.equal(await popupPage.evaluate(() => window.siteDocument), documentId);
      assert.equal(await popupPage.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    } finally { await popupContext.close(); }
  });
  await optionalCheck('updated brand and all bilingual documentation remain rendered, searchable and responsive', async () => {
    site.copy['en-US'].name = 'Mosaic reference v2'; siteState = await api('site', { method: 'PUT', body: {config:site,expectedRevision:siteState.revision} });
    assert((await fetch(origin + '/').then(r => r.text())).includes('Mosaic reference v2'));
    // The full documentation runner below checks every bilingual route without a duplicate scan here.
    await page.goto(origin + '/docs/sdk/i18n?locale=zh-CN'); await page.getByTestId('sdk-i18n-client-value').filter({ hasText: 'MF 搜索更新' }).waitFor(); await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: resolve(artifacts, 'documentation-mobile.png'), fullPage: true });
    assert.equal(errors.length, 0, errors.join('; '));
  });
  await optionalCheck('unavailable optional browser Auth preserves public SSR without retaining the projected private identity', async () => {
    const blockedContext = await browser.newContext(); await blockedContext.addCookies(await context.cookies());
    const blockedPage = await blockedContext.newPage();
    await blockedPage.route('**/mf/auth/mf-manifest.json', route => route.fulfill({ status: 503, body: 'unavailable' }));
    await blockedPage.goto(origin + '/en-US/blog/layered-composition');
    await blockedPage.getByRole('button', { name: 'Reconnect', exact: true }).waitFor();
    const visible = await blockedPage.locator('body').innerText(); assert(visible.includes('Private draft composition v2')); assert(!visible.includes('site_visitor'));
    await blockedPage.unroute('**/mf/auth/mf-manifest.json');
    await blockedPage.getByRole('button', { name: 'Reconnect', exact: true }).click();
    await blockedPage.getByTestId('site-capability-notice').waitFor({ state: 'hidden' });
    await blockedPage.goto(origin + '/profile'); await blockedPage.getByRole('heading', { name: 'site_visitor', exact: true }).waitFor();
    await blockedContext.close();
  });
  await check('default site without the locale mapping starts independently and retains public rendering', async () => {
    const sitePort = await freePort(), nextRequire = createRequire(resolve(root, 'packages/default-site/package.json'));
    const legacy = await provisionDefaultSite({
      apiUrl: application.environment.MOSAIC_API_URL, token: adminToken, origin, nodeMf: application.mf,
      getIdentity: serviceKey => command('service-identity', { serviceKey }), serviceKey: 'locale-legacy-site', includeLocale: false,
    });
    independent = spawn(process.execPath, [nextRequire.resolve('next/dist/bin/next'), 'start', '-p', String(sitePort), '-H', '127.0.0.1'], {
      cwd: siteDirectory, env: { ...runtimeEnvironment, ...legacy.environment }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    independent.stdout.on('data', value => { logs += value; }); independent.stderr.on('data', value => { logs += value; });
    const siteOrigin = `http://127.0.0.1:${sitePort}`;
    for (let i = 0; i < 80; i++) { try { if ((await fetch(siteOrigin + '/api/health')).ok) break; } catch {} await new Promise(resolve => setTimeout(resolve, 100)); }
    assert.equal((await fetch(siteOrigin + '/api/health').then(r => r.json())).role, 'default-site');
    const { createPortal } = requireRoot(resolve(root, 'packages/portal/dist/server'));
    externalIngress = createPortal({ apiBaseUrl: application.environment.MOSAIC_API_URL, siteUrl: siteOrigin });
    await new Promise(resolve => externalIngress.listen(0, '127.0.0.1', resolve));
    // 原断言走 /en-US/blog/**;博客页面集迁出后这里改断言壳首页——本检查的对象是
    // “server-only ingress 选择外部渲染器”,与业务页面无关。博客页经 Portal 的校验
    // 需注册对应业务(zone-content),4.2 双组合联测覆盖。
    const response = await fetch(`http://127.0.0.1:${externalIngress.address().port}/`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert(html.includes('Mosaic reference'));
    assert(!html.includes('site-language-trigger'), 'A site without the locale mapping must not show the picker');
  });
  await check('displayed MF SDK examples compile and execute the selected Node mappings against the isolated Core', async () => {
    const runner = spawn(process.execPath, [resolve(import.meta.dirname, 'check-doc-examples.mjs')], { cwd: root, env: runtimeEnvironment, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; runner.stdout.on('data', value => { output += value; }); runner.stderr.on('data', value => { output += value; });
    const [code] = await once(runner, 'exit'); assert.equal(code, 0, output); assert(output.includes('"compiledExamples":12'));
  });
  await optionalCheck('documentation search/keyboard/TOC/mobile/theme and site locale soft navigation remain interactive', async () => {
    // Keep the real public 120/minute limiter intact; do not exhaust it with back-to-back suites.
    const remainingWindow = Math.max(0, 61_000 - (Date.now() - firstPageAt));
    for (let left = remainingWindow; left > 0; left -= 30000) await new Promise(resolve => setTimeout(resolve, Math.min(left, 30000)));
    for (const script of ['documentation-acceptance.mjs']) {
      const runner = spawn(process.execPath, [resolve(import.meta.dirname, script), origin], { cwd: root, env: runtimeEnvironment, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = ''; runner.stdout.on('data', value => { output += value; }); runner.stderr.on('data', value => { output += value; });
      const [code] = await once(runner, 'exit'); assert.equal(code, 0, `${script}: ${output}`);
      await writeFile(resolve(artifacts, script.replace('.mjs', '.log')), output);
    }
  });
  await writeFile(resolve(artifacts, 'verification.json'), JSON.stringify({ checks, errors, fixture: 'temporary Core/SQLite and actual local files/credentials; real selected MF/Next production/Node Portal' }, null, 2));
  await rm(resolve(artifacts, 'failure.log'), { force: true });
  console.log(`P4: ${checks.filter(check => check.passed).length} passed, ${checks.filter(check => check.skipped).length} optional checks skipped`);
} catch (error) { await writeFile(resolve(artifacts, 'failure.log'), logs); throw error; }
finally {
  await browser?.close();
  if (externalIngress) { externalIngress.closeAllConnections(); await new Promise(resolve => externalIngress.close(resolve)); }
  if (zone) { zone.closeAllConnections(); await new Promise(resolve => zone.close(resolve)); }
  for (const process of [portal, independent, localeBlog]) if (process && process.exitCode === null) { process.kill('SIGTERM'); await once(process, 'exit'); }
  await application?.close(); if (core.exitCode === null) { try { await command('stop'); } catch { core.kill('SIGTERM'); } }
  await rm(staging, { recursive: true, force: true });
  await rm(portalDirectory, { recursive: true, force: true });
}
