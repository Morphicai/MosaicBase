import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { composeRequiredKeys } from '../deploy/entrypoint/env-contract.mjs';
import { verifyPayloadArticles } from '../packages/core/src/system/article/article-content.acceptance.mjs';
import { verifyFormContent } from '../packages/core/src/system/form/__tests__/form-content.http.mjs';

const withBlog = process.argv.includes('--blog');
const withPromotions = process.argv.includes('--promotions');
const withManaged = process.argv.includes('--managed');
const withManagedMedia = process.argv.includes('--managed-media');
const withMetadata = process.argv.includes('--metadata');
const withManagedApp = process.argv.includes('--managed-app');
const withSystemModels = process.argv.includes('--system-models');
const withBrowser = process.env.MOSAIC_PAYLOAD_BROWSER === '1';
const imageProject = process.env.MOSAIC_PAYLOAD_IMAGE_PROJECT;
const rebuildCore = process.env.MOSAIC_PAYLOAD_REBUILD_CORE === '1';
const previousCore = process.env.MOSAIC_PAYLOAD_PREVIOUS_CORE;
const externalKit = process.env.MOSAIC_PAYLOAD_DEVELOPER_KIT;
const evidencePath = process.env.MOSAIC_PAYLOAD_EVIDENCE_PATH;
assert.ok(!withBrowser || withBlog || withManaged || withSystemModels || withManagedMedia || withMetadata, 'Browser checks require a browser-enabled flow');
assert.ok(!(withBlog && withManaged), 'The two flows use different language fixtures. Run them separately.');
assert.ok(!imageProject || /^mosaic-content-[a-f0-9]{12}$/.test(imageProject), 'Use the image project from a previous isolated acceptance build');
assert.ok(!previousCore || /^mosaic-content-[a-f0-9]{12}-core(?::latest)?$/.test(previousCore), 'Use a local previous Payload Core image');
assert.ok(!(previousCore && withSystemModels), 'Use the upgrade probe separately from fresh system model definitions');
assert.ok(!externalKit || withMetadata && withBlog, 'External ClientSDK acceptance exercises the article and metadata publication fixtures');
assert.ok(!evidencePath || externalKit, 'Internal delivery evidence requires external SSR');
const root = new URL('../', import.meta.url);
const requireCore = createRequire(new URL('../packages/core/package.json', import.meta.url));
const randomSecret = () => randomBytes(32).toString('base64');
const project = 'mosaic-content-' + randomBytes(6).toString('hex');
const account = 'content-owner';
const password = randomSecret();
const siteName = 'Mosaic fresh content';
const englishHome = 'Payload Compose homepage';

async function freePort() {
    const listener = createServer().listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const { port } = listener.address();
    await new Promise(resolve => listener.close(resolve));
    return port;
}

const [corePort, adminPort, portalPort] = await Promise.all([freePort(), freePort(), freePort()]);
const core = `http://127.0.0.1:${corePort}/api`;
const admin = `http://127.0.0.1:${adminPort}`;
const portal = `http://127.0.0.1:${portalPort}`;
const signing = Object.fromEntries(composeRequiredKeys.map(key => [key, randomSecret()]));
const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, ...signing,
    MOSAIC_CORE_PORT: String(corePort), MOSAIC_ADMIN_PORT: String(adminPort), MOSAIC_PORTAL_PORT: String(portalPort),
    SITE_DOMAIN: admin, SITE_PUBLIC_URL: portal,
    MOSAIC_ADMIN_PUBLIC_URL: admin, MOSAIC_PORTAL_PUBLIC_URL: portal, MOSAIC_AUTH_PUBLIC_ORIGIN: portal,
    MOSAIC_CONTENT_BLOG_CATEGORY: 'payload-acceptance',
    MOSAIC_CONTENT_BLOG_IMAGE: `${project}-blog:local`,
};
const base = ['compose', '--project-name', project, '--env-file', '/dev/null', '-f', 'docker-compose.cms.yml'];
const selected = [...base, ...(withBlog ? ['-f', 'docker-compose.content.yml'] : [])];
const external = [...selected, '-f', 'docker-compose.external-postgres.yml'];
const secrets = [password, ...Object.values(signing)];
const redact = text => secrets.reduce((output, secret) => output.replaceAll(secret, '[redacted]'), text);

async function docker(args, { stream = false, allowFailure = false } = {}) {
    const child = spawn('docker', args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errors = '';
    child.stdout.on('data', value => { output += value; if (stream) process.stdout.write(redact(String(value))); });
    child.stderr.on('data', value => { errors += value; if (stream) process.stderr.write(redact(String(value))); });
    const [status] = await once(child, 'exit');
    if (!allowFailure) assert.equal(status, 0, redact(errors).slice(-4000));
    return output.trim();
}

async function api(path, { method = 'GET', token, body, status } = {}) {
    const response = await fetch(core + path, {
        method, signal: AbortSignal.timeout(20000),
        headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && !(body instanceof FormData) && { 'Content-Type': 'application/json' }) },
        ...(body && { body: body instanceof FormData ? body : JSON.stringify(body) }),
    });
    const data = await response.json();
    if (status) assert.equal(response.status, status, redact(`${method} ${path} (${data.message ?? data.msg ?? ''})`));
    else assert.ok(response.ok && data.code === 200, redact(`${method} ${path} → ${response.status} / ${data.code} (${data.message ?? data.msg ?? ''})`));
    return data.data;
}

async function platformQuery(statement) {
    return docker([...base, 'exec', '-T', '--user', 'postgres', 'postgres',
        'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-d', 'mosaic_platform', '-c', statement]);
}

async function queueSystemModelChanges(actions) {
    const id = await docker([...base, 'ps', '-q', 'postgres']);
    const psql = ['exec', '--user', 'postgres', '-i', id, 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-d', 'mosaic_content'];
    const barrier = spawn('docker', psql, { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = createInterface({ input: barrier.stdout, terminal: false });
    const output = lines[Symbol.asyncIterator]();
    const pending = [];
    const closed = once(barrier, 'close');
    barrier.stdin.write(`BEGIN;
SELECT 'locked' FROM managed_models WHERE owner_kind = 'system' AND owner_key = 'mosaic' AND model_key = '_articles' FOR UPDATE;
`);
    try {
        assert.equal((await output.next()).value, 'BEGIN');
        // Wait for the SELECT result after its row lock has been acquired.
        assert.equal((await output.next()).value, 'locked');
        for (const { lock, run } of actions) {
            const outcome = run();
            outcome.catch(() => {});
            pending.push(outcome);
            let waiting = false;
            for (let attempt = 0; attempt < 50 && !waiting; attempt++) {
                const rows = await docker([...psql, '-c', `SELECT count(*) FROM pg_stat_activity
                    WHERE datname = current_database() AND wait_event_type = 'Lock'
                      AND query LIKE '%FROM managed_models WHERE owner_kind = %FOR ${lock}'`]);
                waiting = Number(rows) > 0;
                if (!waiting) await delay(50);
            }
            assert.ok(waiting, `Request must queue on the article model's ${lock} row lock`);
        }
    } finally {
        barrier.stdin.end('ROLLBACK;\n');
        await closed;
        lines.close();
    }
    await Promise.all(pending);
}

async function queueSitePolicyChanges(actions) {
    const id = await docker([...base, 'ps', '-q', 'postgres']);
    const psql = ['exec', '--user', 'postgres', '-i', id, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-d', 'mosaic_content'];
    const barrier = spawn('docker', psql, { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = createInterface({ input: barrier.stdout, terminal: false });
    const output = lines[Symbol.asyncIterator]();
    const closed = once(barrier, 'close');
    const pending = [];
    barrier.stdin.write("BEGIN;\nSELECT pg_advisory_xact_lock(1942869115, 1);\nSELECT 'locked';\n");
    try {
        assert.equal((await output.next()).value, '');
        assert.equal((await output.next()).value, 'locked');
        for (const action of actions) {
            const outcome = action();
            outcome.catch(() => {});
            pending.push(outcome);
            let waiting = false;
            for (let attempt = 0; attempt < 50 && !waiting; attempt++) {
                const rows = await docker([...psql, '-c', `SELECT count(*) FROM pg_stat_activity
                    WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = 'advisory'
                    AND query LIKE '%pg_advisory_xact_lock%1942869115%'`]);
                waiting = Number(rows) >= pending.length;
                if (!waiting) await delay(50);
            }
            assert.ok(waiting, 'The mutation is waiting at the site content policy lock');
        }
    } finally {
        barrier.stdin.end('ROLLBACK;\n');
        await closed;
        lines.close();
    }
    await Promise.all(pending);
}

async function withProductionNodeShell(check, ...args) {
    const command = `
        const assert = require('node:assert/strict');
        const { readFileSync } = require('node:fs');
        const { MosaicServerSdk } = require('@mosaic-base/server-sdk');
        const { bindRegistryPair, startShell } = require('@mosaic-base/shell/bootstrap');
        const { createNodeModuleLoader } = require('@mosaic-base/shell/node');
        (async () => {
            const { MOSAIC_API_URL: apiBaseUrl, MOSAIC_SERVICE_KEY: serviceKey, MOSAIC_SERVICE_IDENTITY_SECRET_FILE: file } = process.env;
            const serviceIdentitySecret = process.env.MOSAIC_SERVICE_IDENTITY_SECRET || readFileSync(file, 'utf8').trim();
            const server = new MosaicServerSdk({ baseUrl: apiBaseUrl, serviceKey, serviceIdentitySecret });
            const { node } = bindRegistryPair(await server.getRegistrySnapshot(), serviceKey);
            const loader = createNodeModuleLoader();
            const shell = await startShell({ bootstrap: node, loader, host: { apiBaseUrl } });
            try { await (${check.toString()})(shell, ...process.argv.slice(1)); }
            finally { await shell.dispose(); loader.close(); }
        })().catch(error => { console.error(error.message); process.exitCode = 1; });
    `;
    await docker([...base, 'exec', '-T', 'default-site', 'node', '-e', command, ...args]);
}

async function readProductionNodeModels(article, namespace) {
    await withProductionNodeShell(async (shell, id, language, namespace) => {
        const article = await (await shell.getSdk('content.articles')).getById(id, language);
        assert.deepEqual(article.extensions, { readingMinutes: 5 });
        assert.deepEqual(await (await shell.getSdk('site.config')).getExtensions(), { brandLine: 'Mosaic extension' });
        assert.deepEqual(await (await shell.getSdk('i18n.messages')).load(namespace, 'en-US'), { title: 'Imported translation' });
    }, String(article.id), article.language, namespace);
    console.log('PASS production Node MF serves article extensions and string-only i18n.messages through Shell');
}

async function homepage(expected) {
    const response = await fetch(portal, { signal: AbortSignal.timeout(15000) });
    assert.ok(response.ok, `Portal homepage returned ${response.status}`);
    const html = await response.text();
    const heading = html.match(/<h1 id="home-title"[^>]*>([^<]+)<\/h1>/)?.[1];
    assert.equal(heading, expected, 'Homepage did not render the expected title');
    return html;
}

async function blogPage(language) {
    const deadline = Date.now() + 65000;
    for (;;) {
        const response = await fetch(portal + '/blog', { headers: { 'Accept-Language': language }, signal: AbortSignal.timeout(15000) });
        // Portal refreshes its service directory every 60 seconds in the production runtime.
        if (response.status !== 404 || Date.now() >= deadline) return response;
        await response.body?.cancel();
        await delay(1000);
    }
}

async function inspectRunningImages() {
    const rows = (await docker([...base, 'ps', '--format', 'json'])).split('\n').map(row => JSON.parse(row));
    for (const row of rows) {
        assert.equal(row.Health, 'healthy', `${row.Service} health`);
        const bytes = Number(await docker(['image', 'inspect', '--format', '{{.Size}}', row.Image]));
        console.log(`${row.Service} image: ${(bytes / (1024 ** 2)).toFixed(1)} MiB, ${row.Health}`);
        if (row.Service === 'core') {
            await docker(['run', '--rm', '--entrypoint', 'sh', row.Image, '-ec',
                'test -z "$(ls -A /data/sqlite)" && test -z "$(ls -A /data/media)" && test ! -e /run/mosaic-database/platform-password']);
        }
    }
    const memory = await docker(['stats', '--no-stream', '--format', '{{.Name}} {{.MemUsage}}', ...rows.map(row => row.ID)]);
    console.log(memory);
}

async function checkExternalPostgres(expected) {
    const postgres = await docker([...base, 'ps', '-q', 'postgres']);
    const credential = async key => {
        const value = await docker(['exec', postgres, 'cat', `/run/mosaic-database/${key}`]);
        assert.match(value, /^[a-f0-9]{64}$/);
        secrets.push(value);
        return value;
    };
    const contentPassword = await credential('content-password');
    Object.assign(env, {
        POSTGRES_HOST: 'postgres', POSTGRES_DATABASE: 'mosaic_platform', POSTGRES_USERNAME: 'mosaic_platform',
        POSTGRES_PASSWORD: await credential('platform-password'),
        MOSAIC_CONTENT_POSTGRES_URL: `postgresql://mosaic_content:${contentPassword}@postgres:5432/mosaic_content`,
        MOSAIC_CONTENT_SECRET: await credential('content-secret'),
    });
    const services = (await docker([...external, 'config', '--services'])).split('\n');
    assert.ok(!services.includes('postgres'), 'The external profile never selects the bundled service');
    const image = async () => docker(['inspect', '--format', '{{.Image}}', await docker([...base, 'ps', '-q', 'core'])]);
    const before = await image();
    await docker([...external, 'up', '-d', '--no-build', '--force-recreate', '--wait', '--wait-timeout', '120', 'core'], { stream: true });
    assert.equal(await docker([...base, 'ps', '-q', 'postgres']), postgres);
    assert.equal(await image(), before);
    assert.equal((await api('/setup/status')).isInitialized, true);
    await homepage(expected);
    console.log('PASS external PostgreSQL override reuses the Core image and a pre-existing PostgreSQL server');
}

let externalConsumer;
try {
    assert.deepEqual((await docker([...base, 'config', '--services'])).split('\n').sort(), ['admin', 'core', 'default-site', 'portal', 'postgres']);
    if (imageProject) {
        for (const tag of ['admin', 'core', 'default-site', 'portal', ...(withBlog ? ['blog:local'] : [])]) {
            await docker(['tag', `${imageProject}-${tag}`, `${project}-${tag}`]);
        }
        console.log(`Reusing production images from ${imageProject}`);
        if (rebuildCore) await docker([...selected, 'build', 'core', ...(withMetadata ? ['admin', 'default-site'] : withManagedMedia ? ['admin'] : [])], { stream: true });
    } else {
        console.log(`Building production images for ${project}`);
        await docker([...selected, 'build'], { stream: true });
    }
    let candidateCore;
    if (previousCore) {
        candidateCore = await docker(['image', 'inspect', '--format', '{{.Id}}', `${project}-core`]);
        await docker(['tag', previousCore, `${project}-core`]);
    }
    const begin = Date.now();
    await docker([...base, 'up', '-d', '--no-build', '--wait', '--wait-timeout', '240'], { stream: true });
    console.log(`PASS default Compose from empty volumes (${Math.round((Date.now() - begin) / 1000)} s to healthy)`);
    await inspectRunningImages();
    assert.equal((await api('/setup/status')).isInitialized, false);
    assert.equal(await platformQuery('SELECT count(*) FROM op_sys_user'), '0', 'Fresh platform has no preseeded admin');
    assert.equal((await fetch(admin + '/setup', { signal: AbortSignal.timeout(15000) })).status, 200);
    await api('/setup/initialize', { method: 'POST', body: { account, password, siteName } });
    const { accessToken: token } = await api('/login', { method: 'POST', body: { account, password } });
    let verifyUpgrade;
    if (candidateCore) {
        const { seedPayloadUpgrade } = await import('./lib/payload-content-upgrade.mjs');
        verifyUpgrade = await seedPayloadUpgrade({ api, token });
        await docker(['tag', candidateCore, `${project}-core`]);
        await docker([...base, 'up', '-d', '--no-deps', '--no-build', '--force-recreate', '--wait', '--wait-timeout', '120', 'core'], { stream: true });
        await verifyUpgrade();
    }
    await homepage(siteName);
    await api('/system/content/home-copy/home.hero.title', { method: 'PUT', token, body: { value: englishHome } });
    await api('/system/dictionary', { method: 'POST', token, status: 409,
        body: { collection: 'dynamic-content', key: 'home.hero.title', value: 'Rejected legacy write' } });
    await api('/system/content/home-copy/home.intro.html', { method: 'PUT', token, body: { value: '<p>Payload on Compose</p>' } });
    const image = await requireCore('sharp')({ create: { width: 12, height: 8, channels: 3, background: '#174d92' } }).png().toBuffer();
    const upload = new FormData();
    upload.set('file', new Blob([image], { type: 'image/png' }), 'homepage.png');
    for (const [key, value] of Object.entries({ business: 'compose-content', purpose: 'media', accessType: 'public', uploadId: randomUUID(), needThumbnail: 'true' })) upload.set(key, value);
    const [media] = await api('/files/upload', { method: 'POST', token, body: upload });
    await api('/system/content/home-copy/home.hero.image', { method: 'PUT', token, body: { value: media.url } });
    const html = await homepage(englishHome);
    assert.ok(html.includes('<p>Payload on Compose</p>'));
    assert.ok(html.includes(`src="${media.url}"`));
    await api(`/files/${media.id}`, { method: 'DELETE', token, status: 409 });
    console.log('PASS production Setup, login, Payload homepage and Portal rendering');

    let verifyManagedRestart;
    if (withManaged) {
        const { verifyManagedSite } = await import('./lib/managed-site-acceptance.mjs');
        verifyManagedRestart = await verifyManagedSite({ api, token, password, admin, portal, browser: withBrowser, withProductionNodeShell });
    }
    let verifyManagedMediaRestart;
    if (withManagedMedia) {
        const { verifyManagedMedia } = await import('./lib/managed-media-acceptance.mjs');
        verifyManagedMediaRestart = await verifyManagedMedia({ api, token, account, password, admin, portal, browser: withBrowser, withProductionNodeShell, uploadImage: image });
    }
    let managedApp;
    if (withManagedApp) {
        const { verifyManagedApp } = await import('./lib/managed-app-acceptance.mjs');
        managedApp = await verifyManagedApp({ api, token, core, admin, account, password, serviceSecret: signing.SERVICE_TOKEN_SECRET, withMetadata });
    }
    const article = await verifyPayloadArticles(core, token, signing.MOSAIC_PREVIEW_SECRET);
    let systemModels;
    if (withSystemModels) {
        const { verifySystemContentModels } = await import('./lib/system-content-model-acceptance.mjs');
        systemModels = await verifySystemContentModels({ api, token, admin, portal, account, password, article,
            previewSecret: signing.MOSAIC_PREVIEW_SECRET, browser: withBrowser, queueSystemModelChanges, readProductionNodeModels });
        await verifyFormContent(core, token);
        console.log('PASS Core form creation, publication, localized rendering and versioned submissions without a managed content model');
    }
    assert.equal(await platformQuery(`
        SELECT (SELECT count(*) FROM op_sys_article)
             + (SELECT count(*) FROM op_sys_article_version)
             + (SELECT count(*) FROM op_sys_category)
             + (SELECT count(*) FROM op_sys_i18n_entry)
             + (SELECT count(*) FROM op_sys_form_schema)
             + (SELECT count(*) FROM op_sys_dictionary WHERE collection = 'dynamic-content')`), '0');
    console.log('PASS fresh install has no preseeded admin and managed content has no legacy dual writes');
    if (withBlog) {
        assert.equal((await fetch(portal + '/blog', { signal: AbortSignal.timeout(15000) })).status, 404);
        // The optional Blog's readiness requires an installed Core and its service identity.
        await docker([...selected, 'up', '-d', '--no-build', '--wait', '--wait-timeout', '120'], { stream: true });
        const { configureContentBlog } = await import('../deploy/runtime/content-blog.mjs');
        await configureContentBlog({ origin: portal, token, category: env.MOSAIC_CONTENT_BLOG_CATEGORY });
        if (withPromotions || withMetadata) await configureContentBlog({ origin: portal, token, category: env.MOSAIC_CONTENT_BLOG_CATEGORY, mode: 'compat' });
        const blog = await blogPage(article.language);
        assert.equal(blog.status, 200);
        assert.ok((await blog.text()).includes(article.lastTitle), 'Blog rendered published article');
        if (systemModels) {
            const detail = await fetch(portal + `/blog/${article.id}`, { headers: {
                Accept: 'application/vnd.mosaic.content-blog+json', 'Accept-Language': article.language,
            }, signal: AbortSignal.timeout(15000) });
            assert.equal(detail.status, 200);
            assert.deepEqual((await detail.json()).data.article.extensions, { readingMinutes: 5 });
            console.log('PASS production Blog Node MF consumes the published article extension');
        }
        const viewHeaders = { Accept: 'application/vnd.mosaic.content-blog+json', 'Accept-Language': article.language, 'X-Mosaic-Blog-Entry': String(article.id) };
        const list = await fetch(portal + `/blog?q=Pinned&page=1&entry=${article.id}`, { headers: viewHeaders, signal: AbortSignal.timeout(15000) });
        assert.equal(list.status, 200);
        const { data: filtered } = await list.json();
        assert.equal(filtered.kind, 'list');
        assert.equal(filtered.page, 1);
        assert.deepEqual(filtered.items.map(item => item.title), [article.lastTitle]);
        const noMatch = await fetch(portal + '/blog?q=payload-fixture-no-match&page=2', { headers: viewHeaders, signal: AbortSignal.timeout(15000) });
        assert.equal(noMatch.status, 200);
        const { data: filteredOut } = await noMatch.json();
        assert.equal(filteredOut.kind, 'list');
        assert.equal(filteredOut.page, 2);
        assert.equal(filteredOut.total, 0);
        await docker([...selected, 'exec', '-T', 'zone-content', 'node', '-e',
            "fetch('http://127.0.0.1:8108/blog-render?entry=1').then(r=>process.exit(r.status===404?0:1))"]);
        console.log('PASS optional Blog through Portal and installed Shell capabilities');
        if (withBrowser) {
            const { verifyPayloadBrowser } = await import('./lib/payload-blog-acceptance.mjs');
            const translatedHome = 'Početna stranica iz Payload-a';
            const original = await api(`/public/articles/${article.id}?language=${article.language}`);
            const translation = original.translations.find(item => item.language === 'sr-Latn');
            assert.ok(translation, 'The fixture published a Serbian Latin translation');
            const translated = await api(`/public/articles/slug/${encodeURIComponent(translation.slug)}?language=sr-Latn`);
            await verifyPayloadBrowser({ origin: portal, englishHome, translatedHome, articleId: article.id,
                englishArticle: article.lastTitle, translatedArticle: translated.title,
                admin: { origin: admin, account, password } });
        }
    }

    if (withPromotions) {
        assert.ok(withBlog, "Promotion acceptance requires --blog");
        const { verifyPromotionContent } = await import('./lib/promotion-content-acceptance.mjs');
        await verifyPromotionContent({ api, token, admin, portal, account, password, article });
    }

    let verifyMetadataRestart;
    if (withMetadata) {
        if (externalKit) {
            const { startExternalContentConsumer } = await import('./lib/external-content-consumer.mjs');
            externalConsumer = await startExternalContentConsumer({ kit: externalKit, portal, port: await freePort() });
        }
        const { verifyMetadata } = await import('./lib/metadata-acceptance.mjs');
        verifyMetadataRestart = await verifyMetadata({ api, token, admin, portal, account, password, article,
            browser: withBrowser, withBlog, uploadImage: image, withProductionNodeShell, queueSitePolicyChanges, externalConsumer });
    }

    await docker([...selected, 'up', '-d', '--no-build', '--force-recreate', '--wait', '--wait-timeout', '180'], { stream: true });
    const signedIn = await api('/login', { method: 'POST', body: { account, password } });
    assert.ok(signedIn.accessToken);
    await homepage(englishHome);
    const published = await api(`/public/articles/${article.id}?language=${article.language}`);
    assert.equal(published.title, article.lastTitle);
    const imageResponse = await fetch(new URL(media.url, portal), { signal: AbortSignal.timeout(15000) });
    assert.equal(imageResponse.status, 200);
    const sha = data => createHash('sha256').update(data).digest('hex');
    assert.equal(sha(Buffer.from(await imageResponse.arrayBuffer())), sha(image));
    console.log('PASS retained database and media volumes after container recreation');
    await verifyManagedRestart?.();
    await verifyManagedMediaRestart?.();
    await verifyMetadataRestart?.();
    await managedApp?.verifyRestart();
    await systemModels?.verifyRestart();
    await verifyUpgrade?.();
    await checkExternalPostgres(englishHome);
    if (evidencePath) {
        const images = {};
        for (const service of ['core', 'admin', 'portal', 'default-site', 'zone-content', 'postgres']) {
            const id = await docker([...selected, 'ps', '-q', service]);
            const [imageId, tag, health] = (await docker(['inspect', '--format',
                '{{.Image}} {{.Config.Image}} {{.State.Health.Status}}', id])).split(' ');
            assert.equal(health, 'healthy', service);
            images[service] = { imageId, tag };
        }
        const response = await fetch(portal + '/api/public/mf/registry', { signal: AbortSignal.timeout(15000) });
        assert.equal(response.status, 200);
        const { data: browser } = await response.json();
        const mf = { revision: browser.revision, browser: Object.fromEntries(
            ['platform.shell', 'content.articles', 'content.entries', 'i18n.messages'].map(key => {
                const definition = browser.capabilities[key];
                assert.equal(definition?.enabled, true, key);
                assert.match(definition.entry, /^\/mf\/[a-f0-9]{64}\//);
                return [key, { entry: definition.entry, expose: definition.expose }];
            })) };
        writeFileSync(evidencePath, JSON.stringify({ images, mf, checks: {
            emptyVolumeSetup: true, bilingualExternalSsr: true, metadataDraftIsolation: true,
            retainedVolumes: true, externalPostgres: true, browserRegistry: true, nodeMfReads: true,
            browserExecution: withBrowser,
        } }, null, 2) + '\n', { flag: 'wx' });
    }
} catch (error) {
    console.error(redact(error.stack ?? String(error)));
    process.exitCode = 1;
} finally {
    try { await externalConsumer?.dispose(); }
    finally { await docker([...selected, 'down', '--volumes', '--remove-orphans'], { allowFailure: true }); }
}
