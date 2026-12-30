import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configureContentBlog } from '../deploy/runtime/content-blog.mjs';
import { contentAssets, contentBlog, contentServiceKey } from '../deploy/runtime/content-blog-routes.mjs';

const shellManifest = '/mf/' + 'a'.repeat(64) + '/mf-manifest.json';
const articleManifest = '/mf/' + 'b'.repeat(64) + '/mf-manifest.json';
const contentOrigin = 'http://zone-content:8184';

function fixture(generation, capabilities) {
  const saved = [];
  const registryFormats = [];
  const scriptChecks = [];
  async function request(url, options = {}) {
    const reply = data => Response.json({ code: 200, data });
    switch (url.pathname) {
      case '/api/system/services':
        if (options.method === 'POST') {
          saved.push(JSON.parse(options.body).key);
          return reply({});
        }
        return reply([{ key: contentServiceKey, entryType: 'none', enabled: true, baseUrl: contentOrigin }]);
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
  const configure = () => configureContentBlog({
    origin: 'https://portal.example.test', token: 'fixture', category: 'blog', request,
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
    assert.deepEqual(f.saved, [contentAssets[0], contentBlog[0]]);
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
