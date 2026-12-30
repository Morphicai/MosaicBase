const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { bindRegistry, bindRegistryPair, createModuleLoader, officialModule, readBrowserRegistry, readPublicBootstrap, readSelectedBrowserRegistry, startShell } = require('../dist/bootstrap');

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
  await assert.rejects(readPublicBootstrap('store', { format: 4, fetch: request }), /Unsupported browser projection format/);
});

test('new browser documents pin the selected naming generation before or after rollback', async () => {
  let generation = 'mosaic', revision = 11;
  const request = async (url, options) => {
    assert.equal(url, 'https://site.test/api/public/mf/registry?format=3');
    assert.equal(options.cache, 'no-store');
    const capabilities = generation === 'mosaic'
      ? { 'mosaic.shell': { contractMajor: 1 }, 'mosaic.navigation': { contractMajor: 2 } }
      : { 'platform.shell': { contractMajor: 1 }, 'platform.navigation': { contractMajor: 2 } };
    return Response.json({ code: 200, data: { generation, revision, target: 'browser', capabilities } });
  };
  const before = bindRegistry(await readSelectedBrowserRegistry('https://site.test/api/', request), 'store');
  generation = 'legacy';
  revision++;
  const after = await readPublicBootstrap('store', { format: 3, apiBaseUrl: 'https://site.test/api/', fetch: request });
  assert.equal(before.shell, 'mosaic.shell');
  assert.equal(after.shell, 'platform.shell');
  assert.deepEqual(Object.keys(before.bindings), ['mosaic.navigation']);
  assert.deepEqual(Object.keys(after.bindings), ['platform.navigation']);
  assert.equal(officialModule(before, 'mosaic.navigation').contractMajor, 2);
  assert.equal(officialModule(after, 'mosaic.navigation').contractMajor, 2);
  assert.equal(officialModule(before, 'mosaic.commerce.buyer'), undefined);
  assert.equal(before.revision, 11);

  const unmarked = async () => Response.json({ code: 200, data: {
    revision, target: 'browser', capabilities: { 'platform.shell': { contractMajor: 1 } },
  } });
  await assert.rejects(readSelectedBrowserRegistry('https://site.test/api/', unmarked), /Unexpected browser projection generation/);
});

test('mixed generations or revisions are rejected before any Shell factory loads', async () => {
  const browser = { generation: 'mosaic', revision: 11, target: 'browser', capabilities: { 'mosaic.shell': {} } };
  const node = { generation: 'legacy', revision: 11, target: 'node', capabilities: { 'platform.shell': {} } };
  assert.throws(() => bindRegistryPair({ node, browser }, 'test'), /Mixed official MF generations/);
  assert.throws(() => bindRegistryPair({ node: { ...node, revision: 10 }, browser }, 'test'), /Mixed registry revisions/);
  assert.throws(() => bindRegistry({ ...browser, generation: 'future' }, 'test'), /Unsupported official MF generation/);
  assert.throws(() => bindRegistry({ ...browser, capabilities: { ...browser.capabilities, 'auth.client': {} } }, 'test'),
    /Mixed official MF generations/);
  const bound = bindRegistry(browser, 'test');
  const loader = { load: async () => assert.fail('Invalid bootstrap must not load any factory') };
  await assert.rejects(startShell({ bootstrap: { ...bound, shell: 'platform.shell' }, loader, host: {} }), /Mixed official MF generations/);
});

test('the loader refuses the other naming generation container before evaluating it', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ metaData: { globalName: 'mosaic_shell_node' } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { load } = createModuleLoader({ target: 'node' });
    await assert.rejects(load({
      key: 'mosaic.shell', producer: 'mosaic.shell', target: 'node', enabled: true,
      entry: `http://127.0.0.1:${server.address().port}/mf-manifest.json`, expose: './runtime',
    }), /Unexpected official MF container/);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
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
