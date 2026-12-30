import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const dir = await mkdtemp(join(tmpdir(), 'mosaic-registry-images-'));
const project = 'mosaic-mf-check-' + randomUUID().slice(0, 8);
const env = Object.fromEntries(['PATH','HOME','TMPDIR','LANG','DOCKER_HOST','DOCKER_CONTEXT']
    .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
for (const key of ['JWT_SECRET','CLIENT_USER_JWT_SECRET','SERVICE_TOKEN_SECRET','MOSAIC_INTERNAL_CALL_SECRET',
    'AUTH_SECRET_ENCRYPTION_KEY','AUTH_IDENTIFIER_LOOKUP_KEY','MOSAIC_PREVIEW_SECRET','CRYPTO_SECRET']) env[key] = randomBytes(32).toString('base64');
async function port() {
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const value = server.address().port;
    await new Promise(done => server.close(done));
    return value;
}
const [corePort, portalPort, adminPort] = await Promise.all([port(), port(), port()]);
const portalOrigin = 'http://127.0.0.1:' + portalPort;
const adminOrigin = 'http://127.0.0.1:' + adminPort;
const apiOrigin = 'http://127.0.0.1:' + corePort + '/api';
Object.assign(env, {
    MOSAIC_BIND_HOST: '127.0.0.1', MOSAIC_CORE_PORT: String(corePort), MOSAIC_PORTAL_PORT: String(portalPort), MOSAIC_ADMIN_PORT: String(adminPort),
    MOSAIC_PORTAL_PUBLIC_URL: portalOrigin, MOSAIC_AUTH_PUBLIC_ORIGIN: portalOrigin, SITE_PUBLIC_URL: portalOrigin,
    MOSAIC_ADMIN_PUBLIC_URL: adminOrigin, SITE_DOMAIN: adminOrigin, MOSAIC_MF_EXTENSIONS: 'true',
});
const roles = ['core', 'portal', 'default-site', 'admin'];
const prefix = process.env.MOSAIC_MF_ACCEPTANCE_IMAGE_PREFIX || 'mosaic-mf-registry-check';
const overlay = join(dir, 'compose.override.json');
await writeFile(overlay, JSON.stringify({
    services: Object.fromEntries(roles.map(role => [role, { image: prefix + '-' + role + ':local' }])),
}));
const compose = (...args) => promisify(execFile)('docker', ['compose', '--project-name', project, '--env-file', '/dev/null',
    '-f', join(root, 'docker-compose.cms.yml'), '-f', overlay, ...args], { cwd: root, env, maxBuffer: 8 * 1024 * 1024 });
const password = randomBytes(24).toString('base64url');
let admin, browser;
async function api(path, method = 'GET', data) {
    const response = await fetch(apiOrigin + '/' + path, { method, headers: {
        ...(admin ? { Authorization: admin } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}),
    }, ...(data ? { body: JSON.stringify(data) } : {}) });
    const body = await response.json();
    assert(response.ok && body.code === 200, method + ' ' + path + ': ' + response.status);
    return body.data;
}
try {
    await compose('up', '-d', '--no-build', '--wait', '--wait-timeout', '150', ...roles);
    assert.equal((await api('setup/status')).isInitialized, false);
    assert.equal((await fetch(adminOrigin + '/setup')).status, 200);
    await api('setup/initialize', 'POST', { account: 'admin', password, siteName: 'MF release images' });
    admin = (await api('login', 'POST', { account: 'admin', password })).accessToken;
    if (!admin.startsWith('Bearer ')) admin = 'Bearer ' + admin;
    const catalog = await api('system/services');
    assert.equal(catalog.find(row => row.key === 'mosaic-default-site').baseUrl, 'http://default-site:8184');
    assert(catalog.find(row => row.key === 'mosaic-portal').grants.includes('shell-config:read'));
    const { stdout: identities } = await compose('exec', '-T', 'core', 'node', '-e',
        "console.log(require('node:fs').readdirSync('/data/identities').sort().join(','))");
    for (const key of ['mosaic-default-site', 'mosaic-portal']) assert(identities.trim().split(',').includes(key));
    const active = await api('system/mf/registry');
    const officialProducers = ['shell', 'auth', 'content', 'commerce'];
    assert.deepEqual(active.producers.map(row => row.key).sort(),
        ['platform', 'mosaic'].flatMap(namespace => officialProducers.map(role => namespace + '.' + role)).sort());
    assert(active.producers.every(row => row.official && row.releases.length > 0));
    assert.deepEqual(active.producers.filter(row => row.liveVersion).map(row => row.key).sort(),
        officialProducers.map(role => 'platform.' + role).sort());
    const selected = (await fetch(portalOrigin + '/api/public/mf/registry?format=3').then(r => r.json())).data;
    assert.equal(selected.revision, active.revision);
    assert.equal(Object.keys(selected.capabilities).length, 12);
    assert(Object.hasOwn(selected.capabilities, 'platform.shell'));
    assert(!Object.hasOwn(selected.capabilities, 'mosaic.shell'));
    console.log('PASS Production images stage both trusted generations and start with only the legacy set selected');

    const source = await api('auth/onboarding/sources', 'POST', { providerKind: 'username-password', displayName: 'Registry image login',
        values: { allowUsername: true, allowEmail: false, allowPhone: false, registrationEnabled: true, minimumPasswordLength: 10, maximumPasswordLength: 128 } });
    await api('auth/control/connections/' + source.sourceKey + '/status', 'POST', { enabled: true });
    await api('auth/control/realms/default-client/connections', 'POST', {
        connectionId: String(source.source.connectionId), enabled: true, isDefault: true,
    });
    browser = await chromium.launch();
    const adminContext = await browser.newContext({ locale: 'en-US' });
    assert.equal((await adminContext.request.post(adminOrigin + '/api/session', {
        headers: { Origin: adminOrigin }, data: { account: 'admin', password },
    })).status(), 200);
    const adminPage = await adminContext.newPage();
    await adminPage.goto(adminOrigin + '/services');
    await adminPage.getByRole('link', { name: /MF/i }).click();
    await adminPage.getByText(/^(MF capability registry|MF 能力注册表)$/).waitFor();
    await adminPage.getByText(/platform\.auth.*(Locked|锁定)/).waitFor();
    assert.equal((await adminContext.request.post(adminOrigin + '/api/mf/selection', {
        headers: { Origin: adminOrigin }, data: { producer: 'platform.auth', version: null, expectedRevision: active.revision },
    })).status(), 403);
    async function scoped(perms) {
        const command = async (path, method, data) => {
            const result = await adminContext.request.fetch(adminOrigin + '/api/' + path, { method, headers: { Origin: adminOrigin }, data });
            assert(result.ok(), method + ' ' + path);
            return result.json();
        };
        const suffix = randomBytes(4).toString('hex'), account = 'mf_' + suffix;
        const role = await command('roles', 'POST', { name: 'mf-' + suffix });
        await command('roles/' + role.id + '/perms', 'PUT', { menuCodes: perms });
        const user = await command('users', 'POST', { account, password });
        await command('users/' + user.id, 'PUT', { roleIds: [String(role.id)] });
        const context = await browser.newContext();
        assert.equal((await context.request.post(adminOrigin + '/api/session', {
            headers: { Origin: adminOrigin }, data: { account, password },
        })).status(), 200);
        let token = (await api('login', 'POST', { account, password })).accessToken;
        if (!token.startsWith('Bearer ')) token = 'Bearer ' + token;
        return { context, token };
    }
    for (const [perms, readStatus] of [[['platform:service:read', 'platform:service:write'], 403], [['platform:mf:read'], 200]]) {
        const { context, token } = await scoped(perms);
        try {
            assert.equal((await context.request.get(adminOrigin + '/api/mf/registry')).status(), readStatus);
            assert.equal((await fetch(apiOrigin + '/system/mf/registry', { headers: { Authorization: token } })).status, readStatus);
            if (readStatus === 200) {
                const reader = await context.newPage();
                await reader.goto(adminOrigin + '/services');
                await reader.getByRole('link', { name: /^(Services|服务管理)$/ }).waitFor();
                await reader.getByText(/platform\.auth.*(Locked|锁定)/).waitFor();
                assert.equal(await reader.getByText(/^(Application entries and diagnostics|应用入口与诊断)$/).count(), 0);
                await reader.close();
            }
            const selection = { producer: 'app.not-created.bundle', version: '1.0.0', expectedRevision: active.revision };
            assert.equal((await context.request.post(adminOrigin + '/api/mf/selection', { headers: { Origin: adminOrigin }, data: selection })).status(), 403);
            assert.equal((await fetch(apiOrigin + '/system/mf/selection', { method: 'POST',
                headers: { Authorization: token, 'Content-Type': 'application/json' }, body: JSON.stringify(selection),
            })).status, 403);
        } finally { await context.close(); }
    }
    await adminContext.close();
    console.log('PASS Admin registry UI and Core/BFF role matrix protect the registry and built-ins');

    const client = await browser.newContext({ locale: 'en-US' });
    const registration = await client.request.post(portalOrigin + '/api/auth/realms/default-client/connections/' + source.sourceKey + '/register',
        { headers: { Origin: portalOrigin }, data: { username: 'image_mf_visitor', password } });
    assert.equal((await registration.json()).code, 200);
    await client.request.post(portalOrigin + '/api/auth/session/logout', { headers: { Origin: portalOrigin } });
    const page = await client.newPage();
    await page.goto(portalOrigin + '/auth?redirect=/profile');
    const discovery = page.getByRole('form', { name: 'Email sign-in lookup' });
    await discovery.getByLabel('Email', { exact: true }).fill('image-mf-visitor@example.test');
    await discovery.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByLabel('Username', { exact: true }).fill('image_mf_visitor');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in with password', exact: true }).click();
    await page.waitForURL(portalOrigin + '/profile');
    await page.getByRole('heading', { name: 'image_mf_visitor', exact: true }).waitFor();
    await page.evaluate(() => sessionStorage.setItem('mosaic:auth:return-to', '/profile'));
    await page.goto(portalOrigin + '/auth/callback');
    await page.waitForURL(portalOrigin + '/profile');
    console.log('PASS Production Browser full-page sign-in and callback session continuation');

    await compose('stop', 'default-site');
    const snapshot = (await fetch(portalOrigin + '/api/public/mf/registry').then(r => r.json())).data;
    assert.equal(snapshot.revision, active.revision);
    const paths = [...new Set(Object.values(snapshot.capabilities).map(row => row.entry))];
    for (const path of paths) {
        const response = await fetch(portalOrigin + path);
        assert.equal(response.status, 200);
        const manifest = await response.json();
        for (const name of [manifest.metaData.remoteEntry.name, ...manifest.exposes.flatMap(row => row.assets.js.sync)])
            assert.equal((await fetch(new URL(name, response.url), { method: 'HEAD' })).status, 200);
    }
    assert.equal((await fetch(portalOrigin + '/api/internal/mf/registry')).status, 404);
    await compose('up', '-d', '--no-build', '--force-recreate', '--wait', '--wait-timeout', '150', ...roles);
    assert.equal((await api('system/mf/registry')).revision, active.revision);
    assert.equal((await fetch(portalOrigin + paths[0])).status, 200);
    await page.goto(portalOrigin + '/profile');
    await page.getByRole('heading', { name: 'image_mf_visitor', exact: true }).waitFor();
    console.log('PASS Renderer stop and production Compose recreation preserve immutable assets, registry state and user session');
} catch (error) {
    const result = await compose('logs', '--tail', '12', ...roles).catch(() => ({ stdout: '' }));
    console.error(result.stdout.replaceAll(password, '[redacted]'));
    throw error;
} finally {
    await browser?.close();
    await compose('down', '--volumes', '--remove-orphans');
    await rm(dir, { recursive: true, force: true });
}
