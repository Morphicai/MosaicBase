import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { fork, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { cp, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { chromium } from 'playwright';
import { configureContentBlog } from '../deploy/runtime/content-blog.mjs';
const root = resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const { createPortal } = require('../packages/portal/dist/server.js');
const clean = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const routingSecret = randomBytes(32).toString('hex');
const portalSecret = randomBytes(32).toString('hex'), previewSecret = randomBytes(32).toString('hex');
const stage = await mkdtemp(join(root, 'packages/.content-build-acceptance-'));
const hosts = [], processes = [];
let browser, token, ingress, logs = '';
async function freePort() {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening'); const result = s.address().port; await new Promise(resolve => s.close(resolve)); return result;
}
async function until(run, description, attempts = 75) {
  for (let i = 0; i < attempts; i++) {
    try { const result = await run(); if (result) return result; } catch {}
    await delay(250);
  }
  throw new Error('Timed out: ' + description);
}
function log(child) {
  processes.push(child);
  child.stdout?.on('data', chunk => { logs = (logs + chunk).slice(-12000); });
  child.stderr?.on('data', chunk => { logs = (logs + chunk).slice(-12000); });
  return child;
}
const portalPort = await freePort(), portalOrigin = 'http://127.0.0.1:' + portalPort;
const blogPort = await freePort(), blogOrigin = 'http://127.0.0.1:' + blogPort;
const adminPort = await freePort(), adminOrigin = 'http://127.0.0.1:' + adminPort;
const sitePort = await freePort(), siteOrigin = 'http://127.0.0.1:' + sitePort;
const core = log(fork(resolve(root, 'examples/shell-consumer/scripts/isolated-core.cjs'), [], {
  cwd: resolve(root, 'packages/core'), env: { ...clean, MOSAIC_INTERNAL_CALL_SECRET: portalSecret, MOSAIC_PREVIEW_SECRET: previewSecret,
    MOSAIC_PORTAL_PUBLIC_URL: portalOrigin, MOSAIC_PORTAL_ROUTING_SECRET: routingSecret, MOSAIC_ACCEPTANCE_PHASE: 'menu', MOSAIC_SITE_URL: siteOrigin }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
}));
function coreCommand(action, data) {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => { core.off('message', got); reject(new Error('Fixture command timed out')); }, action === 'restart' ? 30000 : 10000);
    function got(message) { if (message.id === id) { clearTimeout(timer); core.off('message', got); message.ok ? resolve(message.data) : reject(new Error(message.error)); } }
    core.on('message', got); core.send({ id, action, ...data });
  });
}

try {
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Core startup timed out')), 90000);
    core.on('message', message => {
      if (message.type === 'ready') { clearTimeout(timer); resolve(message.port); }
      if (message.type === 'failure') { clearTimeout(timer); reject(new Error(message.error)); }
    });
    core.once('exit', () => { clearTimeout(timer); reject(new Error('Fixture Core exited')); });
  });
  const apiUrl = 'http://127.0.0.1:' + port + '/api';
  async function api(path, method = 'GET', body) {
    const response = await fetch(apiUrl + '/' + path, {
      method, headers: { ...(token ? { Authorization: token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = await response.json();
    assert(response.ok && result.code === 200, method + ' ' + path + ': ' + response.status + ' ' + (result.message || ''));
    return result.data;
  }
  const password = randomBytes(24).toString('hex'), category = 'content-blog-fixture';
  await api('setup/initialize', 'POST', { account: 'admin', password, siteName: 'Content acceptance' });
  const login = await api('login', 'POST', { account: 'admin', password });
  token = login.accessToken.startsWith('Bearer ') ? login.accessToken : 'Bearer ' + login.accessToken;
  const group = await api('category', 'POST', { name: 'Content Blog', code: category });
  const { list: messages } = await api('system/i18n/entries?namespace=portal&keyword=blog.searchPlaceholder');
  const searchWord = messages.find(row => row.key === 'blog.searchPlaceholder');
  await api('system/i18n/entries/' + searchWord.id, 'PUT', { expectedRevision: searchWord.rowRevision,
    translations: { 'en-US': 'Find in the fixture blog', 'zh-CN': '在测试博客中搜索' } });
  const site = await api('site'); site.config.publicUrl = portalOrigin;
  await api('site', 'PUT', { config: site.config, expectedRevision: site.revision });
  async function selection(serviceKey, baseUrl) {
    const entry = { key: serviceKey, name: serviceKey, baseUrl, healthPath: '/api/health',
      entryType: 'none', trustLevel: 'first-party', grants: ['shell-config:read'], enabled: true };
    const row = (await api('system/services')).find(value => value.key === serviceKey);
    if (!row) await api('system/services', 'POST', entry);
    else if (!row.builtin) await api('system/services/' + serviceKey, 'PUT', {
      ...entry, expectedRevision: row.configurationRevision, expectedServiceId: row.id,
    });
    const identity = await coreCommand('service-identity', { serviceKey });
    return { environment: { MOSAIC_API_URL: apiUrl, MOSAIC_APP_ID: serviceKey,
      MOSAIC_SERVICE_KEY: serviceKey, MOSAIC_SERVICE_IDENTITY_SECRET: identity.secret } };
  }
  const siteSelection = await selection('mosaic-default-site', siteOrigin);
  const blogSelection = await selection('zone-content', blogOrigin);

  async function startSite(pkg, name, port, output, extra) {
    const source = resolve(root, 'packages', pkg), dest = join(stage, name);
    await mkdir(dest, { recursive: true });
    await cp(join(source, 'package.json'), join(dest, 'package.json'));
    await cp(join(source, 'next.config.ts'), join(dest, 'next.config.ts'));
    for (const item of [['node_modules', 'node_modules'], ['public', 'public']])
      await symlink(join(source, item[1]), join(dest, item[0]), 'dir');
    const next = createRequire(join(source, 'package.json')).resolve('next/dist/bin/next');
    if (output) await symlink(resolve(source, output), join(dest, '.next'), 'dir');
    else {
      for (const file of ['src', 'tsconfig.json', 'postcss.config.mjs', 'next-env.d.ts']) await cp(join(source, file), join(dest, file), { recursive: true });
      const build = log(spawn(process.execPath, [next, 'build', '--webpack'], { cwd: dest, env: { ...clean, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }));
      assert.equal((await once(build, 'exit'))[0], 0, name + ' production build');
    }
    const child = log(spawn(process.execPath, [next, 'start', '-H', '127.0.0.1', '-p', String(port)], { cwd: dest, env: { ...clean, ...extra, NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] }));
    await until(() => child.exitCode === null && fetch('http://127.0.0.1:' + port + '/api/health').then(response => response.ok), name + ' health');
  }
  await startSite('default-site', 'default-site', sitePort, '.next', { ...siteSelection.environment, MOSAIC_INTERNAL_CALL_SECRET: portalSecret });
  await startSite('mosaic-admin', 'admin', adminPort, process.env.MOSAIC_ADMIN_ARTIFACT, {
    MOSAIC_API_URL: apiUrl, MOSAIC_ADMIN_PUBLIC_URL: adminOrigin, MOSAIC_PORTAL_PUBLIC_URL: portalOrigin, MOSAIC_PREVIEW_SECRET: previewSecret,
  });
  ingress = createPortal({ apiBaseUrl: apiUrl, publicUrl: portalOrigin, siteUrl: siteOrigin, zoneTtlMs: 3000, multiDomain: true, routingSecret,
    directoryHeaders: { 'X-Mosaic-Internal-Secret': portalSecret } });
  ingress.listen(portalPort, '127.0.0.1'); await once(ingress, 'listening');
  const request = (path, options) => fetch(portalOrigin + path, options);
  const install = (mode, options = {}) => configureContentBlog({ origin: portalOrigin, category, token, mode, ...options });
  const route = (key, pathPattern, serviceKey, baseUrl, basePath) => ({ key, name: key, entryType: 'zone', scope: key, enabled: true, pathPattern, baseUrl,
    gatewayTargets: { page: { serviceKey, basePath } } });
  const register = row => api('system/services', 'POST', row);
  const remove = (key, saved) => api('system/services/' + key, 'DELETE', { expectedServiceId: saved.id, expectedRevision: saved.configurationRevision });
  assert.equal((await request('/blog')).status, 404);
  assert.equal((await request('/docs')).status, 404);
  assert.equal((await api('article/preview-route?language=en-US')).available, false);
  const competingBlog = createHttpServer((_req, res) => res.end('Independent Blog'));
  competingBlog.listen(0, '127.0.0.1');
  await once(competingBlog, 'listening');
  hosts.push(competingBlog);
  const competingOrigin = 'http://127.0.0.1:' + competingBlog.address().port;
  const fake = route('mosaic-blog-fixture', '/blog/*', 'mosaic-blog-fixture', competingOrigin, '/blog');
  const occupied = await register(fake);
  await assert.rejects(install('install'), /mosaic-blog-fixture/);
  await remove(fake.key, occupied);
  // No public page row may be created while the deployment is still offline.
  await assert.rejects(install('install', { wait: async () => {} }), /health check/);
  assert.equal((await request('/blog')).status, 404);
  const legacy = route('zone-content-docs', '/docs/*', 'zone-content', blogOrigin, '/docs');
  const legacyRow = await register(legacy);
  assert.equal((await install('status')).state, 'legacy-docs-attached');
  await assert.rejects(install('install'), /Legacy \/docs/);
  await remove(legacy.key, legacyRow);

  await startSite('zone-content', 'blog', blogPort, process.env.MOSAIC_BLOG_ARTIFACT || '.next', {
    ...blogSelection.environment, MOSAIC_CONTENT_BLOG_CATEGORY: category, MOSAIC_INTERNAL_CALL_SECRET: portalSecret,
  });
  const legacyBlog = await register({ ...route('zone-content-blog-plain', '/blog/*', 'zone-content', blogOrigin, '/blog'),
    parentKey: 'zone-content', trustLevel: 'first-party', menuTitle: 'Blog' });
  const legacyAssets = await register({ ...route('zone-content-blog-assets', '/content-static/:group/*', 'zone-content', blogOrigin, '/content-static'),
    parentKey: 'zone-content', trustLevel: 'first-party' });
  const mapped = 'http://blog.localhost:' + portalPort;
  const publishedDomain = await api('system/portal-domains/publish', 'POST', { expectedVersion: 0, configuration: {
    origin: mapped, enabled: true, capabilities: ['site', 'assets', 'locale'],
    defaultApp: { kind: 'page', path: '/', zoneKey: 'zone-content-blog-plain', preferred: false },
    mounts: [{ kind: 'asset', path: '/content-static', zoneKey: 'zone-content-blog-assets', preservePath: true }],
  } });
  assert.equal((await install('install')).state, 'ready');
  const installed = await api('system/application-declarations/zone-content');
  assert.equal(installed.state, 'active');
  assert.deepEqual(installed.activePageEntries.map(row => [row.entryId, row.id]), [['blog', legacyBlog.id], ['assets', legacyAssets.id]]);
  assert.equal((await install('install')).state, 'ready');
  assert.equal((await api('system/application-declarations/zone-content')).serviceRevision, installed.serviceRevision);
  await until(async () => (await request('/blog')).ok, 'public Blog');
  assert.match(await request('/blog', { headers: { 'Accept-Language': 'en-US' } }).then(res => res.text()), /No published articles yet/);
  for (const path of ['/docs', '/products', '/use-cases', '/pricing', '/components', '/design-system-demo',
    '/examples/auth-custom-ui', '/examples/oss-components', '/auth-modal-demo', '/debug-login', '/activity', '/activity/api/signup']) {
    assert.equal((await fetch(blogOrigin + path)).status, 404, 'Blog artifact must not serve ' + path);
    assert.equal((await request(path)).status, 404, 'Blog install must not register ' + path);
  }
  const search = 'Needle';
  const english = { 'Accept-Language': 'en-US' }, chinese = { 'Accept-Language': 'zh-CN' };
  async function draft(title, slug, categoryId, language, translationGroup) {
    return api('article', 'POST', { commandId: randomUUID(), title, slug, content: '<p>' + title + '</p>', categoryId: Number(categoryId), language, ...(translationGroup ? { translationGroup } : {}) });
  }
  const publish = row => api('article/' + row.id + '/publish', 'POST', { commandId: randomUUID(), expectedRevision: row.editRevision, versionId: row.versionId });
  const original = await draft('Needle Original', 'needle-original', group.id, 'en-US');
  assert.equal((await request('/blog/' + original.id, { headers: english })).status, 404);
  const base = await publish(original);
  await publish(await draft('中文测试文章', 'needle-zh', group.id, 'zh-CN', base.translationGroup));
  const child = await api('category', 'POST', { name: 'Excluded child', code: 'blog-child', parentId: group.id });
  const exclusion = await publish(await draft('Needle Excluded child', 'needle-child', child.id, 'en-US'));
  let withoutTranslation;
  for (let i = 0; i < 10; i++) withoutTranslation = await publish(await draft('Needle Item ' + i, 'needle-item-' + i, group.id, 'en-US'));
  assert.equal((await request('/blog/' + exclusion.id, { headers: english })).status, 404);
  const listing = await request('/blog?q=' + search, { headers: english });
  assert.equal(listing.status, 200);
  const html = await listing.text();
  assert(html.includes('Needle Item 9') && !html.includes('Needle Excluded child'));
  assert(html.includes('Find in the fixture blog'));
  assert.match(html, /page=2/);
  const second = await request('/blog?q=Needle&page=2', { headers: english }).then(res => res.text());
  assert(second.includes('Needle Original') && !second.includes('Needle Excluded child'));
  const basePath = '/blog/' + base.id;
  const zhResponse = await request(basePath, { headers: chinese });
  assert.match(zhResponse.headers.get('cache-control'), /no-store/);
  assert.match(await zhResponse.text(), /中文测试文章/);
  const untranslated = await request('/blog/' + withoutTranslation.id, { headers: chinese }).then(res => res.text());
  assert.match(untranslated, /以下为原文/); assert.match(untranslated, /<article\b[^>]*\blang="en-US"/);
  const redirect = await request('/blog/needle-original', { headers: english, redirect: 'manual' });
  assert.equal(redirect.status, 307); assert.equal(redirect.headers.get('location'), basePath);
  const assetPath = html.match(/["'](\/content-static\/_next\/static\/[^"']+\.js)["']/)?.[1];
  assert(assetPath, 'SSR includes a blog asset prefix');
  const staticResponse = await request(assetPath); assert.equal(staticResponse.status, 200); assert.match(staticResponse.headers.get('content-type'), /javascript/);
  assert.equal((await request('/content-static/blog/' + base.id)).status, 404);

  await install('compat');
  await until(async () => (await request('/en-US/blog/needle-original')).ok, 'compatibility route');
  assert.equal((await api('article/preview-route?language=en-US')).available, true);
  const pending = await draft('Private preview sample', 'private-preview', group.id, 'en-US');
  const { id: actorId } = await api('user/me');
  const claim = Buffer.from(JSON.stringify({ aud: 'article-preview', actorId: String(actorId), articleId: String(pending.id), versionId: pending.versionId,
    language: pending.language, expiresAt: Date.now() + 60000 })).toString('base64url');
  const signed = claim + '.' + createHmac('sha256', previewSecret).update(Buffer.from(claim, 'base64url')).digest('base64url');
  const preview = '/en-US/preview/' + pending.id;
  assert.equal((await request(preview + '?token=wrong')).status, 404);
  assert.equal((await request('/zh-CN/preview/' + pending.id + '?token=' + signed)).status, 404);
  const proof = await request(preview + '?token=' + signed);
  assert.equal(proof.status, 200); assert.match(await proof.text(), /Private preview sample/);
  assert.equal((await request('/blog/' + pending.id)).status, 404);
  console.log('PASS HTTP: conflict, readiness, install/repeat, exact category/SEO/assets, redirect and authorized preview');

  browser = await chromium.launch(process.env.MOSAIC_EDGE_CHANNEL ? { channel: 'msedge' } : {});
  const context = await browser.newContext({ locale: 'en-US' });
  const visitor = await context.newPage();
  await visitor.goto(portalOrigin + basePath, { waitUntil: 'networkidle' });
  await visitor.getByRole('heading', { name: 'Needle Original', exact: true }).waitFor();
  await visitor.evaluate(() => { window.contentBlogDocument = 'same-page'; });
  const view = request => request.headers().accept === 'application/vnd.mosaic.content-blog+json';
  const viewUrl = url => url.pathname === basePath;
  await visitor.route(viewUrl, r => view(r.request()) ? r.fulfill({ status: 503 }) : r.continue());
  await visitor.getByTestId('site-language-trigger').click();
  await visitor.getByRole('menuitemradio').and(visitor.locator('[lang="zh-CN"]')).click();
  await visitor.getByRole('alert').getByRole('button', { name: 'Retry' }).waitFor();
  assert.equal(await visitor.getByRole('heading', { name: 'Needle Original', exact: true }).count(), 1);
  assert.match(await visitor.getByTestId('site-language-trigger').getAttribute('aria-label'), /^Language:/);
  await visitor.unroute(viewUrl);
  await visitor.getByRole('button', { name: 'Retry' }).click();
  await visitor.getByRole('heading', { name: '中文测试文章', exact: true }).waitFor();
  assert.equal(await visitor.evaluate(() => window.contentBlogDocument), 'same-page');
  assert.equal(visitor.url(), portalOrigin + basePath);
  await visitor.goto(portalOrigin + '/blog');
  await visitor.getByTestId('site-language-trigger').click();
  assert.equal(await visitor.getByRole('menuitemradio').and(visitor.locator('[lang="zh-CN"]')).getAttribute('aria-checked'), 'true');
  await context.close();
  console.log('PASS browser: cookie, translated detail, failed update and same-document retry');

  const searchContext = await browser.newContext({ locale: 'en-US' });
  const searchPage = await searchContext.newPage();
  await searchPage.goto(portalOrigin + '/blog', { waitUntil: 'networkidle' });
  await searchPage.getByRole('textbox', { name: 'Search articles' }).fill('Needle');
  await searchPage.getByRole('button', { name: 'Search', exact: true }).click();
  await searchPage.waitForURL('**/blog?q=Needle');
  await searchPage.getByRole('link', { name: 'Next', exact: true }).click();
  await searchPage.waitForURL('**/blog?q=Needle&page=2');
  await searchPage.locator('a[href="' + basePath + '"]').getByRole('heading', { name: 'Needle Original', exact: true }).waitFor();
  await searchContext.close();
  console.log('PASS browser: Blog search and paging retain the query');

  const adminContext = await browser.newContext({ locale: 'zh-CN' });
  const admin = await adminContext.newPage();
  await admin.goto(adminOrigin + '/login');
  await admin.locator('input[name="account"]').fill('admin');
  await admin.locator('input[name="password"]').fill(password);
  await admin.getByRole('button', { name: /^(登录|Sign in)$/ }).click();
  await admin.waitForURL(adminOrigin + '/');
  await admin.goto(adminOrigin + '/articles/editor/' + pending.id);
  const published = admin.waitForResponse(r => r.url().endsWith('/api/articles/' + pending.id + '/publish') && r.request().method() === 'POST');
  await admin.getByRole('button', { name: /^(发布|Publish)$/ }).click();
  assert((await published).ok());
  assert.match(await request('/blog/' + pending.id, { headers: english }).then(res => res.text()), /Private preview sample/);
  console.log('PASS browser: authenticated Admin publishes an article to the Content Blog');

  const blogListed = async enabled => {
    const pages = await Promise.all(['/', '/sitemap.xml'].map(path => request(path, { headers: english })));
    if (!pages.every(response => response.ok)) return false;
    const [page, xml] = await Promise.all(pages.map(res => res.text()));
    return /<a[^>]*href="\/blog"/.test(page) === enabled && xml.includes(portalOrigin + '/blog') === enabled && !xml.includes('/content-static');
  };
  await until(() => blogListed(true), 'enabled navigation and sitemap', 270);

  async function mappedRevision(origin) {
    return (await api('system/portal-domains')).domains.find(row => row.configuration.origin === origin);
  }
  const migratedDomain = await mappedRevision(mapped);
  assert.equal(migratedDomain.version, publishedDomain.version + 1);
  await api('system/portal-domains/publish', 'POST', { expectedVersion: migratedDomain.version,
    configuration: { ...migratedDomain.configuration, defaultApp: { ...migratedDomain.configuration.defaultApp, preferred: true } } });
  const mapping = await browser.newPage({ locale: 'en-US' });
  await mapping.goto(portalOrigin);
  await mapping.locator('header a[href="' + mapped + '/"]').first().click();
  await mapping.waitForURL(mapped + '/');
  await mapping.goto(mapped + '/' + base.id);
  await mapping.getByRole('heading', { name: 'Needle Original', exact: true }).waitFor();
  assert.equal(await mapping.locator('footer a').first().getAttribute('href'), portalOrigin + '/');
  await mapping.locator('[data-site-brand]').first().click();
  await mapping.waitForURL(portalOrigin + '/');
  await mapping.goto(portalOrigin + basePath);
  assert.equal(mapping.url(), portalOrigin + basePath);
  assert.equal((await install('install', { pathMode: 'internal' })).state, 'ready');
  const hidden = await api('system/application-declarations/zone-content');
  assert.match(hidden.activePageEntries.find(row => row.entryId === 'blog').pathPattern, /^\/_apps\/zone-content\//);
  const competitor = await register(fake);
  await until(async () => (await request(basePath)).text().then(body => body === 'Independent Blog'), 'independent Blog owns primary route');
  await mapping.goto(mapped + '/');
  await mapping.locator('a[href="/' + withoutTranslation.id + '"]').or(mapping.locator('a[href="' + mapped + '/' + withoutTranslation.id + '"]')).first().waitFor();
  const mappedArticle = await mapping.goto(mapped + '/' + base.id);
  assert.equal(mappedArticle.status(), 200);
  assert.match(await mapping.content(), /Needle Original/);
  assert.equal(await mapping.locator('link[rel=canonical]').getAttribute('href'), mapped + '/' + base.id);
  assert.equal((await mapping.request.get(mapped + assetPath)).status(), 200);
  const publicRef = hidden.activePageEntries.find(row => row.entryId === 'blog').pathPattern.replace('*', String(base.id));
  assert.equal((await request(publicRef)).status, 404);
  await assert.rejects(api('system/portal-domains/rollback', 'POST', { origin: mapped,
    expectedVersion: (await mappedRevision(mapped)).version, version: publishedDomain.version }), /PORTAL_ZONE_CONTRACT_CHANGED|PORTAL_ZONE_PATH_INVALID/);
  await assert.rejects(install('install', { pathMode: 'declared' }), /mosaic-blog-fixture|400/);
  assert.equal((await api('system/services')).find(row => row.key === fake.key).id, competitor.id);
  assert.equal((await mapping.request.get(mapped + '/' + base.id)).status(), 200);
  assert.equal(await request(basePath).then(response => response.text()), 'Independent Blog');
  await remove(fake.key, competitor);
  assert.equal((await install('install', { pathMode: 'declared' })).state, 'ready');
  await until(async () => {
    const [page, asset] = await Promise.all([request(basePath, { headers: english }), request(assetPath)]);
    return page.ok && asset.ok && (await page.text()).includes('Needle Original');
  }, 'restored primary Blog and refreshed asset routing');
  await api('system/portal-domains/disable', 'POST', { origin: mapped, expectedVersion: (await mappedRevision(mapped)).version });
  await mapping.goto(portalOrigin);
  await mapping.locator('header a[href="/blog"]').first().waitFor();
  assert.equal((await mapping.goto(mapped + '/')).status(), 404);
  console.log('PASS browser: preferred Blog, brand home, original deep link and domain withdrawal');

  // Register only a local fixture. Inspect the generated URL without contacting the test domain.
  await admin.goto(adminOrigin + '/');
  const lab = 'https://library.example.test';
  await api('system/portal-domains/publish', 'POST', { expectedVersion: 0,
    configuration: { ...publishedDomain.configuration, origin: lab, defaultApp: {
      ...publishedDomain.configuration.defaultApp, preferred: false,
    } },
  });
  await admin.goto(adminOrigin + '/services/domains');
  await admin.getByRole('button', { name:lab, exact:true }).click();
  const identity = admin.locator('details').filter({ hasText:/站点身份登记|Site identity registration/ });
  await identity.locator('summary').click();
  await identity.locator('input[placeholder="client-app"]').fill('client-app');
  await identity.locator('input[placeholder="default-client"]').fill('default-client');
  const reg = admin.waitForResponse(reply => reply.url().endsWith('portal-domains/identity'));
  await identity.getByRole('button', { name:/登记已发布站点|Register published site/ }).click();
  assert((await reg).ok(), 'site identity registration');
  await admin.getByText(/client-app · default-client · v2/).waitFor({ state: 'attached' });
  await identity.locator('summary').click();
  const withdraw = admin.waitForResponse(reply => reply.url().endsWith('portal-domains/identity'));
  await identity.getByRole('button', { name:/撤销登记|Withdraw registration/ }).click();
  assert((await withdraw).ok(), 'withdraw identity');
  await admin.getByText(/站点身份登记|Site identity registration/).filter({ hasText:/v3/ }).first().waitFor();
  await admin.getByRole('checkbox',{ name:/全站首选入口|Preferred link/ }).first().check();
  await admin.getByRole('button',{ name:/预览规则|Preview rules/ }).click();
  await admin.getByRole('status').filter({ hasText:lab + '/' }).waitFor();
  const updated = admin.waitForResponse(reply => reply.url().endsWith('portal-domains/publish'));
  await admin.getByRole('button',{ name:/^发布$|^Publish$/ }).click();
  assert((await updated).ok(), 'publish navigation');
  await admin.goto(adminOrigin + '/site/navigation');
  const rows = admin.getByTestId('site-menu-item');
  let row = rows.filter({ has: admin.locator('input[id^="site-menu-link-"][value="/blog"]') }).first();
  if (await row.count() === 0) {
    await admin.getByRole('button', { name: /新增菜单项|Add item/ }).click();
    row = rows.last();
    await row.locator('input[id^="site-menu-name-"]').fill('Blog');
  }
  const linkInputId = await row.locator('input[id^="site-menu-link-"]').getAttribute('id');
  await row.getByRole('combobox', { name: /链接目标|Link target/ }).selectOption('entry:' + legacyBlog.id);
  assert.equal(await admin.locator('#' + linkInputId).inputValue(), '/');
  const saved = admin.waitForResponse(reply => reply.url().endsWith('/api/site/menu') && reply.request().method()==='PUT');
  await admin.getByRole('button',{name:/保存菜单|Save menu/}).click();
  assert((await saved).ok(), 'save menu');
  await mapping.goto(portalOrigin);
  await mapping.locator('header a[href="' + lab + '/"]').first().waitFor({timeout:9000});
  await api('system/portal-domains/disable', 'POST', { origin: lab, expectedVersion: 4 });
  console.log('PASS Admin register/withdraw identity, preview/publish preference, explicit menu binding, SSR destination');
  await mapping.close();
  await admin.goto(adminOrigin + '/articles/editor/' + pending.id);

  await install('disable');
  await until(async () => (await request(basePath)).status === 404, 'disabled Blog');
  assert.equal((await request('/en-US/blog/needle-original')).status, 404);
  assert.equal((await request(preview + '?token=' + signed)).status, 404);
  assert.equal((await request(assetPath)).status, 200);
  assert.equal((await request('/content-static/en-US/preview/' + pending.id)).status, 404);
  await admin.getByRole('button', { name: /^(授权预览|Authorized preview)$/ }).click();
  await admin.getByRole('alert').filter({ hasText: /未配置前台预览|no public preview configured/ }).waitFor();
  await adminContext.close();
  assert.equal((await install('install')).state, 'already-disabled');
  assert.equal((await coreCommand('restart')).port, port);
  assert.equal((await install('install')).state, 'already-disabled');
  await until(() => blogListed(false), 'disabled navigation and sitemap', 270);
  await install('enable');
  await until(async () => (await request(basePath)).ok, 'restored Blog');
  await api('article/' + base.id + '/archive', 'POST', { commandId: randomUUID(), expectedRevision: base.editRevision });
  assert.equal((await request(basePath, { headers: chinese })).status, 404);
  console.log('PASS HTTP: disable keeps assets, default sitemap converges, restore and anchor withdrawal');

  const sections = await install('sections');
  assert.equal(sections.state, 'ready');
  assert.deepEqual(sections.routes, ['/blog/*', '/news/*', '/announcements/*', '/article/*', '/:locale/blog/*', '/:locale/preview/*']);
  for (const path of ['/news', '/announcements', '/article'])
    await until(async () => (await request(path)).ok, path + ' explicitly enabled');
  console.log('PASS HTTP: optional sections are installed only when selected and preserve existing compatibility routes');

  console.log('PASS Content boundaries: no documents, marketing, demos or activity in the artifact or installed routes');
} catch (error) {
  process.stderr.write(String(error.stack || error) + '\n' + logs + '\n');
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (ingress) { ingress.closeAllConnections(); await new Promise(resolve => ingress.close(resolve)); }
  for (const server of hosts) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  for (const child of processes) if (child.exitCode === null) child.kill();
  for (const child of processes) if (child.exitCode === null && child.signalCode === null) await Promise.race([once(child, 'exit'), delay(2500)]);
  await rm(stage, { recursive: true, force: true });
}
