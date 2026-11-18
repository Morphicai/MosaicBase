import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { DynamicContentSDK } from '../business/DynamicContentSDK';
import { BaseHttpService } from '../http/BaseHttpService';

test('unconfigured dynamic content uses the fallback without logging an error', async (t) => {
  let collectionExists = false;
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (!collectionExists || req.url?.endsWith('/missing')) {
      res.writeHead(404).end(JSON.stringify({ code: 404, msg: collectionExists ? '字典项不存在' : '集合不存在' }));
    } else if (req.url?.endsWith('/offline')) {
      res.writeHead(503).end(JSON.stringify({ code: 503, msg: 'unavailable' }));
    } else {
      res.end(JSON.stringify({ code: 200, data: { type: 'text', value: 'Configured title' } }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const sdk = new DynamicContentSDK(new BaseHttpService({ baseURL: `http://127.0.0.1:${address.port}` }));
  const log = t.mock.method(console, 'error', () => {});

  assert.equal(await sdk.getText('title', 'Default title'), 'Default title');
  assert.deepEqual(await sdk.query({}), []);
  collectionExists = true;
  assert.equal(await sdk.getText('missing', 'Default title'), 'Default title');
  assert.equal(await sdk.getText('title', 'Default title'), 'Configured title');
  assert.equal(log.mock.callCount(), 0);

  assert.equal(await sdk.getText('offline', 'Default title'), 'Default title');
  assert.equal(log.mock.callCount(), 1);
  assert.equal((log.mock.calls[0].arguments[1] as { status: number }).status, 503);
});
