/* Runs the shared contract against the local disposable Coolify sidecar. */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { runConsistencySuite } = require('../dist/src/system/deploy/contract/consistency-suite.js');
const { CoolifyApiDriver } = require('../dist/src/system/deploy/drivers/coolify-driver.js');

async function main() {
    const origin = new URL(process.env.COOLIFY_URL || 'http://127.0.0.1:8000');
    assert(['127.0.0.1', 'localhost'].includes(origin.hostname) && origin.href === `${origin.origin}/`, 'Expected a local Coolify origin');
    const source = new URL(process.env.COOLIFY_CONTRACT_GIT_URL);
    assert(['host.docker.internal', '127.0.0.1', 'localhost'].includes(source.hostname) && !source.username && !source.password, 'Expected a local public fixture URL');
    assert(process.env.COOLIFY_API_TOKEN && process.env.COOLIFY_CONTRACT_PROJECT && process.env.COOLIFY_CONTRACT_SERVER, 'Missing fixture configuration');
    const target = {
        baseUrl: origin.origin,
        token: process.env.COOLIFY_API_TOKEN,
        config: { projectUuid: process.env.COOLIFY_CONTRACT_PROJECT, serverUuid: process.env.COOLIFY_CONTRACT_SERVER },
    };
    const appName = `mosaic-contract-${randomBytes(4).toString('hex')}`;
    const input = {
        appName, envName: 'prod', source: { type: 'git', url: source.href, branch: 'main' },
        build: { pack: 'dockerfile' }, port: 3100, healthCheckPath: '/healthz',
        envs: { MOSAIC_CONTRACT_FIXTURE: '1' }, domains: [`${appName}.127.0.0.1.sslip.io`],
        volumes: [{ name: 'contract-data', mount: '/app/data' }],
    };
    const driver = new CoolifyApiDriver();
    let failedHandle;
    try {
        const result = await runConsistencySuite(driver, {
            target, unreachableTarget: { ...target, baseUrl: 'http://127.0.0.1:1' }, input, settleTimeoutMs: 120_000,
            failingDeployment: async () => {
                const failing = { ...input, appName: `${appName}-bad`, domains: [], envs: {}, volumes: [], source: { ...input.source, branch: 'broken' } };
                failedHandle = await driver.ensureApp(target, failing);
                const { deploymentRef } = await driver.deploy(target, failedHandle, failing);
                const expires = Date.now() + 120_000;
                while (Date.now() < expires) {
                    const result = await driver.readDeployment(target, failedHandle, deploymentRef);
                    if (result.state === 'failed') return { handle: failedHandle, deploymentRef };
                    if (result.state === 'succeeded' || result.state === 'cancelled') throw Error(`Broken fixture ended in ${result.state}`);
                    await delay(1_000);
                }
                throw Error('Broken fixture did not finish');
            },
        });
        console.log(JSON.stringify({ appName, ...result }, null, 2));
        if (!result.passed) process.exitCode = 1;
    } finally {
        if (failedHandle) await driver.remove(target, failedHandle);
    }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
