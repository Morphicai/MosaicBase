const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { createModuleLoader } = require('../dist/bootstrap');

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
