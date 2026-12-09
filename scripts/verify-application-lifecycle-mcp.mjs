import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const require = createRequire(new URL('../packages/core/package.json', import.meta.url));
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { auth } = require('@modelcontextprotocol/sdk/client/auth.js');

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
const callback = 'http://127.0.0.1:19091/callback';
const scopes = ['platform:deploy:read', 'platform:deploy:write'];
const secretCanary = process.env.MOSAIC_TEST_DEPLOY_SECRET_CANARY || '';
const forbiddenKeys = new Set(['manifestYaml', 'envOverrides', 'credentialRef', 'driverConfig', 'repoRef', 'privateKey', 'privateKeyRef', 'publicKey', 'supplierAppId', 'supplierDeploymentRef', 'failureSummary', 'stateRaw']);
let adminCookie = '';
const protocolCookies = new Map();

async function request(url, init = {}, withAdminCookie = false) {
    const headers = new Headers(init.headers);
    const cookies = [withAdminCookie && adminCookie, ...[...protocolCookies].map(([key, value]) => `${key}=${value}`)].filter(Boolean);
    if (cookies.length) headers.set('cookie', cookies.join('; '));
    const response = await fetch(url, { ...init, headers, redirect: 'manual' });
    for (const value of response.headers.getSetCookie()) {
        const [pair] = value.split(';');
        const index = pair.indexOf('=');
        protocolCookies.set(pair.slice(0, index), pair.slice(index + 1));
    }
    return response;
}

async function loginAdmin() {
    const response = await request(`${admin}/api/session`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin: admin },
        body: JSON.stringify({ account, password }),
    });
    const body = await response.json();
    if (!response.ok || !body.ok) throw new Error(`Admin login failed: ${response.status}`);
    adminCookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    if (!adminCookie.includes('mosaic_admin_session=')) throw new Error('Admin session cookie missing');
}

async function browserAuthorize(authorizationUrl) {
    let response = await request(authorizationUrl);
    if (response.status !== 303) throw new Error(`authorize expected 303, got ${response.status}`);
    const interaction = new URL(response.headers.get('location'), portal).toString();
    response = await request(interaction);
    let consentInteraction;
    if (response.status === 200) {
        consentInteraction = interaction;
    } else {
        if (response.status !== 303) throw new Error(`interaction expected Admin handoff, got ${response.status}`);
        response = await request(new URL(response.headers.get('location'), admin), {}, true);
        if (response.status !== 303) throw new Error(`Admin handoff expected 303, got ${response.status}`);
        response = await request(new URL(response.headers.get('location'), portal));
        if (response.status !== 303) throw new Error(`consent interaction expected 303, got ${response.status}`);
        consentInteraction = new URL(response.headers.get('location'), portal).toString();
    }
    response = await request(consentInteraction);
    if (response.status !== 200) throw new Error(`consent page expected 200, got ${response.status}`);
    const html = await response.text();
    if (!html.includes(callback) || !html.includes(scopes[0]) || !html.includes(scopes[1])) throw new Error('Deployment Consent details missing');
    response = await request(`${consentInteraction}/consent`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'decision=accept',
    });
    if (response.status !== 303) throw new Error(`consent submit expected 303, got ${response.status}`);
    response = await request(new URL(response.headers.get('location'), portal));
    if (response.status !== 303) throw new Error(`client callback expected 303, got ${response.status}`);
    const target = new URL(response.headers.get('location'));
    const code = target.searchParams.get('code');
    if (!code || target.searchParams.get('state') !== 'deploy-sdk-state') throw new Error('Invalid OAuth callback');
    return code;
}

class DeploymentOAuthProvider {
    constructor(requestedScopes) {
        this.scope = requestedScopes;
        this.redirectUrl = callback;
        this.clientMetadata = {
            client_name: `deploy-sdk-${requestedScopes.includes('platform:deploy:write') ? 'write' : 'read'}-${Date.now()}`,
            redirect_uris: [callback], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
            token_endpoint_auth_method: 'none', scope: requestedScopes.join(' '),
        };
    }
    state() { return 'deploy-sdk-state'; }
    clientInformation() { return this.clientInfo; }
    saveClientInformation(value) { this.clientInfo = value; }
    tokens() { return this.oauthTokens; }
    saveTokens(value) { this.oauthTokens = value; }
    saveCodeVerifier(value) { this.verifier = value; }
    codeVerifier() { return this.verifier; }
    async redirectToAuthorization(url) { this.authorizationCode = await browserAuthorize(String(url)); }
    prepareTokenRequest() {
        return new URLSearchParams({ grant_type: 'authorization_code', code: this.authorizationCode, code_verifier: this.verifier, redirect_uri: this.redirectUrl });
    }
}

async function connectProvider(provider) {
    const serverUrl = `${portal}/mcp`;
    if (await auth(provider, { serverUrl, scope: provider.scope.join(' ') }) !== 'REDIRECT') throw new Error('Expected OAuth browser redirect');
    if (await auth(provider, { serverUrl, authorizationCode: provider.authorizationCode, scope: provider.scope.join(' ') }) !== 'AUTHORIZED') throw new Error('SDK token exchange failed');
    const transport = new StreamableHTTPClientTransport(new URL(serverUrl), { authProvider: provider, scope: provider.scope.join(' ') });
    const client = new Client({ name: 'mosaic-deployment-acceptance', version: '1.0.0' });
    await client.connect(transport);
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
    await loginAdmin();
    const provider = new DeploymentOAuthProvider(scopes);
    const client = await connectProvider(provider);
    const discovered = await client.listTools();
    if (discovered.tools.length !== 14 || discovered.tools.some(tool => !tool.name.startsWith('deploy_'))) throw new Error('Expected exactly 14 deployment tools');
    console.log('1 discovery + DCR + PKCE + Consent + 14 deployment tools OK');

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

    const commandId = randomUUID();
    const submitted = await call(client, 'deploy_trigger_deployment', {
        commandId, appId, envName, targetId, manifestDigest: preview.manifestDigest,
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

    const limited = await connectProvider(new DeploymentOAuthProvider(['platform:deploy:read']));
    if ((await limited.listTools()).tools.length !== 7) throw new Error('Deployment read-only discovery is not seven tools');
    let scopeError;
    try { await limited.callTool({ name: 'deploy_trigger_deployment', arguments: { commandId: randomUUID(), appId, envName, targetId, manifestDigest: preview.manifestDigest } }); }
    catch (error) { scopeError = error; }
    if (scopeError?.data?.failureCode !== 'INSUFFICIENT_SCOPE') throw new Error('Missing deployment write scope was not rejected');
    const anonymous = await request(`${portal}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' });
    if (anonymous.status !== 401) throw new Error('Anonymous deployment transport call was not rejected');
    console.log('6 read-only negative scope + anonymous 401 OK; no token, secret or raw result printed');
}

main().catch(error => {
    console.error(`Application lifecycle MCP verification failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
});
