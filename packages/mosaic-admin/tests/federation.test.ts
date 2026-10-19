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
    await assert.rejects(serviceManagement(new Request(origin + '/api/federation/modules/used', { method: 'DELETE', headers: { Origin: origin, 'Content-Type':'application/json' },body:JSON.stringify({expectedRevision:7}) }), 'federation/modules/used', { perms: ['platform:service:write'] }, 'test', origin), (error: unknown) => error instanceof CoreError && error.status === 409 && error.message.includes('referenced'));
});

test('MF writes reject missing revisions and nested unknown fields while DELETE retains its baseline', async () => {
    const origin='http://admin.example';
    const call=(route:string,method:string,body:unknown)=>serviceManagement(new Request(origin+'/api/'+route,{method,headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),route,{perms:['platform:service:write']},'test',origin);
    const before=writes;
    for(const [route,method,body] of [
        ['federation/modules/key','PUT',{}], ['federation/modules/key','DELETE',{}],
        ['federation/applications/app','PUT',{expectedRevision:0,browser:{shell:'key',bindings:{},secret:'invalid'},node:null}],
        ['federation/applications/app','DELETE',{expectedRevision:1,rowRevision:1}],
    ] as const)await assert.rejects(call(route,method,body),{status:400});
    assert.equal(writes,before);
    await call('federation/applications/app','PUT',{expectedRevision:0,browser:{shell:'key',bindings:{}},node:null});
    assert.equal((lastBody as {expectedRevision:number}).expectedRevision,0);
    await assert.rejects(call('federation/applications/app','DELETE',{expectedRevision:3}),{status:409});
    assert.deepEqual(lastBody,{expectedRevision:3});
});

test('associated entry metadata remains a bounded explicit list behind service-write permission',async()=>{
    const origin='http://admin.example',path='federation/applications/related-app';
    const call=(entries:unknown)=>serviceManagement(new Request(origin+'/api/'+path,{method:'PUT',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({expectedRevision:3,browser:{shell:'shell',bindings:{}},node:null,entryServiceKeys:entries})}),path,{perms:['platform:service:write']},'test',origin);
    for(const value of ['entry',[{key:'entry'}],['Bad Entry'],Array(33).fill('entry')]) await assert.rejects(call(value),{status:400});
    assert.equal((await call(['owner','explicit-admin'])).status,200);
    assert.deepEqual((lastBody as {entryServiceKeys:string[]}).entryServiceKeys,['owner','explicit-admin']);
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
