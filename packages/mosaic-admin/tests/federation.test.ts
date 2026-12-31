import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { serviceManagement } from '../src/lib/service-management';
import { CoreError } from '../src/lib/core';
let server: ReturnType<typeof createServer>, writes = 0, forwards = 0;
let lastBody: unknown;
const original = process.env.MOSAIC_API_URL;
before(async () => {
    server = createServer(async (req, res) => {
        forwards++;
        const chunks: Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
        const raw=Buffer.concat(chunks).toString();lastBody=raw?JSON.parse(raw):undefined;
        if (req.method !== 'GET') writes++;
        const conflict = raw && JSON.parse(raw).expectedRevision === 3;
        res.writeHead(conflict ? 409 : 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(conflict ? { statusCode: 409, message: 'MF_REVISION_CONFLICT' } : { code: 200, data: { route: req.url } }));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.MOSAIC_API_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
});
after(async () => { if (original === undefined) delete process.env.MOSAIC_API_URL; else process.env.MOSAIC_API_URL = original; server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
test('MF reads and selection enforce distinct permissions, origin and exact routes', async () => {
    const origin = 'http://admin.example';
    const read = new Request(origin + '/api/mf/registry');
    const post = (route: string, from = origin) => new Request(origin + '/api/' + route, {
        method: 'POST', headers: { Origin: from, 'Content-Type': 'application/json' },
        body: JSON.stringify({ producer: 'app.demo.sdk', version: '1.0.0', expectedRevision: 7 }),
    });
    const before = forwards;
    await assert.rejects(serviceManagement(read, 'mf/registry', { perms: ['platform:service:read'] }, 'test', origin), { status: 403 });
    await assert.rejects(serviceManagement(post('mf/selection'), 'mf/selection', { perms: ['platform:mf:read'] }, 'test', origin), { status: 403 });
    await assert.rejects(serviceManagement(post('mf/selection', 'http://wrong.example'), 'mf/selection', { perms: ['platform:mf:activate'] }, 'test', origin), { status: 403 });
    for (const route of ['mf/discovery', 'mf/review', 'federation/modules']) {
        await assert.rejects(serviceManagement(post(route), route, { perms: ['*'] }, 'test', origin), { status: 404 });
    }
    assert.equal(forwards, before);
    const found = await serviceManagement(read, 'mf/registry', { perms: ['platform:mf:read'] }, 'test', origin);
    assert.deepEqual(await found.json(), { route: '/api/system/mf/registry' });
    const changed = await serviceManagement(post('mf/selection'), 'mf/selection', { perms: ['platform:mf:activate'] }, 'test', origin);
    assert.deepEqual(await changed.json(), { route: '/api/system/mf/selection' });
    assert.deepEqual(lastBody, { producer: 'app.demo.sdk', version: '1.0.0', expectedRevision: 7 });
});

test('a stale MF selection keeps Core’s conflict and never retries with a new revision', async () => {
    const origin = 'http://admin.example', path = 'mf/selection';
    const input = { producer: 'app.demo.sdk', version: null, expectedRevision: 3 };
    const request = new Request(origin + '/api/' + path, { method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    const before = writes;
    await assert.rejects(serviceManagement(request, path, { perms: ['platform:mf:activate'] }, 'test', origin),
        (error: unknown) => error instanceof CoreError && error.status === 409 && error.message === 'MF_REVISION_CONFLICT');
    assert.equal(writes, before + 1);
    assert.deepEqual(lastBody, input);
});

test('application settings forward only from a service writer and preserve the observed baseline', async () => {
    const origin = 'http://admin.example', path = 'application-declarations/demo/source';
    const input = { origin: 'http://demo.internal:8186', expectedServiceId: 2, expectedRevision: 7 };
    const post = () => new Request(origin + '/api/' + path, { method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    const before = forwards;
    await assert.rejects(serviceManagement(post(), path, { perms: ['platform:service:read'] }, 'test', origin), { status: 403 });
    assert.equal(forwards, before);
    const changed = await serviceManagement(post(), path, { perms: ['platform:service:write'] }, 'test', origin);
    assert.deepEqual(await changed.json(), { route: '/api/system/' + path });
    assert.deepEqual(lastBody, input);
});

test('declaration removal requires a same-origin service writer and forwards the observed revisions', async () => {
    const origin = 'http://admin.example', path = 'application-declarations/demo';
    const input = { expectedServiceId: 2, expectedRevision: 7, expectedSourceRevision: 4 };
    const remove = (from = origin) => new Request(origin + '/api/' + path, { method: 'DELETE',
        headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    const before = forwards;
    const writer = { perms: ['platform:service:write'] };
    await assert.rejects(serviceManagement(remove(), path, { perms: ['platform:service:read'] }, 'test', origin), { status: 403 });
    await assert.rejects(serviceManagement(remove('http://other.example'), path, writer, 'test', origin), { status: 403 });
    assert.equal(forwards, before);
    const response = await serviceManagement(remove(), path, writer, 'test', origin);
    assert.deepEqual(await response.json(), { route: '/api/system/' + path });
    assert.deepEqual(lastBody, input);
});

test('Commerce adoption impact is available only to same-origin service writers', async () => {
    const origin = 'http://admin.example', path = 'application-declarations/order-service/commerce-impact';
    const input = { expectedServiceId: 23, expectedRevision: 6, expectedSourceRevision: 1,
        expectedFingerprint: 'a'.repeat(64), grants: ['auth:introspect'] };
    const post = (from = origin) => new Request(origin + '/api/' + path, { method: 'POST',
        headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    const before = forwards;
    const writer = { perms: ['platform:service:write'] };
    await assert.rejects(serviceManagement(post(), path, { perms: ['platform:service:read'] }, 'test', origin), { status: 403 });
    await assert.rejects(serviceManagement(post('http://other.example'), path, writer, 'test', origin), { status: 403 });
    assert.equal(forwards, before);
    const response = await serviceManagement(post(), path, writer, 'test', origin);
    assert.deepEqual(await response.json(), { route: '/api/system/' + path });
    assert.deepEqual(lastBody, input);
});

test('application operations is a no-store read with an exact route and service-read permission', async () => {
    const origin = 'http://admin.example', route = 'service-applications/related-app/operations';
    const request = new Request(origin + '/api/' + route);
    const before = forwards;
    for (const perms of [[], ['platform:content:read'], ['platform:service:write']]) {
        await assert.rejects(serviceManagement(request, route, { perms }, 'test', origin), { status: 403 });
    }
    await assert.rejects(serviceManagement(new Request(request, { method: 'POST' }), route, { perms: ['*'] }, 'test', origin), { status: 404 });
    await assert.rejects(serviceManagement(request, 'service-applications/related-app/operations/extra', { perms: ['*'] }, 'test', origin), { status: 404 });
    assert.equal(forwards, before);
    const response = await serviceManagement(request, route, { perms: ['platform:service:read'] }, 'test', origin);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { route: '/api/system/' + route });
});

test('diagnose is a read-authorized POST that still enforces origin, and impact is a read', async () => {
    const origin = 'http://admin.example', route = 'service-applications/related-app/diagnose';
    const post = (headers: Record<string, string>) => new Request(origin + '/api/' + route, { method: 'POST', headers: { Origin: origin, ...headers } });
    const before = forwards;
    // 只读授权:service:read 即可,但读不到的权限(包括只有写)一律 403,不转发
    for (const perms of [[], ['platform:content:read'], ['platform:service:write']]) {
        await assert.rejects(serviceManagement(post({}), route, { perms }, 'test', origin), { status: 403 });
    }
    // Origin 检查不因"按读授权"而跳过
    await assert.rejects(serviceManagement(new Request(origin + '/api/' + route, { method: 'POST', headers: { Origin: 'http://wrong.example' } }), route, { perms: ['platform:service:read'] }, 'test', origin), { status: 403 });
    // GET 诊断不存在,路径必须精确
    await assert.rejects(serviceManagement(new Request(origin + '/api/' + route), route, { perms: ['*'] }, 'test', origin), { status: 404 });
    await assert.rejects(serviceManagement(post({}), 'service-applications/related-app/diagnose/extra', { perms: ['*'] }, 'test', origin), { status: 404 });
    await assert.rejects(serviceManagement(new Request(origin + '/api/' + route, {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://unregistered.invalid' }),
    }), route, { perms: ['platform:service:read'] }, 'test', origin), { status: 400 });
    assert.equal(forwards, before);
    const response = await serviceManagement(post({}), route, { perms: ['platform:service:read'] }, 'test', origin);
    assert.deepEqual(await response.json(), { route: '/api/system/' + route });

    const impact = 'services/related-service/impact';
    await assert.rejects(serviceManagement(new Request(origin + '/api/' + impact), impact, { perms: ['platform:service:write'] }, 'test', origin), { status: 403 });
    assert.deepEqual(await (await serviceManagement(new Request(origin + '/api/' + impact), impact, { perms: ['platform:service:read'] }, 'test', origin)).json(), { route: '/api/system/' + impact });
});

test('only a super administrator at the correct origin can submit a site identity registration', async () => {
    const origin = 'https://admin.test';
    const route = 'portal-domains/identity';
    const body = { origin: 'https://tickets.test', expectedVersion: 4, identity: { applicationKey: 'client-app', realmKey: 'default-client' } };
    const post = (from = origin) => new Request(origin + '/api/' + route, {
        method: 'POST', headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const previous = forwards;
    const admin = { type: 0, perms: ['*'] };
    await assert.rejects(serviceManagement(post(), route, { type: 1, perms: ['platform:service:write'] }, 'test', origin), { status: 403 });
    await assert.rejects(serviceManagement(post('https://other.test'), route, admin, 'test', origin), { status: 403 });
    assert.equal(forwards, previous);
    const response = await serviceManagement(post(), route, admin, 'test', origin);
    assert.deepEqual(await response.json(), { route: '/api/system/portal-domains/identity' });
    assert.deepEqual(lastBody, body);
});
