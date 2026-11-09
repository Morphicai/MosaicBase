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
test('deployment identity delivery uses the existing service-specific protocol and never a shared master credential', () => {
    // Same published test vector as Core and ServerSDK; no build output required.
    const master = 'optimus-hkdf-test-vector-master-secret';
    assert.equal(deriveIdentity(master, 'marketing-service'), '68aa2907f47f533b4e4cad22bf63b1fbfb0cd7131a6f2774a21be8e7d9d1118a');
    assert.notEqual(deriveIdentity(master, 'mosaic-site'), deriveIdentity(master, 'mosaic-notes'));
    assert.throws(() => deriveIdentity(master, '../other'));
});
