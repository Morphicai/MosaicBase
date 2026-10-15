import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
const root = resolve(import.meta.dirname, '..');
const requireApi = createRequire(join(root, 'packages/optimus-api/package.json'));
const { io } = requireApi('socket.io-client');
const { TEST_ADMIN_ACCOUNT: account, TEST_ADMIN_PASSWORD: password } = requireApi('./dist/src/shared/testing/credentials.js');
const artifacts = mkdtempSync(join(tmpdir(), 'mosaic-chunk-security-'));
const staging = join(artifacts, 'staging');
const fixture = fork(join(root, 'packages/optimus-api/scripts/mosaic-admin-browser-fixture.cjs'), [], {
    cwd: join(root, 'packages/optimus-api'),
    env: { ...process.env, MOSAIC_ACCEPTANCE_COMPILED: 'true', MOSAIC_FOUNDATION_ACCEPTANCE: 'true', MOSAIC_CHUNK_UPLOAD_DIR: staging },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
});
const requests = new Map();
let readyYes, readyNo;
const ready = new Promise((yes, no) => { readyYes = yes; readyNo = no; });
const startup = setTimeout(() => readyNo(Error('Isolated Core startup timed out')), 60000);
fixture.on('message', message => {
    if (message.type === 'ready') { clearTimeout(startup); readyYes(message.port); }
    else if (message.type === 'failure') { clearTimeout(startup); readyNo(Error('Isolated Core startup failed: ' + message.error)); }
    else if (requests.has(message.id)) {
        const { yes, no, timer } = requests.get(message.id); clearTimeout(timer); requests.delete(message.id);
        message.ok ? yes(message.data) : no(Error('Fixture command failed'));
    }
});
fixture.on('exit', () => { clearTimeout(startup); readyNo(Error('Isolated Core exited')); });
const command = action => new Promise((yes, no) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => { requests.delete(id); no(Error('Fixture command timed out')); }, 10000);
    requests.set(id, { yes, no, timer }); fixture.send({ id, ...action });
});
const checks = [], sockets = [];
const check = async (name, fn) => { await fn(); checks.push(name); console.log('PASS ' + name); };
let origin;
async function http(path, token, method = 'GET', data) {
    const response = await fetch(origin + '/api/' + path, { method,
        headers: { ...(token ? { Authorization: token } : {}), ...(data ? { 'content-type': 'application/json' } : {}) },
        ...(data ? { body: JSON.stringify(data) } : {}), signal: AbortSignal.timeout(10000) });
    return { response, body: await response.json() };
}
async function login(user = account, pass = password) {
    const { response, body } = await http('login', undefined, 'POST', { account: user, password: pass, captchaId: 'isolated-fixture', verifyCode: '1234' });
    assert.equal(response.status, 201); assert.equal(body.code, 200); assert.equal(typeof body.data.accessToken, 'string');
    return body.data.accessToken;
}
const connect = (token, rejected = false) => new Promise((yes, no) => {
    const socket = io(origin + '/ws', { auth: token ? { token } : {}, transports: ['websocket'], reconnection: false, timeout: 4000 });
    sockets.push(socket);
    const timer = setTimeout(() => no(Error('Socket handshake timed out')), 6000);
    socket.once('connect', () => { clearTimeout(timer); rejected ? no(Error('Unauthorized socket connected')) : yes(socket); });
    socket.once('connect_error', () => { clearTimeout(timer); socket.close(); rejected ? yes(undefined) : no(Error('Authorized socket rejected')); });
});
const send = (socket, action, result, data) => new Promise((yes, no) => {
    const timer = setTimeout(() => { socket.off(result, done); no(Error('Socket result timed out')); }, 6000);
    const done = value => { clearTimeout(timer); yes(value); };
    socket.once(result, done); socket.emit(action, data);
});
const description = { name: 'private.png', hash: 'a'.repeat(32), size: 6, total: 2, chunkSize: 3 };
const query = input => 'files/checkFileExisting?' + new URLSearchParams(Object.entries(input).map(([key, value]) => [key, String(value)]));
try {
    origin = 'http://127.0.0.1:' + await ready;
    const setup = await http('setup/initialize', undefined, 'POST', { account, password, siteName: 'Chunk security fixture' });
    assert.equal(setup.body.code, 200);
    const admin = await login();
    await check('administrator HTTP and socket verification reject a validly signed different JWT algorithm', async () => {
        const tokens = await command({ action: 'admin-algorithm-fixture' });
        assert.equal((await http('user/me', tokens.accepted)).response.status, 200);
        assert.equal((await http('user/me', tokens.differentAlgorithm)).response.status, 401);
        await connect(tokens.differentAlgorithm, true);
    });
    await check('HTTP ID lookups bind structured-looking input as data without accepting ORM options', async () => {
        for (const id of [JSON.stringify({ where: '1=1', select: ['password'] }), "' OR 1=1 --"]) {
            const result = await http('user/one/info?id=' + encodeURIComponent(id), admin);
            assert.notEqual(result.body.code, 200);
            assert.equal(result.body.data?.id, undefined);
        }
    });
    const editor = await command({ action: 'prepare' });
    const editorToken = await login(editor.editorAccount);
    await check('anonymous HTTP resume and WebSocket handshakes are denied without creating staging', async () => {
        assert([401, 403].includes((await http(query(description))).response.status));
        await connect(undefined, true); assert.equal(existsSync(staging), false);
    });
    await command({ action: 'permissions', perms: ['platform:file:read'] });
    await check('file-read cannot enumerate resume state or open a write socket', async () => {
        assert.equal((await http(query(description), editorToken)).response.status, 403);
        await connect(editorToken, true); assert.equal(existsSync(staging), false);
    });
    await command({ action: 'permissions', perms: ['platform:file:write'] });
    await check('anonymous and file-write identities cannot use account import', async () => {
        for (const token of [undefined, editorToken]) {
            const form = new FormData();
            form.append('file', new Blob([Buffer.from([0x50, 0x4b, 0x03, 0x04])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'accounts.xlsx');
            const result = await fetch(origin + '/api/user/import', { method: 'POST', headers: token ? { Authorization: token } : {}, body: form, signal: AbortSignal.timeout(10000) });
            assert([401, 403].includes(result.status));
        }
    });
    const socket = await connect(editorToken);
    const upload = async (index, bytes, input = {}) => send(socket, 'file/upload', 'file/uploaded', { ...description, index, sliceBlob: Buffer.from(bytes), ...input });
    const complete = join(staging, editor.editorId, description.hash + '-3', 'complete');
    await check('authorized binary chunks and identical retries persist exact bytes and resume indices', async () => {
        assert.equal((await upload(2, 'def')).success, true);
        assert.equal((await upload(2, 'def')).success, true);
        const status = await http(query(description), editorToken);
        assert.equal(status.body.code, 200); assert.deepEqual(status.body.data.index, [2]);
        assert.equal((await upload(2, 'xyz')).success, false);
    });
    await check('another administrator cannot see or merge the first owner staging', async () => {
        const status = await http(query(description), admin);
        assert.equal(status.body.data.type, 0); assert.deepEqual(status.body.data.index, []);
        const other = await connect(admin);
        assert.equal((await send(other, 'file/merge', 'file/success', description)).success, false);
    });
    await command({ action: 'permissions', perms: ['platform:file:read'] });
    await check('permission removal affects an existing connection before another chunk writes', async () => {
        assert.equal((await upload(1, 'abc')).success, false);
        assert.equal(existsSync(join(staging, editor.editorId, description.hash + '-3', '1')), false);
    });
    await command({ action: 'permissions', perms: ['platform:file:write'] });
    await check('unsafe hashes names sizes and indices fail before replacing valid chunks', async () => {
        for (const input of [{ hash: '../outside' }, { name: '../private.png' }, { name: 'executable.exe' }, { size: 1024 ** 3 + 1 }, { index: 0 }, { total: 1025 }])
            assert.equal((await upload(1, 'abc', input)).success, false);
        assert.equal((await http(query({ ...description, hash: '../outside' }), editorToken)).response.status, 400);
        assert.equal(existsSync(join(artifacts, 'outside')), false);
    });
    await check('ordered merge retains private exact bytes and repeat completion is safe', async () => {
        assert.equal((await upload(1, 'abc')).success, true);
        const result = await send(socket, 'file/merge', 'file/success', description);
        assert.equal(result.success, true); assert.equal(result.private, true);
        assert.equal(readFileSync(complete, 'utf8'), 'abcdef');
        assert.equal((await send(socket, 'file/merge', 'file/success', description)).success, true);
        assert.equal((await http(query(description), editorToken)).body.data.type, 2);
        assert.equal(typeof result.url, 'undefined');
    });
    let resetPassword;
    await check('credential reset revokes an existing socket and old HTTP token', async () => {
        const reset = await http('user/password/reset/' + editor.editorId, admin, 'PUT');
        assert.equal(reset.body.code, 200);
        resetPassword = reset.body.data.temporaryPassword;
        assert.equal((await upload(1, 'abc', { hash: 'b'.repeat(32) })).success, false);
        assert.equal((await http(query(description), editorToken)).response.status, 401);
        assert.equal(existsSync(join(staging, editor.editorId, 'b'.repeat(32) + '-3')), false);
    });
    const newEditorToken = await login(editor.editorAccount, resetPassword);
    const newSocket = await connect(newEditorToken);
    await command({ action: 'disable' });
    await check('account disable rejects already-connected writes and new handshakes', async () => {
        const result = await send(newSocket, 'file/upload', 'file/uploaded', { ...description, hash: 'c'.repeat(32), index: 1, sliceBlob: Buffer.from('abc') });
        assert.equal(result.success, false); await connect(newEditorToken, true);
        assert.equal(existsSync(join(staging, editor.editorId, 'c'.repeat(32) + '-3')), false);
        assert.equal(readFileSync(complete, 'utf8'), 'abcdef');
    });
    writeFileSync(join(artifacts, 'verification.json'), JSON.stringify({ checks, baseCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), isolatedSQLite: true, stagingRemovedOnCompletion: true }, null, 2));
    console.log('ARTIFACTS ' + artifacts);
} finally {
    clearTimeout(startup);
    for (const socket of sockets) socket.close();
    if (fixture.connected) { try { await command({ action: 'stop' }); } catch { fixture.kill('SIGTERM'); } }
    for (const { timer } of requests.values()) clearTimeout(timer);
    rmSync(staging, { recursive: true, force: true });
}
