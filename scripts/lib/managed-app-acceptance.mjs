import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { deriveIdentity } from '../../deploy/runtime/export-identity.mjs';
import { approval, baseline, integrate } from './declaration-acceptance.mjs';

const requireCore = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const modelKey = 'interest-submissions';
const model = '/manage/content/self/models/' + modelKey;
const records = model + '/records';
const record = records + '/sample';
const catalog = '/system/application-declarations';
const grants = ['content-model:define', 'content-record:read', 'content-record:write'];
const label = text => ({ 'en-US': text });
const definition = {
    modelKey, kind: 'multiple', label: label('Activity interest'),
    fields: [
        { key: 'message', type: 'text', label: label('Message'), required: true, public: false },
        { key: 'status', type: 'text', label: label('Status'), required: true, public: false },
        { key: 'capacity', type: 'number', label: label('Capacity'), public: false },
    ],
    menu: { group: 'event-content', groupLabel: label('Event content') },
    listColumns: ['message', 'status'],
};
const declaration = appKey => ({
    manifestVersion: 2, appKey, name: appKey, entries: [],
    requests: grants.map(code => ({ code, reason: 'Manage the application’s own interest submissions' })),
});
const content = (message, status = 'pending') => ({ shared: { message, status } });

async function serve(key, callCore) {
    const operator = randomUUID();
    const server = createServer(async (req, res) => {
        const json = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
        try {
            if (req.method === 'GET' && req.url === '/.well-known/mosaic-manifest') return json(200, declaration(key));
            if (!callCore) return json(404, {});
            if (req.method === 'POST' && req.url === '/interest') {
                const { message } = await readInput(req);
                if (typeof message !== 'string' || !message.trim()) return json(400, { error: 'message required' });
                const { definitionRevision } = await callCore(model);
                const result = await callCore(records, 'POST', { recordKey: 'sample', expectedDefinitionRevision: definitionRevision, values: content(message) });
                return json(200, { recordKey: result.record.recordKey });
            }
            if (req.url !== '/operations') return json(404, {});
            if (req.headers.authorization !== 'Bearer ' + operator) return json(403, {});
            if (req.method === 'GET') return json(200, await callCore(records + '?state=hidden'));
            if (req.method !== 'PUT') return json(405, {});
            const { expectedRevision, expectedDefinitionRevision } = await readInput(req);
            return json(200, await callCore(record, 'PUT', {
                expectedRevision, expectedDefinitionRevision, values: { shared: { status: 'contacted' } },
            }));
        } catch (error) {
            json(error.status ?? 500, { error: error.message });
        }
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address();
    return { origin: 'http://host.docker.internal:' + port, local: 'http://127.0.0.1:' + port, operator,
        close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) };
}

async function readInput(req) {
    const buffers = [];
    for await (const chunk of req) buffers.push(chunk);
    return JSON.parse(Buffer.concat(buffers).toString('utf8'));
}

export async function verifyManagedApp({ api, token, core, admin, account, password, serviceSecret, withMetadata = false }) {
    const { MosaicServerSdk } = requireCore('@mosaic-base/server-sdk');
    const serviceToken = key => new MosaicServerSdk({
        baseUrl: core, serviceKey: key, serviceIdentitySecret: deriveIdentity(serviceSecret, key),
    }).getServiceToken();
    const key = 'events-content', twinKey = 'events-content-twin';
    const request = (path, method = 'GET', body) => api('/system/' + path, { method, token, body });
    const adminModel = app => '/manage/content/app/' + app + '/models/' + modelKey;
    const session = await fetch(admin + '/api/session', {
        method: 'POST', headers: { Origin: admin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ account, password }), signal: AbortSignal.timeout(10_000),
    });
    assert.equal(session.status, 200);
    const cookie = session.headers.get('set-cookie').split(';')[0];
    const authorization = serviceToken(key), twinAuthorization = serviceToken(twinKey);
    const callCore = async (path, method = 'GET', body) => {
        const response = await fetch(core + path, {
            method, headers: { Authorization: 'Bearer ' + serviceToken(key), 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(15_000), ...(body && { body: JSON.stringify(body) }),
        });
        const payload = await response.json();
        if (!response.ok || payload.code !== 200) {
            throw Object.assign(new Error(payload.failureCode ?? 'Core content request failed'), { status: response.ok ? 502 : response.status });
        }
        return payload.data;
    };
    const app = await serve(key, callCore);
    const twin = await serve(twinKey);
    try {
        let registered = await integrate(request, key, app.origin, grants);
        await integrate(request, twinKey, twin.origin, grants);
        if (withMetadata) {
            const pathFor = appKey => '/manage/content/metadata/groups/app:' + appKey + '/events.private';
            for (const [appKey, capacity] of [[key, 40], [twinKey, 80]]) {
                const mutate = (operation, method, revision, input) => api(pathFor(appKey) + '/' + operation, {
                    token, method, body: { commandId: randomUUID(), revision, ...input },
                });
                const created = await mutate('definition', 'PUT', 0, { content: {
                    title: 'Private settings', fields: { capacity: { type: 'number', required: true } },
                } });
                const draft = await mutate('values', 'PUT', created.revision, { content: { shared: { capacity } } });
                await mutate('publish', 'POST', draft.revision, { version: draft.draftVersion });
            }
            const route = '/manage/content/self/metadata/groups/events.private';
            assert.equal((await api(route, { token: authorization })).data.capacity, 40);
            assert.equal((await api(route, { token: twinAuthorization })).data.capacity, 80);
            assert.deepEqual(await api('/public/content/metadata/groups/events.private'), { status: 'missing' });
            await api(route, { token, status: 401 });
            console.log('PASS declared application identities read only their own private metadata');
        }
        for (const [appKey, credential] of [[key, authorization], [twinKey, twinAuthorization]]) {
            const { model: candidate } = await api(model + '/declarations', {
                token: credential, method: 'POST', body: { version: 1, definition },
            });
            assert.equal(candidate.status, 'candidate');
            await api(records, { token: credential, method: 'POST', status: 409,
                body: { expectedDefinitionRevision: 0, values: content('too soon') } });
            const activation = await fetch(admin + '/api/content-models/app/' + appKey + '/models/' + modelKey + '/activate', {
                method: 'POST', headers: { Cookie: cookie, Origin: admin, 'Content-Type': 'application/json' },
                body: JSON.stringify({ expectedCandidateRevision: candidate.candidateRevision }), signal: AbortSignal.timeout(10_000),
            });
            assert.equal(activation.status, 200);
            assert.equal((await activation.json()).status, 'active');
        }
        const scopes = await api('/manage/content/scopes', { token });
        assert.ok(scopes.some(item => item.scope.kind === 'app' && item.scope.key === key));
        await api(model, { token, status: 401 });
        await api(adminModel(key), { token: authorization, status: 401 });
        await api('/system/services/' + key, { token, method: 'DELETE', status: 409, body: baseline(registered) });
        await api('/system/services', { token, method: 'POST', status: 409, body: {
            key, name: 'Another application', baseUrl: 'http://127.0.0.1:59479', trustLevel: 'third-party', grants,
        } });

        const useApp = (path, method = 'GET', body, admin = false) => fetch(app.local + path, {
            method, signal: AbortSignal.timeout(20_000),
            headers: { 'Content-Type': 'application/json', ...(admin && { Authorization: 'Bearer ' + app.operator }) },
            ...(body && { body: JSON.stringify(body) }),
        });
        assert.equal((await useApp('/interest', 'POST', { message: '' })).status, 400);
        assert.equal((await useApp('/operations')).status, 403);
        const submission = await useApp('/interest', 'POST', { message: 'Interested in the workshop' });
        assert.equal(submission.status, 200);
        assert.deepEqual(await submission.json(), { recordKey: 'sample' });
        const { model: active, items } = await useApp('/operations', 'GET', undefined, true).then(response => response.json());
        assert.equal(items.length, 1);
        assert.equal(items[0].values.shared.status, 'pending');
        assert.equal(items[0].visible, false);
        assert.equal((await api(record, { token: twinAuthorization })).record, null);
        await api(record, { method: 'PUT', token: twinAuthorization, status: 400, body: {
            ownerKey: key, expectedDefinitionRevision: 1, expectedRevision: 1, values: content('Other app'),
        } });
        await api(records, { method: 'POST', token: twinAuthorization,
            body: { recordKey: 'sample', expectedDefinitionRevision: 1, values: content('Twin app') } });

        const change = { expectedDefinitionRevision: active.definitionRevision, expectedRevision: items[0].revision };
        const saved = await useApp('/operations', 'PUT', change, true);
        assert.equal(saved.status, 200);
        assert.deepEqual((await saved.json()).record.values.shared, content('Interested in the workshop', 'contacted').shared);
        assert.equal((await useApp('/operations', 'PUT', change, true)).status, 409);
        assert.deepEqual((await api(record, { token: twinAuthorization })).record.values.shared, content('Twin app').shared);
        assert.equal((await api(adminModel(key) + '/records/sample', { token })).record.values.shared.status, 'contacted');
        assert.deepEqual(await api('/public/content/app/' + key + '/' + modelKey + '/records'), { status: 'missing' });
        assert.deepEqual(await api('/public/content/app/' + key + '/' + modelKey + '/records/sample'), { status: 'missing' });

        if (withMetadata) {
            const reference = { kind: 'ref', scope: 'app:' + key, group: 'events.private', field: 'capacity' };
            for (const [appKey, credential] of [[key, authorization], [twinKey, twinAuthorization]]) {
                const ownRecord = 'source-reference';
                const scopePath = adminModel(appKey) + '/records/' + ownRecord;
                await api(records, { token: credential, method: 'POST', body: {
                    recordKey: ownRecord, expectedDefinitionRevision: 1,
                    values: { shared: { ...content('Capacity example').shared, capacity: reference } },
                } });
                const authored = await api(records + '/' + ownRecord, { token: credential });
                assert.deepEqual(authored.record.values.shared.capacity, reference);
                const projected = await api(scopePath + '?locale=en-US', { token });
                assert.equal(projected.resolved.data.capacity, appKey === key ? 40 : undefined);
                assert.deepEqual(await api('/public/content/app/' + appKey + '/' + modelKey + '/records/' + ownRecord), { status: 'missing' });
            }
            console.log('PASS application-owned references preserve authoring values and resolve only in their authorized scope');
        }

        const manual = 'events-content-manual';
        await api('/system/services', { token, method: 'POST', body: {
            key: manual, name: manual, baseUrl: 'http://127.0.0.1:59479', trustLevel: 'third-party', grants,
        } });
        await api(model, { token: serviceToken(manual), status: 404 });
        registered = await api(catalog + '/' + key + '/approve', { method: 'POST', token,
            body: approval(registered, ['content-record:read']) });
        assert.equal((await api(model, { token: authorization })).definitionRevision, 1);
        await api(record, { method: 'PUT', token: authorization, status: 403, body: change });
        const stopped = await api(catalog + '/' + key + '/enabled', { method: 'POST', token,
            body: { ...baseline(registered), enabled: false } });
        await api(record, { token: authorization, status: 403 });
        await api(catalog + '/' + key + '/enabled', { method: 'POST', token, body: { ...baseline(stopped), enabled: true } });
        console.log('PASS PostgreSQL application content: signed declaration and activation, independent HTTP submission and management, private and same-key isolation, revision conflict, revocation and disable');
    } finally {
        await Promise.all([app.close(), twin.close()]);
    }
    return { async verifyRestart() {
        const saved = await api(record, { token: serviceToken(key) });
        assert.equal(saved.record.values.shared.status, 'contacted');
        assert.equal(saved.record.revision, 2);
        console.log('PASS app-owned content read back after production container recreation');
    } };
}
