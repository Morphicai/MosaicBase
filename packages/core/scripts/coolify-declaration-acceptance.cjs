/* Run against an existing LOCAL Coolify only. Owns one temporary app and source checkout. */
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { createServer, request } = require('node:http');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { CoolifyApiDriver } = require('../dist/src/system/deploy/drivers/coolify-driver.js');
const { DEPLOYMENT_IDENTITY_ENV, digestDeploymentIdentity } =
    require('../dist/src/system/service-ops/manifest/deployment-identity.js');
const { DEPLOYMENT_IDENTITY_HEADER } = require('../dist/src/system/service-ops/manifest/application-discovery.service.js');

async function retry(f, seconds = 120) {
    const deadline = Date.now() + seconds * 1000;
    while (Date.now() < deadline) {
        const result = await f();
        if (result) return result;
        await delay(1000);
    }
    throw new Error('LOCAL_COOLIFY_FIXTURE_TIMED_OUT');
}

function readLocalDomain(domain, path) {
    return new Promise((done, fail) => {
        const req = request({ hostname: '127.0.0.1', port: domain.port || 80, path,
            headers: { Host: domain.host, 'Cache-Control': 'no-cache' }, timeout: 2000 }, res => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
        });
        req.on('timeout', () => req.destroy());
        req.on('error', fail);
        req.end();
    });
}

async function main() {
    const origin = new URL(process.env.COOLIFY_URL || 'http://127.0.0.1:8000');
    assert.equal(origin.protocol, 'http:');
    assert(['127.0.0.1', 'localhost'].includes(origin.hostname) && origin.href === origin.origin + '/', 'Supply a local Coolify origin.');
    const target = { baseUrl: origin.origin, token: process.env.COOLIFY_API_TOKEN,
        config: { projectUuid: process.env.COOLIFY_CONTRACT_PROJECT, serverUuid: process.env.COOLIFY_CONTRACT_SERVER } };
    assert(target.token && target.config.projectUuid && target.config.serverUuid, 'Missing local fixture configuration.');
    const driver = new CoolifyApiDriver();
    const handshake = await driver.handshake(target);
    assert(handshake.ok, 'Local Coolify handshake failed: ' + handshake.reason);
    const directory = await mkdtemp(join(tmpdir(), 'mosaic-coolify-declaration-'));
    const source = resolve(directory, 'source.git');
    const fixturePath = '/.well-known/mosaic-manifest';
    // Only serve the disposable git objects to the local supplier.
    const gitHttp = createServer((req, res) => {
        const url = new URL(req.url, 'http://local');
        const allowed = req.method === 'GET' && url.pathname === '/source.git/info/refs' && url.search === '?service=git-upload-pack' ||
            req.method === 'POST' && url.pathname === '/source.git/git-upload-pack' && !url.search;
        if (!allowed) return res.writeHead(404).end();
        const backend = spawn('git', ['http-backend'], { env: {
            PATH: process.env.PATH, GIT_PROJECT_ROOT: directory, GIT_HTTP_EXPORT_ALL: '1',
            CONTENT_TYPE: req.headers['content-type'] ?? '', CONTENT_LENGTH: req.headers['content-length'] ?? '',
            PATH_INFO: url.pathname, QUERY_STRING: url.search.slice(1), REQUEST_METHOD: req.method,
            HTTP_GIT_PROTOCOL: req.headers['git-protocol'] ?? '',
        }, stdio: ['pipe','pipe','ignore'] });
        let header = Buffer.alloc(0);
        backend.stdin.on('error', () => undefined);
        req.pipe(backend.stdin);
        backend.stdout.on('data', chunk => {
            if (res.headersSent) return void res.write(chunk);
            header = Buffer.concat([header, chunk]);
            const end = header.indexOf('\r\n\r\n');
            if (end < 0) return;
            const headers = Object.fromEntries(header.subarray(0, end).toString().split('\r\n').map(line => {
                const colon = line.indexOf(':');
                return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
            }));
            const status = parseInt(headers.status ?? '200', 10);
            delete headers.status;
            res.writeHead(status, headers);
            res.write(header.subarray(end + 4));
        });
        backend.once('close', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
        backend.once('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    });
    let app;
    try {
        const git = (...args) => execFileSync('git', args, { cwd: directory, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }).trim();
        git('init', '-b', 'main');
        await writeFile(join(directory, 'Dockerfile'), 'FROM node:22.23.3-alpine\nWORKDIR /app\nCOPY server.mjs .\nEXPOSE 3100\nCMD ["node","server.mjs"]\n');
        await writeFile(join(directory, 'server.mjs'), `import { createServer } from "node:http";
const declaration = { manifestVersion: 2, appKey: "coolify-declaration-fixture", name: "Coolify identity fixture", entries: [] };
createServer((req, res) => {
    if (req.url === "/healthz") return res.end("healthy");
    if (req.url !== "${fixturePath}") return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "application/json", "${DEPLOYMENT_IDENTITY_HEADER}": process.env.${DEPLOYMENT_IDENTITY_ENV} || "" });
    res.end(JSON.stringify(declaration));
}).listen(3100, "::");`);
        git('add', 'Dockerfile', 'server.mjs');
        git('-c', 'user.name=Mosaic fixture', '-c', 'user.email=fixture@localhost', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Add discovery fixture');
        const commit = git('rev-parse', 'HEAD');
        git('clone', '--bare', '.', source);
        gitHttp.listen(0, '0.0.0.0');
        await once(gitHttp, 'listening');
        const key = 'mosaic-identity-' + randomBytes(5).toString('hex');
        const base = {
            appName: key, envName: 'prod', source: { type: 'git', url: 'http://host.docker.internal:' + gitHttp.address().port + '/source.git', branch: 'main' },
            build: { pack: 'dockerfile' }, port: 3100, healthCheckPath: '/healthz', domains: [key + '.127.0.0.1.sslip.io'], envs: {}, volumes: [],
        };
        app = await driver.ensureApp(target, base);
        const proofs = [];
        for (let step = 0; step < 2; step++) {
            const identity = randomBytes(32).toString('hex'), expected = digestDeploymentIdentity(identity);
            const { deploymentRef } = await driver.deploy(target, app, { ...base, envs: { [DEPLOYMENT_IDENTITY_ENV]: identity } });
            const result = await retry(async () => {
                const info = await driver.readDeployment(target, app, deploymentRef);
                if (['failed', 'cancelled'].includes(info.state)) {
                    const reason = await driver.readFailureSummary(target, app, deploymentRef);
                    throw new Error('Coolify deployment ' + info.state + (reason ? ': ' +
                        reason.tail.filter(line => /error|failed|fatal|denied/i.test(line) && !/docker exec|export\s/i.test(line)).slice(-4).join(' | ') : ''));
                }
                return info.state === 'succeeded' && info;
            });
            assert.equal(result.sourceRevision, commit);
            const domain = new URL(await driver.readUrl(target, app));
            assert.equal(domain.hostname, base.domains[0]);
            const reached = await retry(async () => {
                const health = await readLocalDomain(domain, '/healthz').catch(() => null);
                const response = await readLocalDomain(domain, fixturePath).catch(() => null);
                return health?.status === 200 && response?.status === 200 &&
                    digestDeploymentIdentity(String(response.headers[DEPLOYMENT_IDENTITY_HEADER] ?? '')) === expected && response;
            }, 45);
            assert.equal(JSON.parse(reached.body).manifestVersion, 2);
            proofs.push({ deploymentRef, proof: expected, domain: domain.origin, body: reached.body });
            console.log('PASS Coolify deployment ' + (step + 1) + ' reported success and its running manifest returned the expected identity');
        }
        assert.notEqual(proofs[0].proof, proofs[1].proof);
        assert.notEqual(proofs[0].deploymentRef, proofs[1].deploymentRef);
        assert.equal(proofs[0].domain, proofs[1].domain);
        assert.equal(proofs[0].body, proofs[1].body);
        console.log(JSON.stringify({ sameCommit: commit, sameDomain: proofs[0].domain, distinctDeploymentIds: true,
            manifestSha256: createHash('sha256').update(proofs[0].body).digest('hex') }));
    } finally {
        try { if (app) await driver.remove(target, app); }
        finally {
            if (gitHttp.listening) { gitHttp.closeAllConnections(); await new Promise(done => gitHttp.close(done)); }
            await rm(directory, { recursive: true, force: true });
        }
    }
}
main().catch(error => { console.error(String(error.message).replace(/\b[a-f0-9]{64}\b/gi, '[redacted]')); process.exitCode = 1; });
