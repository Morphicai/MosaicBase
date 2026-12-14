import { randomUUID } from 'node:crypto';
import { deploymentMcpAcceptance, setupTools } from './lib/deployment-mcp-acceptance.mjs';

const portal = (process.env.MOSAIC_TEST_BASE_URL || '').replace(/\/$/, '');
const admin = (process.env.MOSAIC_TEST_ADMIN_URL || '').replace(/\/$/, '');
const password = process.env.MOSAIC_TEST_PASSWORD;
const repositoryId = process.env.MOSAIC_TEST_DEPLOY_REPOSITORY_ID;
const targetId = process.env.MOSAIC_TEST_DEPLOY_TARGET_ID;
if (!portal || !admin || !password || !repositoryId || !targetId) {
    throw new Error('Set protected MOSAIC_TEST_BASE_URL, MOSAIC_TEST_ADMIN_URL, MOSAIC_TEST_PASSWORD, MOSAIC_TEST_DEPLOY_REPOSITORY_ID and MOSAIC_TEST_DEPLOY_TARGET_ID');
}
const account = process.env.MOSAIC_TEST_ACCOUNT || 'admin';
const branch = process.env.MOSAIC_TEST_DEPLOY_BRANCH || 'main';
const envName = process.env.MOSAIC_TEST_DEPLOY_ENV || 'prod';
const scopes = ['platform:deploy:read', 'platform:deploy:write'];
const secretCanary = process.env.MOSAIC_TEST_DEPLOY_SECRET_CANARY || '';
const forbiddenKeys = new Set(['manifestYaml', 'envOverrides', 'credentialRef', 'driverConfig', 'repoRef', 'privateKey', 'privateKeyRef', 'publicKey', 'supplierAppId', 'supplierDeploymentRef', 'failureSummary', 'stateRaw']);
const acceptance = deploymentMcpAcceptance({ portal, admin, account, password, clientName: 'mosaic-deployment-acceptance' });
const clients = [];
async function connect(scopes) {
    const client = await acceptance.connect(scopes);
    clients.push(client);
    return client;
}

function assertSafe(value, path = 'result') {
    if (!value || typeof value !== 'object') return;
    for (const [key, nested] of Object.entries(value)) {
        if (forbiddenKeys.has(key)) throw new Error(`Unsafe deployment result key at ${path}.${key}`);
        if (typeof nested === 'string') {
            if (secretCanary && nested.includes(secretCanary)) throw new Error(`Secret canary escaped at ${path}.${key}`);
            if ((key === 'resolvedUrl' || key === 'supplierConsoleUrl') && nested) {
                const url = new URL(nested);
                if (url.username || url.password || url.search || url.hash) throw new Error(`Unsafe URL at ${path}.${key}`);
            }
        }
        assertSafe(nested, `${path}.${key}`);
    }
}

async function call(client, name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw new Error(`${name} failed with ${result.structuredContent?.failureCode || 'unknown error'}`);
    const parsed = JSON.parse(result.content[0].text);
    assertSafe(parsed, name);
    return parsed;
}

async function main() {
    await acceptance.login();
    const client = await connect(scopes);
    const discovered = await client.listTools();
    const lifecycle = discovered.tools.filter(tool => !setupTools.includes(tool.name));
    if (lifecycle.length !== 21 || lifecycle.some(tool => !tool.name.startsWith('deploy_'))) throw new Error('Expected exactly 21 deployment tools');
    console.log('1 discovery + DCR + PKCE + Consent + 21 deployment tools OK');

    const repositories = await call(client, 'deploy_list_repositories');
    if (!repositories.some(item => item.id === repositoryId)) throw new Error('Deployment fixture repository is not visible');
    await call(client, 'deploy_list_repositories', { releaseOnly: true });
    await call(client, 'deploy_list_branches', { repositoryId, page: 1 });
    const targets = await call(client, 'deploy_list_targets');
    if (!targets.some(item => String(item.targetId) === String(targetId))) throw new Error('Deployment fixture Target is not visible');
    const applications = await call(client, 'deploy_list_applications');
    console.log('2 repository, branch, Target and application reads OK');

    const preview = await call(client, 'deploy_preview_application', { repositoryId, branch });
    await call(client, 'deploy_grant_repository_target', { repositoryId, targetId });
    let appId = process.env.MOSAIC_TEST_DEPLOY_APP_ID || '';
    if (process.env.MOSAIC_TEST_DEPLOY_REGISTER === '1') {
        const registered = await call(client, 'deploy_register_application', { repositoryId, branch, expectedCommitSha: preview.commitSha });
        appId = String(registered.appId);
    }
    if (!appId) {
        const selected = applications.find(item => item.name === preview.manifest.name);
        if (!selected) throw new Error('Set MOSAIC_TEST_DEPLOY_APP_ID or opt into isolated registration with MOSAIC_TEST_DEPLOY_REGISTER=1');
        appId = String(selected.appId);
    }
    console.log('3 preview + grant + selected registration path OK');

    const listed = applications.find(item => String(item.appId) === appId);
    if (listed && listed.manifestDigest !== preview.manifestDigest) {
        const synced = await call(client, 'deploy_sync_application', {
            appId, expectedCommitSha: preview.commitSha, expectedManifestDigest: listed.manifestDigest,
        });
        if (String(synced.appId) !== appId || synced.manifestDigest !== preview.manifestDigest || synced.commitSha !== preview.commitSha)
            throw new Error('Application synchronization did not return the confirmed snapshot');
    }
    await call(client, 'deploy_get_environment_configuration', { appId, envName });
    const originPreview = await call(client, 'deploy_get_origin_preview', { appId, envName, targetId });
    if (!Array.isArray(originPreview.domains) || (originPreview.origin !== null && typeof originPreview.origin !== "string")) throw new Error('Deployment fixture origin preview did not pass');
    const commandId = randomUUID();
    const submitted = await call(client, 'deploy_trigger_deployment', {
        commandId, appId, envName, targetId, manifestDigest: preview.manifestDigest, expectedCommitSha: preview.commitSha,
    });
    const recovered = await call(client, 'deploy_get_deployment', { commandId });
    if (String(recovered.deploymentId) !== String(submitted.deploymentId)) throw new Error('commandId recovered a different deployment');
    await call(client, 'deploy_list_deployments', { appId, envName, targetId, limit: 20 });
    await call(client, 'deploy_get_deployment', { deploymentId: String(submitted.deploymentId) });
    await call(client, 'deploy_get_application_status', { appId, envName, targetId });
    console.log('4 asynchronous submit + commandId/deploymentId recovery + status OK');

    if (process.env.MOSAIC_TEST_DEPLOY_RUNTIME === '1') {
        for (let attempt = 0; attempt < 120; attempt++) {
            const current = await call(client, 'deploy_get_deployment', { deploymentId: String(submitted.deploymentId) });
            if (!current.isDeploying && current.attemptPhase !== 'submitting') break;
            if (attempt === 119) throw new Error('Deployment did not settle within the runtime-control polling budget');
            await new Promise(resolve => setTimeout(resolve, 5000));
        }
        for (const name of ['deploy_stop_application', 'deploy_start_application', 'deploy_restart_application']) {
            const controlled = await call(client, name, { appId, envName, targetId });
            if (controlled.accepted !== true || String(controlled.deploymentId) !== String(submitted.deploymentId)) throw new Error(`${name} returned an unexpected instance`);
        }
        console.log('5 exact-instance stop/start/restart OK');
    } else {
        console.log('5 runtime controls skipped; set MOSAIC_TEST_DEPLOY_RUNTIME=1 for the isolated fixture');
    }

    const limited = await connect(['platform:deploy:read']);
    if ((await limited.listTools()).tools.filter(tool => !setupTools.includes(tool.name)).length !== 9) throw new Error('Deployment read-only discovery is not nine tools');
    let scopeError;
    try { await limited.callTool({ name: 'deploy_trigger_deployment', arguments: { commandId: randomUUID(), appId, envName, targetId, manifestDigest: preview.manifestDigest } }); }
    catch (error) { scopeError = error; }
    if (scopeError?.data?.failureCode !== 'INSUFFICIENT_SCOPE') throw new Error('Missing deployment write scope was not rejected');
    if (await acceptance.anonymousStatus() !== 401) throw new Error('Anonymous deployment transport call was not rejected');
    console.log('6 read-only negative scope + anonymous 401 OK; no token, secret or raw result printed');
}

try {
    await main();
} catch {
    console.error('Application lifecycle MCP verification failed');
    process.exitCode = 1;
} finally {
    await Promise.allSettled(clients.map(client => client.close()));
}
