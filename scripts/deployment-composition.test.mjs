import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultComposition } from '../deploy/runtime/composition.mjs';
import { deriveIdentity } from '../deploy/runtime/export-identity.mjs';
const env = { SITE_PUBLIC_URL: 'https://site.example', MOSAIC_API_URL: 'http://core:8084/api', MOSAIC_SITE_URL: 'http://default-site:8184' };
test('default deployment uses separate Portal and Default Site identities with no MF mappings', () => {
    const config = defaultComposition(env);
    assert.deepEqual(config.identities, ['mosaic-portal', 'mosaic-default-site']);
    assert.deepEqual(config.services, [{
        key: 'mosaic-default-site', name: 'Mosaic default site', baseUrl: 'http://default-site:8184',
        enabled: true, entryType: 'none', grants: ['shell-config:read'], healthPath: '/api/health', trustLevel: 'first-party',
    }]);
    assert(!Object.hasOwn(config, 'modules') && !Object.hasOwn(config, 'applications'));
    assert(!JSON.stringify(config).includes('SECRET'));
});
test('headless deployment retains the Portal identity without a Default Site entry', () => {
    assert.deepEqual(defaultComposition({ ...env, MOSAIC_SITE_URL: undefined }), { services: [], identities: ['mosaic-portal'] });
});
test('optional Notes receives a dedicated identity without publishing unapproved routes', () => {
    const config = defaultComposition({ ...env, MOSAIC_NOTES_BASE_URL: 'http://notes:8186' });
    assert(config.identities.includes('mosaic-notes'));
    assert(!config.services.some(service => service.key.startsWith('mosaic-notes')));
});
test('Content-only bootstrap creates the identity but publishes no page routes', () => {
    const blog = { ...env, MOSAIC_CONTENT_BLOG_BASE_URL: 'http://content-blog:8108' };
    const prepared = defaultComposition(blog);
    assert(prepared.identities.includes('zone-content'));
    const identity = prepared.services.filter(service => service.key.startsWith('zone-'));
    assert.deepEqual(identity.map(row => [row.key, row.entryType, row.pathPattern]), [['zone-content', 'none', undefined]]);
    assert.deepEqual(identity[0].grants, ['shell-config:read']);
    const legacy = defaultComposition({ ...blog, MOSAIC_ZONE_CONTENT_BASE_URL: 'http://legacy:8108' });
    assert(legacy.services.find(row => row.key === 'zone-content-docs'));
    assert(legacy.services.every(row => row.baseUrl !== blog.MOSAIC_CONTENT_BLOG_BASE_URL));
});
test('optional zones register their catalog entries and their own identities', () => {
    const config = defaultComposition({ ...env, MOSAIC_ZONE_CONTENT_BASE_URL: 'http://zone-content:8108', MOSAIC_ZONE_MARKETING_BASE_URL: 'http://zone-marketing:8112' });
    const zoneServices = config.services.filter(service => service.key.startsWith('zone-'));
    assert.equal(zoneServices.length, 13);
    for (const service of zoneServices) {
        assert.equal(service.entryType, 'zone'); assert.equal(service.trustLevel, 'first-party');
        assert.equal(service.healthPath, '/api/health'); assert(service.pathPattern);
    }
    assert(config.identities.includes('zone-content') && config.identities.includes('zone-marketing'));
    assert(!defaultComposition({ ...env, MOSAIC_ZONE_CONTENT_BASE_URL: 'http://zone-content:8108' }).services.some(service => service.key.startsWith('zone-marketing')));
    assert(!defaultComposition(env).services.some(service => service.key.startsWith('zone-')));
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
    const master = 'mosaic-hkdf-test-vector-master-secret';
    assert.equal(deriveIdentity(master, 'partner-service'), '4196ac4e355d51eaa021f25b5dc6353e1e1383c03e5d963695b581eee6219ba0');
    assert.notEqual(deriveIdentity(master, 'mosaic-default-site'), deriveIdentity(master, 'mosaic-notes'));
    assert.throws(() => deriveIdentity(master, '../other'));
});
