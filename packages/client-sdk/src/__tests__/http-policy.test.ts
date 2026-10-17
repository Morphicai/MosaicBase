import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { BaseHttpService } from '../http/BaseHttpService';

test('401 is transport failure by default; explicit refresh only retries reads once', async () => {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    res.writeHead(req.url === '/ok' ? 200 : 401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: req.url === '/ok' ? 200 : 401, msg: 'unauthorized' }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const baseURL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const ordinary = new BaseHttpService({ baseURL });
    await assert.rejects(ordinary.get('/read'), { status: 401 });
    await assert.rejects(ordinary.post('/write', { value: 1 }), { status: 401 });
    assert.deepEqual(requests, ['GET /read', 'POST /write']);
    let refreshed = 0;
    const explicit = new BaseHttpService({ baseURL, refreshSession: async () => { refreshed++; return true; } });
    await assert.rejects(explicit.post('/write'), { status: 401 });
    assert.equal(refreshed, 0);
    await assert.rejects(explicit.get('/read'), { status: 401 });
    assert.equal(refreshed, 1);
    assert.equal(requests.filter(value => value === 'GET /read').length, 3);
    assert.equal(requests.some(value => value.includes('/auth/')), false);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
