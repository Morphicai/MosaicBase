import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultComposition } from '../deploy/runtime/composition.mjs';
import { deriveIdentity } from '../deploy/runtime/export-identity.mjs';
const env = { SITE_PUBLIC_URL: 'https://site.example', OPTIMUS_API_URL: 'http://core:8084/api', OPTIMUS_NEXT_BASE_URL: 'http://portal:8086' };
test('default deployment maps only the default site, with public browser and private Node sources', () => {
    const config = defaultComposition(env);
    assert.equal(config.services.length, 1); assert.equal(config.applications.length, 1);
    const app = config.applications[0];
    assert.equal(app.ownerServiceKey, 'mosaic-site');
    for (const target of ['browser', 'node']) {
        const module = config.modules.find(row => row.key === app[target].bindings['platform.locale']);
        assert.equal(module?.expose, './locale');
        assert.equal(module.target, target);
    }
    for (const module of config.modules) assert(module.entry.startsWith(module.target === 'browser' ? 'https://site.example/mf/' : 'http://core:8084/_mosaic/mf/node/'));
    assert(!JSON.stringify(config).includes('SECRET'));
});
test('optional business owns separate mappings and both Zone and controlled administration entries', () => {
    const config = defaultComposition({ ...env, MOSAIC_NOTES_BASE_URL: 'http://notes:8186' });
    const app = config.applications.find(app => app.appId === 'mosaic-notes');
    assert(app.browser.bindings['notes.personal']); assert(app.node.bindings['notes.personal']);
    assert.equal(config.services.find(service => service.key === 'mosaic-notes-admin').gatewayTargets.admin.serviceKey, app.ownerServiceKey);
    assert(config.modules.filter(module => module.target === 'browser' && module.key.startsWith('mosaic-notes-')).every(module => module.entry.startsWith('https://site.example/notes/mf/')));
});
test('optional zones register their 13 catalog rows and one application each when their base URLs are set', () => {
    const config = defaultComposition({ ...env, MOSAIC_ZONE_CONTENT_BASE_URL: 'http://zone-content:8108', MOSAIC_ZONE_MARKETING_BASE_URL: 'http://zone-marketing:8112' });
    const zoneServices = config.services.filter(service => service.key.startsWith('zone-'));
    assert.equal(zoneServices.length, 13);
    for (const service of zoneServices) {
        assert.equal(service.entryType, 'zone'); assert.equal(service.trustLevel, 'first-party');
        assert.equal(service.healthPath, '/api/health'); assert(service.pathPattern);
    }
    assert.equal(zoneServices.filter(service => service.baseUrl === 'http://zone-content:8108').length, 9);
    assert.equal(zoneServices.filter(service => service.baseUrl === 'http://zone-marketing:8112').length, 4);
    // 每个 zone 一套应用映射,owner=自身;浏览器 MF 走各自 assetPrefix 伴生路径,node MF 走 Core 内部源。
    for (const [appId, assetPath, content] of [['zone-content', '/blog-static', true], ['zone-marketing', '/products-static', false]]) {
        const app = config.applications.find(app => app.appId === appId);
        assert(app); assert.equal(app.ownerServiceKey, appId);
        assert.equal(Boolean(app.browser.bindings['content.articles']), content);
        assert.equal(Boolean(app.node.bindings['content.articles']), content);
        assert(config.modules.filter(module => module.target === 'browser' && module.key.startsWith(`${appId}-`))
            .every(module => module.entry.startsWith(`https://site.example${assetPath}/mf/`)));
        assert(config.modules.filter(module => module.target === 'node' && module.key.startsWith(`${appId}-`))
            .every(module => module.entry.startsWith('http://core:8084/_mosaic/mf/node/')));
    }
    // 只设一个 baseUrl 时只注册对应 zone;默认(都不设)无 zone 行。
    assert(!defaultComposition({ ...env, MOSAIC_ZONE_CONTENT_BASE_URL: 'http://zone-content:8108' }).services.some(service => service.key.startsWith('zone-marketing')));
    assert(!defaultComposition(env).services.some(service => service.key.startsWith('zone-')));
    assert(!JSON.stringify(config).includes('SECRET'));
});
test('zone registration rows come from the same source as the provision recipe', async () => {
    const { zoneRows } = await import('../deploy/runtime/composition.mjs');
    const rows = zoneRows('http://content:1', 'http://marketing:2');
    assert.equal(rows.length, 13);
    assert.equal(new Set(rows.map(row => row.key)).size, 13);
    // menuTitle 缺省 = 仅分发不进导航;basePath = pattern 静态头。
    assert.equal(rows.find(row => row.key === 'zone-content-blog-plain').menuTitle, undefined);
    assert.equal(rows.find(row => row.key === 'zone-content-docs').gatewayTargets.page.basePath, '/docs');
    assert.equal(rows.find(row => row.key === 'zone-content').gatewayTargets.page.basePath, '');
});
test('deployment identity delivery uses the existing service-specific protocol and never a shared master credential', () => {
    // Same published test vector as Core and ServerSDK; no build output required.
    const master = 'optimus-hkdf-test-vector-master-secret';
    assert.equal(deriveIdentity(master, 'partner-service'), '7683fd0ed2185187a7620fd9209f03ebec2b1324872a08a32953bbdc9922a863');
    assert.notEqual(deriveIdentity(master, 'mosaic-site'), deriveIdentity(master, 'mosaic-notes'));
    assert.throws(() => deriveIdentity(master, '../other'));
});
