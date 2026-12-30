import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile, appendFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { createServer as httpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { approval, baseline, credential, declarations, integrate, refresh, waitForRelease } from './lib/declaration-acceptance.mjs';
import { buildNotesWorkbench } from './lib/notes-workbench-acceptance.mjs';
import { deriveIdentity } from '../deploy/runtime/export-identity.mjs';

const root = resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const requireCore = createRequire(join(root, 'packages/core/package.json'));
const requireSite = createRequire(join(root, 'packages/default-site/package.json'));
const { chromium } = require('playwright');
const dir = await realpath(await mkdtemp(join(tmpdir(), 'mosaic-registry-')));
const coreCwd = join(root, 'packages/core');
const children = [], listeners = [];
let log = '';
let browser;
const pass = name => console.log('PASS ' + name);
const contentOutput = process.env.MOSAIC_ZONE_CONTENT_ARTIFACT;
const minimalOutput = process.env.MOSAIC_SHELL_CONSUMER_ARTIFACT;
const officialCutover = process.argv.includes("--official-cutover");
const notesKit = process.env.MOSAIC_NOTES_KIT;
const notesImage = process.env.MOSAIC_NOTES_IMAGE;
let notesContainer;
const passphrase = randomBytes(18).toString('hex');
const secretNames = ['JWT_SECRET', 'CLIENT_USER_JWT_SECRET', 'SERVICE_TOKEN_SECRET', 'MOSAIC_INTERNAL_CALL_SECRET',
    'AUTH_SECRET_ENCRYPTION_KEY', 'AUTH_IDENTIFIER_LOOKUP_KEY', 'MOSAIC_PREVIEW_SECRET', 'CRYPTO_SECRET'];
const common = {
    ...Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]])),
    ...Object.fromEntries(secretNames.map(key => [key, randomBytes(32).toString('base64')])),
    NODE_ENV: 'production',
};
const [corePort, portalPort, blogPort, sitePort] = await Promise.all(Array.from({ length: 4 }, port));
const coreUrl = 'http://127.0.0.1:' + corePort;
const portalUrl = 'http://127.0.0.1:' + portalPort;
const blogUrl = 'http://127.0.0.1:' + blogPort;
const siteUrl = 'http://127.0.0.1:' + sitePort;
const apiBaseUrl = coreUrl + '/api';
const stock = join(dir, 'stock');
const coreEnv = {
    ...common, APP_PORT: String(corePort), APP_LISTEN_HOST: notesImage ? '0.0.0.0' : '127.0.0.1',
    DATABASE_PROVIDER: 'sqlite', SQLITE_DATABASE_PATH: join(dir, 'core.sqlite'), DB_SYNCHRONIZE: 'false',
    CACHE_PROVIDER: 'memory', AUTH_STATE_PROVIDER: 'database', STORAGE_PROVIDER: 'local', STORAGE_DATA_DIR: join(dir, 'media'),
    LOG_DIR: join(dir, 'logs'), BACKUP_ENABLED: 'false', TEST_MODE: 'false',
    MOSAIC_API_URL: apiBaseUrl, MOSAIC_PORTAL_PUBLIC_URL: portalUrl, SITE_PUBLIC_URL: portalUrl, AUTH_PUBLIC_ORIGIN: portalUrl,
    MOSAIC_OAUTH_ISSUER: portalUrl, MOSAIC_OAUTH_JWKS_PATH: join(dir, 'oauth-jwks.json'), MOSAIC_MCP_RESOURCE_URL: portalUrl + '/mcp',
    MOSAIC_MF_STORE: join(dir, 'assets'), MOSAIC_MF_OFFICIAL_ROOT: stock,
    MOSAIC_MF_EXTENSIONS: 'true', MOSAIC_MF_NODE_EXTENSIONS: 'true',
};
const redactValues = [passphrase, ...secretNames.map(key => common[key])];
const redact = text => redactValues.reduce((acc, value) => acc.replaceAll(value, '[redacted]'), text);
const identity = serviceKey => deriveIdentity(common.SERVICE_TOKEN_SECRET, serviceKey);
const serverEnv = serviceKey => ({ ...common, MOSAIC_API_URL: apiBaseUrl, MOSAIC_APP_ID: serviceKey,
    MOSAIC_SERVICE_KEY: serviceKey, MOSAIC_SERVICE_IDENTITY_SECRET: identity(serviceKey) });
const coreEntry = join(coreCwd, 'dist/src/main.js');
const portalEntry = join(root, 'packages/portal/dist/main.js');
const toolsEntry = join(coreCwd, 'dist/src/tools/mf-registry.js');
const isolatedLoader = join(dir, 'start-core.cjs');
const blogDir = join(dir, 'blog');
const blogKey = 'mf-test-blog';
let admin;

async function port() {
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const value = server.address().port;
    await new Promise(done => server.close(done));
    return value;
}
function launch(args, cwd, env) {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { log = (log + data.toString()).slice(-18000); });
    children.push(child);
    return child;
}
async function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill();
    await once(child, 'exit');
}
async function waitFor(url, child) {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
        if (child?.exitCode != null) throw new Error('Service exited before readiness: ' + url);
        if (await fetch(url, { headers: { Connection: 'close' }, signal: AbortSignal.timeout(2000) }).then(r => r.ok, () => false)) return;
        await delay(250);
    }
    throw new Error('Service startup timed out: ' + url);
}
async function api(path, method = 'GET', data, expected = 200, auth = admin, headers = {}) {
    const response = await fetch(apiBaseUrl + '/' + path, { method, headers: {
        Connection: 'close', ...(auth ? { Authorization: auth } : {}), ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers,
    }, ...(data !== undefined ? { body: JSON.stringify(data) } : {}) });
    const raw = await response.text();
    const body = (() => { try { return JSON.parse(raw); } catch { return {}; } })();
    if (expected === 200) assert(response.ok && body.code === 200, method + ' ' + path + ': ' + response.status + ' ' + raw.slice(0, 600));
    else assert.equal(response.status, expected, method + ' ' + path + ': ' + raw.slice(0, 600));
    return body.data;
}
function localRegistry(...args) {
    return JSON.parse(execFileSync(process.execPath, [toolsEntry, ...args], { cwd: coreCwd, env: coreEnv, encoding: 'utf8' }));
}
const registry = () => api('system/mf/registry');
const service = (key, fields = {}) => api('system/services', 'POST', { key, name: key, baseUrl: blogUrl, enabled: true,
    entryType: 'none', trustLevel: 'third-party', grants: ['shell-config:read'], ...fields });

try {
    await mkdir(join(dir, 'media'), { recursive: true });
    await writeFile(isolatedLoader, 'const {createRequire}=require("node:module");const r=createRequire(' +
        JSON.stringify(join(coreCwd, 'package.json')) + '); const m=r("@nestjs/config").ConfigModule;const f=m.forRoot;' +
        'm.forRoot=function(o){return f.call(this,{...o,ignoreEnvFile:true})};r(' + JSON.stringify(coreEntry) + ');');
    for (const [folder, pkg] of [['shell', 'shell'], ['auth', 'auth-sdk'], ['content', 'client-sdk']]) {
        for (const target of ['browser', 'node']) {
            await mkdir(join(stock, folder, target), { recursive: true });
            await cp(join(root, 'packages', pkg, 'dist/mf', target), join(stock, folder, target), { recursive: true });
            if (officialCutover) await cp(join(root, 'packages', pkg, 'dist/mf/mosaic', target),
                join(stock, 'mosaic', folder, target), { recursive: true });
        }
    }
    const core = launch([isolatedLoader], coreCwd, coreEnv);
    await waitFor(coreUrl + '/api/setup/status', core);
    assert.equal((await api('setup/status', 'GET', undefined, 200, null)).isInitialized, false);
    await api('setup/initialize', 'POST', { account: 'admin', password: passphrase, siteName: 'Fresh federation' }, 200, null);
    admin = (await api('login', 'POST', { account: 'admin', password: passphrase }, 200, null)).accessToken;
    if (!admin.startsWith('Bearer ')) admin = 'Bearer ' + admin;
    assert((await api('system/services')).find(row => row.key === 'mosaic-portal').grants.includes('shell-config:read'));
    const blogOwner = await service(blogKey, { scope: 'mosaic-blog', healthPath: '/healthz' });
    await service('mosaic-blog-public-pages', { scope: 'mosaic-blog-public-pages', pathPattern: '/blog/*', entryType: 'zone',
        grants: [], gatewayTargets: { page: { serviceKey: blogKey, basePath: '/blog' } } });
    assert.equal((await api('system/service-applications/' + blogKey + '/operations')).services.length, 2);
    await api('system/federation/applications/' + blogKey, 'GET', undefined, 404);
    const initial = await registry();
    assert.equal(initial.revision, 1);
    pass('Isolated SQLite Setup, runtime service and page registration, no application MF endpoints');

    const category = await api('category', 'POST', { name: 'Registry acceptance', code: 'mf-acceptance' });
    const makeArticle = async (title, slug, language, translationGroup) => {
        const draft = await api('article', 'POST', { title, slug, language, translationGroup, commandId: randomUUID(),
            categoryId: Number(category.id), content: '<p>' + title + '</p>' });
        return api('article/' + draft.id + '/publish', 'POST', { commandId: randomUUID(), expectedRevision: draft.editRevision, versionId: draft.versionId });
    };
    const en = await makeArticle('Registry published in English', 'registry-en', 'en-US');
    await makeArticle('注册表中文已发布', 'registry-cn', 'zh-CN', en.translationGroup);
    const source = await api('auth/onboarding/sources', 'POST', { providerKind: 'username-password', displayName: 'Registry sign-in',
        values: { allowUsername: true, allowEmail: false, allowPhone: false, registrationEnabled: true, minimumPasswordLength: 10, maximumPasswordLength: 128 } });
    await api('auth/control/connections/' + source.sourceKey + '/status', 'POST', { enabled: true });
    await api('auth/control/realms/default-client/connections', 'POST', { connectionId: String(source.source.connectionId), enabled: true, isDefault: true });
    const startPortal = () => launch([portalEntry], dirname(portalEntry), { ...serverEnv('mosaic-portal'), PORT: String(portalPort),
        MOSAIC_LISTEN_HOST: '127.0.0.1', MOSAIC_PORTAL_PUBLIC_URL: portalUrl, MOSAIC_SITE_URL: siteUrl });
    let portal = startPortal();
    await waitFor(portalUrl + '/api/health', portal);
    const browserRegistry = await fetch(portalUrl + '/api/public/mf/registry');
    assert.equal(browserRegistry.headers.get('cache-control'), 'no-store');
    const browserSnapshot = (await browserRegistry.json()).data;
    assert(!JSON.stringify(browserSnapshot).includes('/_mosaic/'));
    for (const asset of new Set(Object.values(browserSnapshot.capabilities).map(row => row.entry))) {
        const response = await fetch(portalUrl + asset);
        assert.equal(response.status, 200); assert.match(response.headers.get('cache-control'), /immutable/);
        const json = await response.json();
        for (const remote of [json.metaData.remoteEntry.name, ...json.exposes.flatMap(item => item.assets.js.sync)]) {
            const file = await fetch(new URL(remote, response.url), { method: 'HEAD' });
            assert.equal(file.status, 200); assert.match(file.headers.get('content-type'), /javascript/);
        }
        assert.equal((await fetch(portalUrl + '/_mosaic/mf/asset/node/' + asset.split('/')[2] + '/mf-manifest.json')).status, 404);
    }

    await mkdir(blogDir);
    for (const file of ['server.mjs', 'blog-auth.jsx', 'blog-routing.mjs', 'comments-admin.js', 'comments-admin.html', 'comments-store.mjs'])
        await cp(join(root, 'examples/deploy-platform-blog', file), join(blogDir, file));
    await mkdir(join(blogDir, 'node_modules/@mosaic-base'), { recursive: true });
    for (const name of ['shell', 'server-sdk', 'permission', 'admin-embed', 'auth-ui', 'auth-sdk'])
        await symlink(join(root, 'packages', name), join(blogDir, 'node_modules/@mosaic-base', name), 'dir');
    for (const [name, lookup] of [['react', requireSite], ['react-dom', requireSite], ['sanitize-html', requireCore]])
        await symlink(dirname(lookup.resolve(name + '/package.json')), join(blogDir, 'node_modules', name), 'dir');
    const esbuildPath = join(root, 'node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild/lib/main.js');
    const { build } = require(esbuildPath);
    await build({ absWorkingDir: blogDir, entryPoints: ['blog-auth.jsx'], outfile: 'public/blog-auth.js',
        bundle: true, platform: 'browser', jsx: 'automatic', target: 'es2022', define: { 'process.env.NODE_ENV': '"production"' } });
    const startBlog = () => launch([join(blogDir, 'server.mjs')], blogDir, { ...serverEnv(blogKey), PORT: String(blogPort),
        BLOG_CATEGORY: 'mf-acceptance', BLOG_PUBLIC_ORIGIN: portalUrl, BLOG_COMMENT_DB: join(dir, 'comments.sqlite') });
    const blog = startBlog();
    await waitFor(blogUrl + '/healthz', blog);
    const url = portalUrl + '/blog/' + en.id;
    const raw = await fetch(url, { headers: { 'Accept-Language': 'en-US' } });
    assert.equal(raw.status, 200);
    assert.match(await raw.text(), /<h1>Registry published in English<\/h1>/);
    assert.equal((await fetch(portalUrl + '/auth')).status, 502);
    browser = await chromium.launch();
    const ctx = await browser.newContext({ locale: 'en-US' });
    const signedUp = await ctx.request.post(portalUrl + '/api/auth/realms/default-client/connections/' + source.sourceKey + '/register',
        { headers: { Origin: portalUrl }, data: { username: 'mf_reader', password: passphrase } });
    assert.equal((await signedUp.json()).code, 200);
    await ctx.request.post(portalUrl + '/api/auth/session/logout', { headers: { Origin: portalUrl } });
    const page = await ctx.newPage();
    const requests = [];
    page.on('request', entry => requests.push(new URL(entry.url()).pathname));
    await page.goto(url);
    await page.getByRole('heading', { name: 'Registry published in English' }).waitFor();
    assert.equal(await page.locator('body').evaluate(body => JSON.parse(body.dataset.mfBootstrap).revision), initial.revision);
    await appendFile(join(stock, 'auth/browser/remoteEntry.js'), '\n/* next official version */\n');
    await appendFile(join(stock, 'auth/node/remoteEntry.js'), '\n/* next official version */\n');
    const imported = localRegistry('import', stock);
    const auth = imported.producers.find(p => p.key === 'platform.auth');
    const candidate = auth.releases.find(row => row.version !== auth.liveVersion);
    assert(candidate);
    const activated = localRegistry('select', auth.key, candidate.version, String(imported.revision));
    assert.equal(activated.revision, imported.revision + 1);
    await page.locator('[data-blog-login]').click();
    const dialog = page.locator('dialog');
    await dialog.getByLabel('Username', { exact: true }).fill('mf_reader');
    await dialog.getByLabel('Password', { exact: true }).fill(passphrase);
    await dialog.getByRole('button', { name: 'Sign in with password', exact: true }).click();
    await page.locator('#comment-body').waitFor();
    const oldAuthPath = browserSnapshot.capabilities['auth.client'].entry;
    assert(requests.includes(oldAuthPath));
    assert(!requests.includes('/api/public/mf/registry'));
    assert((await ctx.cookies()).some(cookie => cookie.name === 'clientRefreshToken'));
    await ctx.clearCookies({ name: 'clientAccessToken' });
    await page.reload();
    await page.locator('#comment-body').waitFor();
    assert((await ctx.cookies()).some(cookie => cookie.name === 'clientAccessToken'));
    const afterLogin = page.url();
    await page.evaluate(() => { window.__mosaicRegistryDocument = true; });
    const picker = page.locator('[data-blog-locale]');
    await picker.locator('summary').click();
    await picker.locator('button[lang="zh-CN"]').click();
    await page.getByRole('heading', { name: '注册表中文已发布' }).waitFor();
    assert.equal(page.url(), afterLogin);
    assert(await page.evaluate(() => window.__mosaicRegistryDocument));
    await page.locator('[data-blog-logout]').click();
    await page.locator('[data-blog-login]').waitFor();
    await stop(blog);
    const newBlog = startBlog();
    await waitFor(blogUrl + '/healthz', newBlog);
    const nextDocument = await ctx.newPage();
    await nextDocument.goto(url);
    assert.equal(await nextDocument.locator('body').evaluate(body => JSON.parse(body.dataset.mfBootstrap).revision), activated.revision);
    await nextDocument.close();
    const rollback = localRegistry('select', auth.key, auth.liveVersion, String(activated.revision));
    assert.equal(rollback.revision, activated.revision + 1);
    pass('Default Site stopped: real blog SSR, pinned Browser login, unchanged URL locale switch, and logout');

    await stop(core);
    const restarted = launch([isolatedLoader], coreCwd, coreEnv);
    await waitFor(coreUrl + '/api/setup/status', restarted);
    assert.equal((await registry()).revision, rollback.revision);
    assert.equal((await fetch(portalUrl + oldAuthPath)).status, 200);
    const selected = (await fetch(portalUrl + '/api/public/mf/registry').then(r => r.json())).data;
    assert.equal(selected.capabilities['auth.client'].entry, oldAuthPath);
    await stop(newBlog);
    const rolledBackBlog = startBlog();
    await waitFor(blogUrl + '/healthz', rolledBackBlog);
    const rolledBackDocument = await browser.newPage({ locale: 'en-US' });
    await rolledBackDocument.goto(url);
    await rolledBackDocument.getByRole('heading', { name: 'Registry published in English' }).waitFor();
    assert.equal(await rolledBackDocument.locator('body').evaluate(body => JSON.parse(body.dataset.mfBootstrap).revision), rollback.revision);
    await rolledBackDocument.close();
    pass('Official activation, rollback, and Core restart preserved content and immutable assets');
    if (officialCutover) {
        const tuned = await registry();
        const legacySet = Object.fromEntries(Object.entries(tuned.selected).filter(([key]) => key.startsWith('platform.')));
        const mosaicSet = Object.fromEntries(tuned.producers.filter(row => row.official && row.key.startsWith('mosaic.'))
            .map(row => [row.key, row.releases[0].version]));
        assert.deepEqual(Object.keys(mosaicSet).sort(), ['mosaic.auth', 'mosaic.content', 'mosaic.shell']);
        await writeFile(join(dir, 'legacy.json'), JSON.stringify(legacySet));
        await writeFile(join(dir, 'mosaic.json'), JSON.stringify(mosaicSet));

        const readProjection = async format => {
            const response = await fetch(portalUrl + '/api/public/mf/registry' + (format ? '?format=' + format : ''));
            assert.equal(response.status, 200);
            return (await response.json()).data;
        };
        const pinnedLegacy = await ctx.newPage();
        await pinnedLegacy.goto(url);
        await pinnedLegacy.locator('[data-blog-login]').waitFor();
        const pinnedLegacyAuth = (await readProjection(2)).capabilities['auth.client'].entry;

        const candidate = localRegistry('select-set', join(dir, 'mosaic.json'), String(tuned.revision));
        assert.equal(candidate.revision, tuned.revision + 1);
        const active = await readProjection(3);
        assert.equal(active.generation, 'mosaic');
        assert.equal(active.capabilities['mosaic.navigation'].contractMajor, 2);
        assert.equal(Object.keys(active.capabilities).length, 11);
        assert.ok(!active.capabilities['mosaic.commerce.buyer']);
        assert.ok((await readProjection()).capabilities['auth.client']);
        assert.ok((await readProjection(2)).capabilities['platform.navigation']);

        let legacyAuthLoaded = false;
        pinnedLegacy.on('request', req => { if (new URL(req.url()).pathname === pinnedLegacyAuth) legacyAuthLoaded = true; });
        await pinnedLegacy.locator('[data-blog-login]').click();
        await pinnedLegacy.getByRole('dialog').getByLabel('Username', { exact: true }).waitFor();
        assert.ok(legacyAuthLoaded);
        await pinnedLegacy.close();

        await stop(rolledBackBlog);
        const modernBlog = startBlog();
        await waitFor(blogUrl + '/healthz', modernBlog);
        const pinnedModern = await ctx.newPage();
        await pinnedModern.goto(url);
        await pinnedModern.getByRole('heading', { name: /registry published in english|注册表中文已发布/i }).waitFor();
        const metadata = await pinnedModern.locator('body').evaluate(body => JSON.parse(body.dataset.mfBootstrap));
        assert.equal(metadata.generation, 'mosaic');
        assert.equal(metadata.revision, candidate.revision);

        const siteDirectory = join(root, 'packages/default-site');
        const siteKey = 'mosaic-default-site';
        await service(siteKey, { baseUrl: siteUrl });
        const startSite = () => launch([requireSite.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', String(sitePort)],
            siteDirectory, { ...serverEnv(siteKey), MOSAIC_PORTAL_PUBLIC_URL: portalUrl });
        const modernSite = startSite();
        await waitFor(siteUrl + '/api/health', modernSite);
        const siteBrowser = await browser.newPage({ locale: 'en-US' });
        const pageErrors = [];
        siteBrowser.on('pageerror', error => pageErrors.push(error.message));
        const siteSSR = await siteBrowser.goto(portalUrl);
        assert.equal(siteSSR.status(), 200);
        assert.ok((await siteSSR.text()).includes("mosaic.shell"), "SSR must serialize the Mosaic Shell projection");
        await siteBrowser.getByTestId('site-language-trigger').click();
        await siteBrowser.getByRole('menuitemradio').and(siteBrowser.locator('[lang=zh-CN]')).click();
        await siteBrowser.waitForFunction(() => document.documentElement.lang === 'zh-CN');
        assert.equal(siteBrowser.url(), portalUrl + '/');

        const restored = localRegistry('select-set', join(dir, 'legacy.json'), String(candidate.revision));
        const fresh = await readProjection(3);
        assert.equal(fresh.generation, 'legacy');
        assert.equal(fresh.revision, restored.revision);
        assert.equal(fresh.capabilities['platform.navigation'].contractMajor, 2);
        let modernAuthLoaded = false;
        const modernAuth = active.capabilities['mosaic.auth'].entry;
        pinnedModern.on('request', req => { if (new URL(req.url()).pathname === modernAuth) modernAuthLoaded = true; });
        await pinnedModern.locator('[data-blog-login]').click();
        await pinnedModern.getByRole('dialog').getByLabel(/username|用户名/i).waitFor();
        assert.ok(modernAuthLoaded);
        await pinnedModern.close();

        const siteAuth = siteBrowser.waitForRequest(req => new URL(req.url()).pathname === modernAuth);
        await siteBrowser.getByRole('button', { name: /sign in|登录/i }).first().click();
        await siteAuth;
        await siteBrowser.getByRole('dialog').waitFor();
        assert.deepEqual(pageErrors, []);
        await siteBrowser.close();

        await stop(modernSite);
        const restoredSite = startSite();
        await waitFor(siteUrl + '/api/health', restoredSite);
        const afterSiteRollback = await fetch(portalUrl);
        assert.equal(afterSiteRollback.status, 200);
        assert.ok((await afterSiteRollback.text()).includes("platform.shell"), "SSR must serialize the restored legacy Shell projection");
        pass('Production Default Site SSR hydrates the selected Browser locale and loads pinned Auth after a namespace rollback');

        await stop(modernBlog);
        const restoredBlog = startBlog();
        await waitFor(blogUrl + '/healthz', restoredBlog);
        const afterRollback = await ctx.newPage();
        await afterRollback.goto(url);
        await afterRollback.locator('[data-blog-login]').waitFor();
        const last = await afterRollback.locator('body').evaluate(body => JSON.parse(body.dataset.mfBootstrap));
        assert.equal(last.generation, 'legacy');
        assert.equal(last.revision, restored.revision);
        await afterRollback.close();
        pass('Official namespace activates and rolls back atomically; real Blog SSR and late Browser Auth follow their pinned releases without Commerce');
    }


    if (!officialCutover) {
    const { MosaicServerSdk } = requireSite('@mosaic-base/server-sdk');
    const { bindRegistryPair, startShell } = requireSite('@mosaic-base/shell/bootstrap');
    const { createNodeModuleLoader } = requireSite('@mosaic-base/shell/node');
    const { buildFederation } = await import(pathToFileURL(join(root, 'packages/shell/scripts/build-mf.mjs')));
    const { readBundle, verifyBundle } = requireCore('./dist/src/system/federation/capability-artifacts.js');
    const sdkOf = key => new MosaicServerSdk({ baseUrl: apiBaseUrl, serviceKey: key, serviceIdentitySecret: identity(key) });
    const consumer = await service('mf-test-consumer');
    const readerSdk = sdkOf(consumer.key);
    const request = (path, ...input) => api('system/' + path, ...input);
    const selection = async (producer, version) => request('mf/selection', 'POST', {
        producer, version, expectedRevision: (await registry()).revision,
    });
    async function host(requestListener) {
        const server = httpServer(requestListener).listen(0, '127.0.0.1');
        listeners.push(server);
        await once(server, 'listening');
        return 'http://127.0.0.1:' + server.address().port;
    }
    const releasePath = release => '/.well-known/mosaic-mf/sdk/' + release.version + '/mf-release.json';
    const writeRelease = (req, res, release, files) => {
        if (req.url === releasePath(release)) return res.setHeader('Content-Type', 'application/json').end(JSON.stringify(release));
        const reference = releasePath(release).replace('mf-release.json', '');
        const file = req.url.startsWith(reference) && files.get(req.url.slice(reference.length));
        return file ? res.end(file) : res.writeHead(404).end();
    };
    const hash = value => createHash('sha256').update(value).digest('hex');
    const indexed = bytes => Object.fromEntries([...bytes].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([path, body]) => [path, hash(body)]));
    async function createRelease(producer, bundleDir, capability, ends, version) {
        const release = { releaseVersion: 1, producer, version, targets: {}, capabilities: [{
            id: capability, major: 1, description: 'Independent MF integration test', usage: 'shell.getSdk(' + JSON.stringify(capability) + ')',
            exposes: Object.fromEntries(ends.map(end => [end, './sdk'])),
        }] };
        const files = new Map();
        for (const target of ends) {
            const bytes = await readBundle(join(bundleDir, target), true);
            release.targets[target] = { digest: verifyBundle(bytes, producer, target).digest, manifest: 'mf-manifest.json', files: indexed(bytes) };
            for (const [path, body] of bytes) files.set(target + '/' + path, body);
        }
        return {release, files};
    }
    const browserCapability = 'app.mf-test-browser-publisher.lookup';
    const browserProducer = 'app.mf-test-browser-publisher.sdk';
    const browserBuild = join(dir, 'browser-producer');
    await mkdir(browserBuild);
    await writeFile(join(browserBuild, 'package.json'), '{"name":"mf-test-extension","version":"1.0.0"}');
    await writeFile(join(browserBuild, 'sdk.js'), 'export function createSdk(){return{read:()=> "browser-extension-loaded"}}');
    await buildFederation({ root: browserBuild, name: 'ext_' + Buffer.from(browserProducer).toString('hex'),
        targets: ['browser'], exposes: { './sdk': './sdk.js' } });
    const { release: browserRelease, files: browserFiles } = await createRelease(browserProducer, join(browserBuild, 'dist/mf'), browserCapability, ['browser'], '1.0.0');
    let responseRelease = browserRelease;
    const browserOrigin = await host((req, res) => {
        if (req.url === '/.well-known/mosaic-manifest') return res.setHeader('Content-Type', 'application/json')
            .end(JSON.stringify({ manifestVersion: 2, appKey: 'mf-test-browser-publisher', name: 'Browser extension', entries: [], mfReleases: [releasePath(responseRelease)] }));
        writeRelease(req, res, responseRelease, browserFiles);
    });
    const browserKey = 'mf-test-browser-publisher';
    const browserPending = await request(declarations, 'POST', { origin: browserOrigin });
    assert.equal((await registry()).producers.some(row => row.key === browserProducer), false);
    await request(declarations + '/' + browserKey + '/approve', 'POST', approval(browserPending, []));
    const { registry: stagedBrowser } = await waitForRelease(request, browserProducer, '1.0.0');
    assert.equal(stagedBrowser.producers.find(row => row.key === browserProducer).releases.length, 1);
    const staged = '/mf/' + browserRelease.targets.browser.digest + '/mf-manifest.json';
    assert.equal((await fetch(portalUrl + staged)).status, 404);
    await selection(browserProducer, '1.0.0');
    await api('system/mf/selection', 'POST', { producer: 'platform.auth', version: auth.liveVersion, expectedRevision: (await registry()).revision }, 403);

    async function browserConsumer(capability, method, text) {
        const bundle = await build({ absWorkingDir: blogDir, stdin: { resolveDir: blogDir, contents:
            'import {readPublicBootstrap,createModuleLoader,startShell} from "@mosaic-base/shell/bootstrap";' +
            'const key=' + JSON.stringify(capability) + ',appId=' + JSON.stringify(consumer.key) + ';' +
            'const host={apiBaseUrl:"/api",capabilityOptions:{[key]:{scope:"notes"}},fetch:async()=>new Response(JSON.stringify({items:["notes-sdk-loaded"]}),{status:200,headers:{"Content-Type":"application/json"}})};' +
            'readPublicBootstrap(appId).then(bootstrap=>startShell({bootstrap,loader:createModuleLoader({target:"browser"}),host})).then(async shell=>{' +
            'document.body.textContent=await (await shell.getSdk(key))[' + JSON.stringify(method) + ']();' +
            'await shell.dispose();}).catch(error=>{document.body.textContent=error.message;});' },
            write: false, bundle: true, platform: 'browser', target: 'es2022' });
        const tab = await ctx.newPage();
        try {
            await tab.route(portalUrl + '/__independent_consumer_fixture', route => route.fulfill({ contentType: 'text/html', body: '<body>Starting fixture</body>' }));
            await tab.goto(portalUrl + '/__independent_consumer_fixture');
            await tab.addScriptTag({ content: bundle.outputFiles[0].text });
            await tab.getByText(text, { exact: true }).waitFor({ timeout: 8000 });
        } finally { await tab.close(); }
    }
    await browserConsumer(browserCapability, 'read', 'browser-extension-loaded');
    pass('Browser extension discovered automatically, hidden before activation and loaded by an independent consumer');
    assert.equal((await fetch(portalUrl + staged)).status, 200);

    const notesCapability = 'app.mosaic-notes.personal', notesProducer = 'app.mosaic-notes.sdk';
    const notesKey = 'mosaic-notes', notesPort = await port(), notesBackend = 'http://127.0.0.1:' + notesPort;
    const notesDir = join(root, 'examples/mosaic-notes');
    let notesHost;
    if (notesImage) {
        const name = 'mosaic-notes-declaration-' + randomBytes(8).toString('hex');
        execFileSync('docker', ['run', '-d', '--rm', '--name', name, '--publish', '127.0.0.1:' + notesPort + ':8186',
            '--env', 'MOSAIC_NOTES_DATABASE_PATH=/data/notes/notes.sqlite', '--env', 'MOSAIC_NOTES_API_URL', '--env', 'MOSAIC_NOTES_IDENTITY_SECRET', notesImage], {
            env: { ...process.env, MOSAIC_NOTES_API_URL: apiBaseUrl,
                MOSAIC_NOTES_IDENTITY_SECRET: identity(notesKey) }, stdio: 'pipe',
        });
        notesContainer = name;
        // The isolated Core publishes absolute private Node URLs. Give Notes
        // the same loopback address inside Docker without rebasing those URLs.
        execFileSync('docker', ['exec', '-d', notesContainer, 'node', '-e', `
            const net=require('node:net'),port=Number(process.argv[1]);
            net.createServer(client=>{
                const upstream=net.connect(port,'host.docker.internal');
                client.on('error',()=>upstream.destroy());
                upstream.on('error',()=>client.destroy());
                client.pipe(upstream).pipe(client);
            }).listen(port,'127.0.0.1');
        `, String(corePort)], { stdio: 'pipe' });
    } else {
        notesHost = launch([join(notesDir, 'server.mjs')], notesDir, {
            ...common, PORT: String(notesPort), MOSAIC_NOTES_API_URL: apiBaseUrl,
            MOSAIC_NOTES_IDENTITY_SECRET: identity(notesKey), MOSAIC_NOTES_DATABASE_PATH: join(dir, 'notes.sqlite'),
        });
    }
    await waitFor(notesBackend + '/health', notesHost);
    if (notesContainer) {
        execFileSync('docker', ['exec', notesContainer, 'node', '-e',
            "fetch(process.env.MOSAIC_NOTES_API_URL+'/setup/status',{signal:AbortSignal.timeout(10000)}).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"],
        { stdio: 'pipe' });
        pass('Notes runs in an isolated production container and reaches the fresh Core');
    }
    let nextMaterial;
    const notesOrigin = await host(async (req, res) => {
        try {
            const discovery = await nextMaterial?.(req.url, req.method);
            if (discovery) return res.writeHead(discovery.status, discovery.headers).end(discovery.body);
            const headers = { ...req.headers };
            delete headers.host;
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            const response = await fetch(notesBackend + req.url, { method: req.method, headers, redirect: 'manual',
                ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
            res.writeHead(response.status, Object.fromEntries(response.headers));
            res.end(Buffer.from(await response.arrayBuffer()));
        } catch { res.writeHead(502).end(); }
    });
    const notesApp = await fetch(notesOrigin + '/.well-known/mosaic-manifest').then(response => response.json());
    const notesRelease = await fetch(notesOrigin + notesApp.mfReleases[0]).then(response => response.json());
    const notesPublisher = await integrate(request, notesKey, notesOrigin, ['shell-config:read', 'auth:introspect']);
    await waitForRelease(request, notesProducer, '1.0.0');
    const allowed = (await credential(request, consumer.key, {serviceId: consumer.id}, [notesCapability])).credential;
    const otherService = await service('mf-reader-without-node-access');
    const denied = (await credential(request, otherService.key, { serviceId: otherService.id }, [])).credential;
    await selection(notesProducer, '1.0.0');
    await browserConsumer(notesCapability, 'list', 'notes-sdk-loaded');

    await stop(portal);
    portal = startPortal();
    await waitFor(portalUrl + '/api/health', portal);
    const notesContext = await browser.newContext({ locale: 'en-US' });
    const account = await notesContext.request.post(portalUrl + '/api/auth/realms/default-client/connections/' + source.sourceKey + '/register',
        { headers: { Origin: portalUrl }, data: { username: 'mf_notes_visitor', password: passphrase } });
    assert.equal((await account.json()).code, 200);
    const notesPage = await notesContext.newPage();
    await notesPage.goto(portalUrl + '/notes/mine?locale=en-US');
    await notesPage.getByRole('status').filter({ hasText: 'Session verified' }).waitFor();
    await notesPage.getByLabel('Title', { exact: true }).fill('Independent private Notes record');
    await notesPage.getByLabel('Body', { exact: true }).fill('Saved through Browser MF and loaded through Node MF');
    await notesPage.getByRole('button', { name: 'Save note', exact: true }).click();
    await notesPage.getByRole('heading', { name: 'Independent private Notes record' }).waitFor();
    const sessionCookie = async context => {
        // Chromium allows Secure cookies on loopback, although URL-filtered
        // Playwright cookie queries and its HTTP client apply the scheme check.
        const access = (await context.cookies()).find(cookie => cookie.name === 'clientAccessToken' && cookie.domain === new URL(portalUrl).hostname);
        assert(access, 'Expected a real visitor session cookie');
        redactValues.push(access.value);
        return access.name + '=' + access.value;
    };
    const notesCookie = await sessionCookie(notesContext);
    const anonymousContext = await browser.newContext();
    assert.equal((await anonymousContext.request.get(portalUrl + '/api/notes/mine')).status(), 401);
    const otherContext = await browser.newContext();
    const otherAccount = await otherContext.request.post(portalUrl + '/api/auth/realms/default-client/connections/' + source.sourceKey + '/register',
        { headers: { Origin: portalUrl }, data: { username: 'mf_notes_other', password: passphrase } });
    assert.equal((await otherAccount.json()).code, 200);
    const otherCookie = await sessionCookie(otherContext);
    const ownList = await fetch(portalUrl + '/api/notes/mine', { headers: { Cookie: notesCookie } });
    assert.equal(ownList.status, 200);
    const stored = await ownList.json();
    const storedPath = portalUrl + '/api/notes/mine/' + stored.items[0].id;
    for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await fetch(storedPath, {
        method, headers: { Origin: portalUrl, Cookie: otherCookie, 'Content-Type': 'application/json' },
        ...(method === 'PUT' && { body: JSON.stringify({ title: 'Denied', body: '' }) }),
    })).status, 404);

    const privateSnapshot = await readerSdk.getRegistrySnapshot(allowed);
    const privateEntry = privateSnapshot.node.capabilities[notesCapability].entry;
    const privateResponse = await fetch(privateEntry, { headers: { 'x-mosaic-mf-credential': allowed } });
    assert.equal(privateResponse.status, 200);
    const privateManifest = await privateResponse.json();
    for (const file of ['mf-manifest.json', privateManifest.metaData.remoteEntry.name, ...privateManifest.exposes.flatMap(item => item.assets.js.sync)]) {
        assert.equal((await fetch(new URL(file, privateEntry))).status, 404);
        assert.equal((await fetch(new URL(file, privateEntry), { headers: { 'x-mosaic-mf-credential': denied } })).status, 404);
    }
    assert(!(await readerSdk.getRegistrySnapshot()).node.capabilities[notesCapability]);
    const protectedLoader = createNodeModuleLoader({ privateAssets: { origin: coreUrl, credential: allowed } });
    try {
        const node = bindRegistryPair(privateSnapshot, consumer.key).node;
        const notesShell = await startShell({ bootstrap: node, loader: protectedLoader, host: {
            apiBaseUrl: portalUrl + '/api', capabilityOptions: { [notesCapability]: { scope: 'notes' } },
            httpPolicies: { [notesCapability]: { headers: { Cookie: notesCookie } } },
        } });
        try { assert.deepEqual((await (await notesShell.getSdk(notesCapability)).list()).map(note => note.title), ['Independent private Notes record']); }
        finally { await notesShell.dispose(); }
    } finally { protectedLoader.close(); }
    let workbench, workbenchPort, workbenchChild, workbenchCredential, workbenchStatus;
    const workbenchKey = 'notes-workbench';
    async function startWorkbench() {
        if (workbenchChild) await stop(workbenchChild);
        workbenchChild = launch([join(workbench, 'server.mjs')], workbench, {
            ...common, PORT: String(workbenchPort), MOSAIC_WORKBENCH_API_URL: apiBaseUrl,
            MOSAIC_WORKBENCH_IDENTITY_SECRET: identity(workbenchKey),
            ...(workbenchCredential && { MOSAIC_WORKBENCH_MF_CREDENTIAL: workbenchCredential }),
        });
        await waitFor('http://127.0.0.1:' + workbenchPort + '/health', workbenchChild);
    }
    async function verifyWorkbench(version, digest) {
        if (!workbench) return;
        const url = portalUrl + '/workbench';
        const ownTitle = 'Independent private Notes record' + (version === '1.1.0' ? ' [1.1.0]' : '');
        await Promise.all(Array.from({ length: 10 }, async (_, index) => {
            const response = await fetch(url, { headers: { Cookie: index % 2 ? notesCookie : otherCookie } });
            assert.equal(response.status, 200);
            const html = await response.text();
            assert(html.includes('Server SDK snapshot'), html.slice(-900));
            assert.equal(html.includes(ownTitle), Boolean(index % 2));
            if (version === '1.0.0') assert(!html.includes('Independent private Notes record [1.1.0]'));
        }));
        assert.match(await anonymousContext.request.get(url).then(response => response.text()), /A user session is required/);
        const page = await notesContext.newPage();
        try {
            const browserAsset = page.waitForResponse(response => response.url().includes('/mf/' + digest + '/remoteEntry.js') && response.ok());
            await page.goto(url);
            await browserAsset;
            const section = page.getByRole('region', { name: 'Browser SDK consumer' });
            await section.getByRole('heading', { name: ownTitle, exact: true }).waitFor();
            await section.getByRole('button', { name: 'Refresh records' }).click();
            const pair = await sdkOf(workbenchKey).getRegistrySnapshot(workbenchCredential);
            assert.equal(pair.browser.capabilities[notesCapability].version, version);
            assert.equal(pair.node.capabilities[notesCapability].version, version);
            console.log('WORKBENCH ' + JSON.stringify({ version, revision: pair.node.revision,
                browserDigest: digest, nodeDigest: pair.node.capabilities[notesCapability].entry.split('/').at(-2) }));
        } finally { await page.close(); }
    }
    if (notesKit) {
        const buildEnv = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
        workbench = await buildNotesWorkbench({ kit: notesKit, directory: dir, notes: notesDir, env: { ...buildEnv, CI: 'true' } });
        workbenchPort = await port();
        await startWorkbench();
        workbenchStatus = await integrate(request, workbenchKey, 'http://127.0.0.1:' + workbenchPort, ['shell-config:read']);
        workbenchCredential = (await credential(request, workbenchKey, workbenchStatus, [notesCapability])).credential;
        redactValues.push(workbenchCredential);
        await startWorkbench();
        await stop(portal);
        portal = startPortal();
        await waitFor(portalUrl + '/api/health', portal);
        await verifyWorkbench('1.0.0', notesRelease.targets.browser.digest);
    }
    const buildRoot = join(dir, 'notes-next');
    await mkdir(buildRoot);
    await writeFile(join(buildRoot, 'package.json'), '{"name":"notes-next","version":"1.1.0","type":"module"}');
    const factory = await readFile(join(notesDir, 'sdk.mjs'), 'utf8');
    assert(factory.includes('list: async () => (await http.get(path)).items,'));
    await writeFile(join(buildRoot, 'sdk.mjs'), factory.replace("import { defineSdk } from '@mosaic-base/app-runtime';", "")
        .replace("export default defineSdk(createSdk);", "export default createSdk;")
        .replace('list: async () => (await http.get(path)).items,',
            'list: async () => (await http.get(path)).items.map(note => ({ ...note, title: note.title + " [1.1.0]" })),'));
    const { buildApplication } = await import('../packages/app-build/index.mjs');
    const { createDiscoveryHandler } = await import('../packages/app-runtime/server.mjs');
    const { manifestVersion, mfReleases, ...integrated } = notesApp;
    const { directory } = await buildApplication({ root: buildRoot, definition: { ...integrated, sdkPackages: [{
        name: 'sdk', exports: { personal: {
            source: './sdk.mjs', major: 1, targets: ['browser', 'node'],
            description: 'Manage private notes belonging to the current visitor.',
            usage: 'Set the registered Notes API scope in capabilityOptions and call list().',
        } },
    }] } });
    nextMaterial = createDiscoveryHandler({ root: directory });
    const next = await fetch(notesOrigin + '/.well-known/mosaic-mf/sdk/1.1.0/mf-release.json').then(response => response.json());
    const changedSource = await refresh(request, notesKey, notesPublisher, notesOrigin);
    assert.equal(changedSource.state, 'active');
    await waitForRelease(request, notesProducer, '1.1.0');
    assert.equal((await readerSdk.getRegistrySnapshot(allowed)).node.capabilities[notesCapability].version, '1.0.0');
    await selection(notesProducer, '1.1.0');
    const afterUpdate = await readerSdk.getRegistrySnapshot(allowed);
    for (const target of ['browser', 'node']) assert.equal(afterUpdate[target].capabilities[notesCapability].version, '1.1.0');
    const published = await request(declarations + '/' + notesKey + '/publication', 'POST', { ...baseline(changedSource), publicEnabled: true });
    async function publicVersion(version) {
        const projection = await fetch(portalUrl + notesPublisher.publicPath).then(response => response.json());
        const current = await readerSdk.getRegistrySnapshot(allowed);
        assert.equal(projection.registryRevision, current.browser.revision);
        assert.equal(projection.browserCapabilities.find(cap => cap.id === notesCapability).version, version);
        for (const target of ['browser', 'node']) assert.equal(current[target].capabilities[notesCapability].version, version);
    }
    await publicVersion('1.1.0');
    if (workbench) { await startWorkbench(); await verifyWorkbench('1.1.0', next.targets.browser.digest); }
    await selection(notesProducer, '1.0.0');
    await publicVersion('1.0.0');
    if (workbench) { await startWorkbench(); await verifyWorkbench('1.0.0', notesRelease.targets.browser.digest); }
    const retained = await fetch(storedPath, { headers: { Cookie: notesCookie } }).then(response => response.json());
    assert.equal(retained.item.title, stored.items[0].title);
    assert.equal(retained.item.body, stored.items[0].body);
    await publicVersion('1.0.0');
    await api('system/mf/identities/revoke', 'POST', { serviceId: consumer.id });
    assert(!(await readerSdk.getRegistrySnapshot(allowed)).node.capabilities[notesCapability]);
    assert.equal((await fetch(privateEntry, { headers: { 'x-mosaic-mf-credential': allowed } })).status, 404);
    if (workbench) {
        await request('mf/identities/revoke', 'POST', { serviceId: workbenchStatus.serviceId });
        await startWorkbench();
        assert.match(await fetch(portalUrl + '/workbench', { headers: { Cookie: notesCookie } }).then(response => response.text()), /Capability unavailable/);
    }
    const disabled = await request(declarations + '/' + notesKey + '/enabled', 'POST', { ...baseline(published), enabled: false });
    assert.equal((await fetch(portalUrl + notesPublisher.publicPath)).status, 404);
    assert.equal((await notesContext.request.get(portalUrl + '/api/notes/mine')).status(), 404);
    assert.equal((await fetch(portalUrl + staged)).status, 200);
    assert.equal(disabled.state, 'stopped');
    await anonymousContext.close();
    await otherContext.close();
    await notesContext.close();
    pass('Real Notes Browser and Node SDK loaded; both targets upgraded and rolled back together; revocation protects pinned assets');

    if (minimalOutput) {
        const key = 'mf-minimal-host', runtime = join(root, 'examples/shell-consumer'), listen = await port();
        const origin = 'http://127.0.0.1:' + listen;
        await service(key, { baseUrl: origin });
        await api('system/i18n/entries', 'POST', { namespace: 'mf-minimal-host', key: 'greeting',
            translations: { 'en-US': 'Real Node registry greeting', 'zh-CN': '真实浏览器词条' } });
        const next = createRequire(join(runtime, 'package.json')).resolve('next/dist/bin/next');
        const host = launch([next, 'start', '-H', '127.0.0.1', '-p', String(listen)], runtime, {
            ...common, MOSAIC_SHELL_OUTPUT_DIR: minimalOutput, MOSAIC_SHELL_API_URL: apiBaseUrl, MOSAIC_SHELL_APP_ID: key,
            MOSAIC_SHELL_SERVICE_KEY: key, MOSAIC_SHELL_SERVICE_IDENTITY_SECRET: identity(key), MOSAIC_SHELL_NAMESPACE: key,
        });
        await waitFor(origin, host);
        assert.match(await fetch(origin).then(r => r.text()), /Real Node registry greeting/);
        const publicCatalog = await fetch(origin + '/api/public/mf/registry');
        assert.equal(publicCatalog.headers.get('cache-control'), 'no-store');
        const tab = await ctx.newPage();
        await tab.goto(origin);
        await tab.getByRole('button', { name: '中文', exact: true }).click();
        await tab.locator('#csr-message').filter({ hasText: '真实浏览器词条' }).waitFor();
        await tab.close();
        pass('Standalone minimal host loads real SSR and Browser SDK without any per-app mappings');
    }

    if (contentOutput) {
        const owner = 'zone-content', runtime = join(root, 'packages/zone-content'), listen = await port();
        const origin = 'http://127.0.0.1:' + listen;
        const existing = (await api('system/services')).find(row => row.key === 'mosaic-blog-public-pages');
        await api('system/services/' + existing.key, 'DELETE', { expectedServiceId: existing.id, expectedRevision: existing.configurationRevision });
        await service(owner, { baseUrl: origin, healthPath: '/api/health', trustLevel: 'first-party' });
        const next = createRequire(join(runtime, 'package.json')).resolve('next/dist/bin/next');
        const child = launch([next, 'start', '-H', '127.0.0.1', '-p', String(listen)], runtime, {
            ...serverEnv(owner), MOSAIC_ZONE_CONTENT_OUTPUT_DIR: contentOutput, MOSAIC_CONTENT_BLOG_CATEGORY: 'mf-acceptance',
        });
        await waitFor(origin + '/api/health', child);
        const { configureContentBlog } = await import('../deploy/runtime/content-blog.mjs');
        const change = mode => configureContentBlog({ mode, origin: portalUrl, token: admin, category: 'mf-acceptance' });
        assert.equal((await change('install')).state, 'ready');
        await stop(portal);
        portal = startPortal();
        await waitFor(portalUrl + '/api/health', portal);
        const html = await fetch(portalUrl + '/blog', { headers: { 'Accept-Language': 'en-US' } }).then(r => r.text());
        assert.match(html, /Registry published in English/);
        const asset = html.match(/\/content-static\/_next\/static\/[^"\s<>]+\.js/)?.[0];
        assert(asset, 'Expected the SSR response to reference a Content-owned Next chunk');
        assert.equal((await fetch(portalUrl + asset, { method: 'HEAD' })).status, 200);
        assert.equal((await fetch(portalUrl + '/content-static' + oldAuthPath)).status, 404);
        assert.equal((await change('disable')).state, 'disabled');
        assert.equal((await fetch(portalUrl + '/blog')).status, 404);
        assert.equal((await fetch(portalUrl + asset, { method: 'HEAD' })).status, 200);
        assert.equal((await fetch(portalUrl + oldAuthPath)).status, 200);
        assert.equal((await change('enable')).state, 'ready');
        assert.match(await fetch(portalUrl + '/blog', { headers: { 'Accept-Language': 'en-US' } }).then(r => r.text()), /Registry published in English/);
        pass('Optional Content Blog installs, disables and re-enables while its Next assets and global MF stay separate');
    }
    }
} catch (error) {
    console.error(redact(log.slice(-7100)));
    throw error;
} finally {
    await browser?.close();
    if (notesContainer) {
        try { execFileSync('docker', ['stop', '--time=3', notesContainer], { stdio: 'pipe' }); }
        catch { /* --rm also removes an already exited test container */ }
    }
    for (const server of listeners) { server.closeAllConnections(); server.close(); }
    for (const child of children.reverse()) await stop(child);
    await rm(dir, { recursive: true, force: true });
}
