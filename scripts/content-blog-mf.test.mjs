import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configureContentBlog } from '../deploy/runtime/content-blog.mjs';
import { contentServiceKey } from '../deploy/runtime/content-blog-routes.mjs';

const shellManifest = '/mf/' + 'a'.repeat(64) + '/mf-manifest.json';
const articleManifest = '/mf/' + 'b'.repeat(64) + '/mf-manifest.json';
const contentOrigin = 'http://zone-content:8184';

function fixture(generation, capabilities, services = []) {
  const saved = [];
  const registryFormats = [];
  const scriptChecks = [];
  async function request(url, options = {}) {
    const reply = data => Response.json({ code: 200, data });
    switch (url.pathname) {
      case '/api/system/services':
        return reply([{ key: contentServiceKey, entryType: 'none', enabled: true, baseUrl: contentOrigin }, ...services]);
      case '/api/system/application-declarations':
        assert.deepEqual(JSON.parse(options.body), { origin: contentOrigin, expectedAppKey: contentServiceKey });
        return reply({ key: contentServiceKey, serviceId: 1, serviceRevision: 2, sourceRevision: 1, deploymentAttempt: null,
          candidate: { integrationFingerprint: 'fixture' } });
      case '/api/system/application-declarations/' + contentServiceKey + '/approve':
        saved.push(JSON.parse(options.body));
        return reply({});
      case '/api/category/code/blog':
        return reply({ code: 'blog', children: [] });
      case '/api/public/mf/registry':
        registryFormats.push(url.searchParams.get('format'));
        return reply({ revision: 2, generation, target: 'browser', capabilities });
      case '/api/system/services/status':
        return reply([{ key: contentServiceKey, ok: true, baseUrl: contentOrigin, checkedAt: new Date().toISOString() }]);
      case shellManifest:
      case articleManifest:
        return Response.json({ metaData: { remoteEntry: { name: 'remoteEntry.js' } }, exposes: [] });
    }
    if (options.method === 'HEAD' && url.pathname.endsWith('/remoteEntry.js')) {
      scriptChecks.push(url.pathname);
      return new Response(null, { headers: { 'Content-Type': 'application/javascript' } });
    }
    throw new Error('Unexpected request ' + url.pathname);
  }
  const configure = options => configureContentBlog({
    origin: 'https://portal.example.test', token: 'fixture', category: 'blog', request, ...options,
  });
  return { configure, saved, registryFormats, scriptChecks };
}

for (const generation of ['legacy', 'mosaic']) {
  test('Blog installation verifies the selected ' + generation + ' Browser MF projection', async () => {
    const prefix = generation === 'legacy' ? 'platform' : 'mosaic';
    const f = fixture(generation, {
      [prefix + '.shell']: { entry: shellManifest, producer: prefix + '.shell' },
      [prefix + '.locale']: { entry: shellManifest, producer: prefix + '.shell' },
      [generation === 'legacy' ? 'content.articles' : 'mosaic.content.articles']:
        { entry: articleManifest, producer: prefix + '.content' },
    });
    assert.deepEqual(await f.configure(), { state: 'ready', entry: '/blog/*' });
    assert.deepEqual(f.registryFormats, ['3']);
    assert.deepEqual(f.saved, [{
      expectedServiceId: 1, expectedRevision: 2, expectedSourceRevision: 1, expectedDeploymentAttempt: null,
      expectedFingerprint: 'fixture', grants: ['shell-config:read'], selectedPages: ['blog'], disabledPages: [],
      primaryAssets: ['assets'], pageEntries: [{ id: 'blog', name: 'blog', portalVisibility: 'primary', pathMode: 'declared' }],
    }]);
    assert.deepEqual(f.scriptChecks, [shellManifest, articleManifest].map(path => path.replace('mf-manifest.json', 'remoteEntry.js')));
  });
}

test('Blog installation refuses an incomplete selected generation before registration', async () => {
  const f = fixture('mosaic', {
    'mosaic.shell': { entry: shellManifest, producer: 'mosaic.shell' },
    'mosaic.locale': { entry: shellManifest, producer: 'mosaic.shell' },
    'content.articles': { entry: articleManifest, producer: 'platform.content' },
  });
  await assert.rejects(f.configure(), /requires the official Shell, locale and article capabilities/);
  assert.deepEqual(f.saved, []);
});

test('an independent domain can approve Blog without claiming an occupied primary path', async () => {
  const f = fixture('mosaic', {
    'mosaic.shell': { entry: shellManifest, producer: 'mosaic.shell' },
    'mosaic.locale': { entry: shellManifest, producer: 'mosaic.shell' },
    'mosaic.content.articles': { entry: articleManifest, producer: 'mosaic.content' },
  }, [{ key: 'customer-blog', entryType: 'zone', pathPattern: '/blog/*', enabled: true }]);
  await assert.rejects(f.configure(), /customer-blog/);
  assert.deepEqual(f.saved, []);
  assert.deepEqual(await f.configure({ pathMode: 'internal', entryName: 'official-blog' }), { state: 'ready', entry: 'mapped-only' });
  assert.deepEqual(f.saved[0].primaryAssets, []);
  assert.deepEqual(f.saved[0].pageEntries,
    [{ id: 'blog', name: 'official-blog', portalVisibility: 'mapped-only', pathMode: 'internal' }]);
});
