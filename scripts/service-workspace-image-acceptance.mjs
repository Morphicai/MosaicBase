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
const dir = await mkdtemp(join(tmpdir(), 'mosaic-services-'));
const project = 'mosaic-services-check-' + randomUUID().slice(0, 8);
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
    MOSAIC_ADMIN_PUBLIC_URL: adminOrigin, SITE_DOMAIN: adminOrigin, MOSAIC_MF_EXTENSIONS: 'true', MOSAIC_MF_NODE_EXTENSIONS: 'true',
});
const roles = ['core', 'portal', 'default-site', 'admin', 'notes'];
const image = role => process.env['MOSAIC_SERVICES_IMAGE_' + role.replaceAll('-', '_').toUpperCase()] ??
    (process.env.MOSAIC_SERVICES_IMAGE_PREFIX ?? 'mosaic-services-check') + '-' + role + ':local';
const overlay = join(dir, 'compose.override.json');
await writeFile(overlay, JSON.stringify({
    services: Object.fromEntries(roles.map(role => [role, { image: image(role), pull_policy: 'never',
        ...(role === 'notes' ? { networks: { cms: { aliases: ['notes-alt'] } } } : {}) }])),
}));
const compose = (...args) => promisify(execFile)('docker', ['compose', '--project-name', project, '--env-file', '/dev/null',
    '-f', join(root, 'docker-compose.cms.yml'), '-f', join(root, 'docker-compose.notes.yml'), '-f', overlay, ...args], { cwd: root, env, maxBuffer: 8 * 1024 * 1024 });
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
    await api('setup/initialize', 'POST', { account: 'admin', password, siteName: 'Application workspace acceptance' });
    admin = (await api('login', 'POST', { account: 'admin', password })).accessToken;
    if (!admin.startsWith('Bearer ')) admin = 'Bearer ' + admin;
    browser = await chromium.launch({ channel: 'msedge' });
    const context = await browser.newContext({ locale: 'en-US' });
    assert.equal((await context.request.post(adminOrigin + '/api/session', {
        headers: { Origin: adminOrigin }, data: { account: 'admin', password },
    })).status(), 200);
    const page = await context.newPage();
    const button = (name, parent = page) => parent.getByRole('button', { name, exact: true });
    await page.goto(adminOrigin + '/services');
    const table = page.locator('table[data-slot="table"]');
    const row = key => table.getByTestId('service-row-' + key);
    const detail = page.locator('[data-slot="sheet-content"]');
    const dialog = page.locator('[role="dialog"]:not([data-slot="sheet-content"])');
    const add = () => button(/^(Add application|新增应用)$/).click();
    const discover = () => button(/^(Discover application|发现应用)$/, dialog).click();
    const appUrl = () => dialog.getByRole('textbox', { name: /^(Internal application URL|应用内部 URL)$/ });
    const detailTrigger = key => row(key).locator('#service-detail-trigger-' + key);
    const notesKey = 'mosaic-notes';
    await row('mosaic-core').waitFor();
    assert.equal(await page.getByRole('tablist').count(), 0);
    assert.equal(await button(/^(More actions|更多操作)$/, row('mosaic-core')).count(), 0);

    await add();
    await appUrl().fill('http://notes:8186');
    await discover();
    await detail.getByRole('heading', { name: 'Mosaic Notes' }).waitFor();
    const pending = await api('system/application-declarations/mosaic-notes');
    assert.equal(pending.state, 'pending');
    await detail.getByText(/An independent notes app with private notebooks/).waitFor();
    await detail.getByText('Manage private notes belonging to the current visitor.', { exact: true }).waitFor();
    await detail.getByText('/notes/*', { exact: true }).waitFor();
    await detail.getByText('/api/notes/*', { exact: true }).waitFor();

    await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'hidden' });
    await add();
    await appUrl().fill('http://notes:8186/');
    const retry = page.waitForResponse(response => response.request().method() === 'POST' && response.url() === adminOrigin + '/api/application-declarations');
    await discover();
    const reopened = await (await retry).json();
    assert.equal(reopened.created, false);
    assert.equal(reopened.serviceId, pending.serviceId);
    await detail.getByRole('heading', { name: 'Mosaic Notes' }).waitFor();
    assert.equal(await row(notesKey).count(), 1);
    for (const grant of await detail.getByRole('checkbox').all()) await grant.check();
    await button(/^(Approve integration|批准接入)$/, detail).click();
    await detail.getByText(/^(Connected|已接入)$/).waitFor();
    await detail.getByText(/^(Embedded admin|嵌入管理页) · Mosaic Notes$/).waitFor();
    await detail.getByTestId('service-status-mosaic-notes').waitFor();
    assert.equal(await table.locator('[data-testid^="service-row-decl-"]').count(), 0);
    console.log('PASS: add by URL, reopen, approve and see one row with its three entrances');

    await button(/^(Edit|编辑)$/, detail).click();
    await button(/^(Change application URL|更改应用地址)$/, detail).click();
    await appUrl().fill('http://notes-alt:8186');
    await button(/^(Discover changes|发现变更)$/, dialog).click();
    await detail.getByText(/^(Pending changes|变更待确认)$/).last().waitFor();
    const before = (await api('system/services')).find(entry => entry.key === notesKey);
    assert.equal(before.baseUrl, 'http://notes:8186');
    await button(/^(Apply changes|应用变更)$/, detail).click();
    await detail.getByText(/mosaic-notes · http:\/\/notes-alt:8186/).waitFor();
    const after = (await api('system/services')).find(entry => entry.key === notesKey);
    assert.equal(after.id, before.id);
    assert.equal(after.baseUrl, 'http://notes-alt:8186');
    console.log('PASS: source change previews without modifying live routing, then applies to the same service');

    const mf = detail.getByText(/^(MF releases|MF 发行版本)$/);
    await mf.waitFor({ timeout: 95_000 });
    await detail.getByText(/^(Healthy|健康)$/).waitFor();
    const producer = detail.locator('summary', { hasText: 'app.mosaic-notes.sdk' });
    await producer.click();
    await button(/^(Activate version|启用此版本)$/, detail).click();
    await button(/^(Confirm|确认)$/, dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    await button(/^(Disable package|停用整包)$/, detail).waitFor();
    const registry = async () => (await fetch(portalOrigin + '/api/public/mf/registry').then(r => r.json())).data;
    assert.ok((await registry()).capabilities['app.mosaic-notes.personal']);
    const notesApi = () => fetch(portalOrigin + '/api/notes/notes');
    assert.equal((await notesApi()).status, 200);

    await button(/^(Disable integration|停用接入)$/, detail).click();
    await button(/^(Confirm|确认)$/, dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    await button(/^(Restore integration|恢复接入)$/, detail).waitFor();
    assert.equal((await notesApi()).status, 404);
    assert.ok((await registry()).capabilities['app.mosaic-notes.personal']);
    await button(/^(Restore integration|恢复接入)$/, detail).click();
    await button(/^(Confirm|确认)$/, dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    await button(/^(Disable integration|停用接入)$/, detail).waitFor();
    assert.equal((await notesApi()).status, 200);
    console.log('PASS: MF activation is available from the app; disabling and restoring its entrances leaves MF selected');

    await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'hidden' });
    await add();
    await button(/^(Register manually|手动登记)$/, dialog).click();
    await dialog.locator('#service-key').fill('workspace-manual');
    await dialog.locator('#service-name').fill('Workspace fixture');
    await dialog.locator('#service-baseUrl').fill('http://default-site:8184/api');
    await button(/^(Save service|保存服务)$/, dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    await row('workspace-manual').waitFor();
    await button(/^(More actions|更多操作)$/, row('workspace-manual')).click();
    await page.getByRole('menuitem', { name: /^(Edit|编辑)$/, exact: true }).click();
    await dialog.locator('#service-name').fill('Edited workspace fixture');
    await button(/^(Save service|保存服务)$/, dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    await row('workspace-manual').getByText('Edited workspace fixture', { exact: true }).waitFor();
    await page.getByRole('link', { name: /^(MF capability registry|MF 能力注册表)$/i, exact: true }).click();
    await page.waitForURL('**/services/mf');
    await page.getByRole('link', { name: /^(Back to applications|返回应用列表)$/ }).click();
    await page.waitForURL('**/services');

    await page.setViewportSize({width: 390, height: 844});
    await detailTrigger(notesKey).click();
    await detail.getByRole('heading', {name: 'Mosaic Notes'}).waitFor();
    await page.waitForFunction(() => {
        const el = document.querySelector('[data-slot="sheet-content"]');
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        return rect.left >= -1 && rect.right <= innerWidth + 1;
    }, null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const screenshot = process.env.MOSAIC_SERVICES_SCREENSHOT;
    if (screenshot) await page.screenshot({ path: resolve(screenshot) });
    console.log('PASS: manual registration and editing, secondary MF registry, and a narrow details layout');
} finally {
    await browser?.close();
    await compose('down', '--volumes', '--remove-orphans');
    await rm(dir, { recursive: true, force: true });
}
