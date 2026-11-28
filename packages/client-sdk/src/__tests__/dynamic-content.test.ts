import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { DynamicContentSDK } from '../business/DynamicContentSDK';
import { createSdk } from '../federation/dynamic';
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

test('federated content reader keeps language and strict behavior on the public surface', async () => {
  const paths: string[] = [];
  const sdk = createSdk({
    appId: 'test-site', target: 'node', signal: new AbortController().signal,
    http: {
      async get<T>(path: string): Promise<T> {
        paths.push(path);
        if (path.includes('/offline')) throw Object.assign(new Error('unavailable'), { status: 503 });
        if (path === '/public/dynamic-content?language=sr-Latn') {
          return { code: 200, data: { items: [{ key: 'title', value: 'Садржај' }] } } as T;
        }
        return { data: { type: 'json', value: { label: 'Садржај' } } } as T;
      },
      async post() { throw new Error('unexpected write'); },
      async put() { throw new Error('unexpected write'); },
      async patch() { throw new Error('unexpected write'); },
      async delete() { throw new Error('unexpected write'); },
    },
  });
  const localized = sdk.withLanguage('sr-Latn', { strict: true });
  assert.deepEqual(await localized.getJSON('description'), { label: 'Садржај' });
  assert.equal('httpService' in localized, false);
  assert.deepEqual(await localized.query({ keys: ['title'] }), [{ key: 'title', type: 'text', value: 'Садржај' }]);
  await assert.rejects(localized.withLanguage('ja-JP').getText('offline'), /unavailable/);
  assert.deepEqual(paths, ['/public/dynamic-content/description?language=sr-Latn', '/public/dynamic-content?language=sr-Latn',
    '/public/dynamic-content/offline?language=ja-JP']);
});
