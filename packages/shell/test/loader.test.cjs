const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { createModuleLoader, readBrowserRegistry, readPublicBootstrap } = require('../dist/bootstrap');

test('versioned browser bootstrap keeps the selected navigation contract and legacy reads stay unversioned', async () => {
  const request = async (url, options) => {
    const versioned = url.endsWith('?format=2');
    assert.equal(url, versioned ? 'https://site.test/api/public/mf/registry?format=2' : '/api/public/mf/registry');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    if (versioned) assert.equal(options.redirect, 'error');
    return Response.json({ code: 200, data: {
      target: 'browser', revision: 9, capabilities: {
        'platform.shell': { contractMajor: 1 },
        'platform.navigation': { contractMajor: versioned ? 2 : 1 },
      },
    } });
  };
  const legacy = await readPublicBootstrap('store', request);
  const current = await readPublicBootstrap('store', { format: 2, apiBaseUrl: 'https://site.test/api/', fetch: request });
  const rendered = await readBrowserRegistry('https://site.test/api/', request);
  assert.equal(legacy.modules['platform.navigation'].contractMajor, 1);
  assert.equal(current.modules['platform.navigation'].contractMajor, 2);
  assert.equal(current.modules[current.shell].contractMajor, 1);
  assert.equal(current.appId, 'store');
  assert.deepEqual(current.modules, rendered.capabilities);
  await assert.rejects(readPublicBootstrap('store', { format: 3, fetch: request }), /Unsupported browser projection format/);
});

test('hung manifest is bounded; immediate retry does not reuse the abandoned request', async () => {
  let calls = 0;
  const server = createServer((req, res) => {
    if (++calls === 1) return; // Simulated stalled origin.
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { load } = createModuleLoader({ target: 'node', timeoutMs: 500 });
    const definition = { key: 'timed-out-provider', target: 'node', enabled: true, entry: `http://127.0.0.1:${server.address().port}/mf-manifest.json`, expose: './sdk' };
    await assert.rejects(load(definition), /timed out|aborted/i);
    assert.equal(calls, 1);
    await assert.rejects(load(definition), /no producer name/);
    assert.equal(calls, 2);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
