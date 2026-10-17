import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { serviceManagement } from '../src/lib/service-management';
import { CoreError } from '../src/lib/core';
let server: ReturnType<typeof createServer>, writes = 0;
const original = process.env.MOSAIC_API_URL;
before(async () => {
    server = createServer((req, res) => {
        if (req.method !== 'GET') writes++;
        res.writeHead(req.method === 'DELETE' ? 409 : 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(req.method === 'DELETE' ? { statusCode: 409, message: 'MF module is referenced' } : { code: 200, data: { route: req.url } }));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.MOSAIC_API_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
});
after(async () => { if (original === undefined) delete process.env.MOSAIC_API_URL; else process.env.MOSAIC_API_URL = original; server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
test('MF BFF allowlist and read/write/origin checks are enforced before forwarding', async () => {
    const origin = 'http://admin.example';
    const read = new Request(origin + '/api/federation/modules');
    const response = await serviceManagement(read, 'federation/modules', { perms: ['platform:service:read'] }, 'test', origin);
    assert.deepEqual(await response.json(), { route: '/api/system/federation/modules' });
    const write = new Request(origin + '/api/federation/modules', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}' });
    await assert.rejects(serviceManagement(write, 'federation/modules', { perms: ['platform:service:read'] }, 'test', origin), { status: 403 });
    await assert.rejects(serviceManagement(new Request(write, { headers: { Origin: 'http://wrong.example' } }), 'federation/modules', { perms: ['platform:service:write'] }, 'test', origin), { status: 403 });
    await assert.rejects(serviceManagement(read, 'federation/anything', { perms: ['*'] }, 'test', origin), { status: 404 });
    assert.equal(writes, 0);
});
test('MF reference conflicts retain their status and actionable message', async () => {
    const origin = 'http://admin.example';
    await assert.rejects(serviceManagement(new Request(origin + '/api/federation/modules/used', { method: 'DELETE', headers: { Origin: origin } }), 'federation/modules/used', { perms: ['platform:service:write'] }, 'test', origin), (error: unknown) => error instanceof CoreError && error.status === 409 && error.message.includes('referenced'));
});
