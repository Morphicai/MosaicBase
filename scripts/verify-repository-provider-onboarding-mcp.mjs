import { randomUUID } from 'node:crypto';
import { deploymentMcpAcceptance, setupTools } from './lib/deployment-mcp-acceptance.mjs';
import { safeConnectionDetailField, scanSetupReceipts } from './lib/onboarding-acceptance-receipts.mjs';

const bootstrap = 'platform:deploy:bootstrap';
const read = 'platform:deploy:read';
const expectedKinds = {
    github: ['organization'],
    gitea: ['user', 'organization'],
    gitlab: ['user', 'group', 'subgroup'],
};
const forbidden = new Set([
    'accesstoken', 'refreshtoken', 'token', 'credential', 'credentialtoken', 'credentialref', 'secretref',
    'clientsecret', 'webhooksecret', 'privatekey', 'privatekeyref', 'deploykey', 'password', 'authorization',
    'cookie', 'csrf', 'csrftoken', 'ticket', 'code', 'codeverifier', 'operatorids', 'driverconfig', 'manifestyaml',
    'stack', 'rawbody', 'rawheaders', 'failuresummary', 'webhooksecretref',
]);
const sensitive = new Set();
const clients = [];
let stage = 'protected fixture configuration';

function check(condition) {
    if (!condition) throw new Error('Acceptance assertion failed');
}

function remember(value) {
    if (typeof value === 'string' && value.length >= 8) {
        sensitive.add(value);
        sensitive.add(encodeURIComponent(value));
    }
}

function scan(value, receiptRef = false, path = [], tool = '') {
    if (typeof value === 'string') {
        for (const secret of sensitive) check(!value.includes(secret));
        if (!receiptRef) check(!/(?:onboarding\/(?:TOKEN|CREDENTIAL)|github-apps\/(?:PRIVATE|WEBHOOK|CLIENT_SECRET))_[A-F0-9]{32}/.test(value));
        check(!/[?&](?:state|code|ticket|access_token)=|\/onboarding\/enrollments\/[A-Za-z0-9_-]{40,64}/i.test(value));
    } else if (value && typeof value === 'object') {
        for (const [key, nested] of Object.entries(value)) {
            // Descriptor schemas legitimately declare these input or capability names.
            if (forbidden.has(key.replace(/[^a-z0-9]/gi, '').toLowerCase())) {
                const capabilityFlag = key === 'failureSummary' && typeof nested === 'boolean'
                    && path.length === 3 && path[0] === 'targetDrivers' && /^\d+$/.test(path[1]) && path[2] === 'capabilities';
                check(capabilityFlag || (key === 'operatorIds' && nested?.type === 'array')
                    || safeConnectionDetailField(tool, path, key, nested));
            }
            if (key === 'baseUrl') check(nested?.type === 'string' || nested?.const === 'https://github.com'
                || safeConnectionDetailField(tool, path, key, nested));
            scan(key);
            scan(nested, false, [...path, key], tool);
        }
    }
}

async function call(client, name, args = {}, { failure, enrollmentOrigin } = {}) {
    let result;
    try {
        result = await client.callTool({ name, arguments: args });
    } catch (error) {
        scan({ message: error?.message, data: error?.data });
        check(failure && error?.data?.failureCode === failure);
        return;
    }
    if (result.isError) {
        scan(result);
        check(failure && result.structuredContent?.failureCode === failure);
        return;
    }
    check(!failure && result.content?.length === 1 && result.content[0].type === 'text');
    const { content, ...envelope } = result;
    scan(envelope);
    const { text, ...block } = content[0];
    scan(block);
    const value = JSON.parse(text);
    if (value?.browserAction) {
        const { kind, url, method, expiresAt, ...extra } = value.browserAction;
        check(enrollmentOrigin && kind === 'credential-enrollment' && method === 'GET'
            && Number.isFinite(Date.parse(expiresAt)) && Object.keys(extra).length === 0);
        const location = new URL(url);
        const ticket = /^\/api\/deploy\/onboarding\/enrollments\/([A-Za-z0-9_-]{40,64})$/.exec(location.pathname)?.[1];
        check(ticket && location.origin === enrollmentOrigin && !location.username && !location.password && !location.search && !location.hash);
        remember(ticket);
        delete value.browserAction;
    } else check(!enrollmentOrigin);
    if (['deploy_get_setup', 'deploy_advance_setup'].includes(name) && value?.credentials !== undefined)
        scanSetupReceipts(value, scan);
    else scan(value, false, [], name);
    return value;
}

function assertTools(discovered, expected) {
    check(!discovered.nextCursor && discovered.tools.length === expected.length);
    const names = new Set(discovered.tools.map(tool => tool.name));
    check(names.size === expected.length && expected.every(name => names.has(name)));
}

function checkCatalog(catalog) {
    check(Number.isSafeInteger(catalog.flowVersion) && catalog.flowVersion > 0 && /^[a-f0-9]{64}$/.test(catalog.catalogRevision));
    check(catalog.providers.length === Object.keys(expectedKinds).length);
    for (const [kind, kinds] of Object.entries(expectedKinds)) {
        const entry = catalog.providers.find(row => row.kind === kind);
        check(entry?.strategy === (kind === 'github' ? 'github-app-manifest' : 'access-token'));
        check(entry.optionsSchema.additionalProperties === false && entry.optionsSchema.properties.options.additionalProperties === false);
        check(entry.capabilities.namespaceKinds.length === kinds.length && kinds.every(value => entry.capabilities.namespaceKinds.includes(value)));
    }
    check(catalog.targetDrivers.length === 1);
    const [target] = catalog.targetDrivers;
    check(target.driverKey === 'coolify-api' && target.strategy === 'access-token' && target.exposure === 'production'
        && target.optionsSchema.additionalProperties === false && target.optionsSchema.properties.options.additionalProperties === false);
}

async function verifyEmpty(bootstrapClient, readClient, secondClient, catalog, options, adminOrigin, inputCanary) {
    stage = 'empty instance';
    check((await call(bootstrapClient, 'deploy_list_repository_connections')).length === 0);
    check((await call(readClient, 'deploy_list_targets')).length === 0);
    check((await call(readClient, 'deploy_list_repositories')).length === 0);
    stage = 'closed Target input and command recovery';
    const { flowVersion, catalogRevision } = catalog;
    const resource = { driverKey: 'coolify-api', strategy: 'access-token', options };
    const start = { commandId: randomUUID(), flowVersion, catalogRevision, resource };
    await call(bootstrapClient, 'deploy_start_setup', {
        ...start, resource: { ...resource, options: { ...options, token: inputCanary } },
    }, { failure: 'SETUP_INPUT_INVALID' });
    const flow = await call(bootstrapClient, 'deploy_start_setup', start);
    check(flow.state === 'STARTED' && flow.revision === 0 && flow.targetId === null && flow.driverKey === resource.driverKey);
    const { flowId } = flow;
    check((await call(bootstrapClient, 'deploy_start_setup', start)).flowId === flowId);
    check((await call(bootstrapClient, 'deploy_get_setup', { commandId: start.commandId })).flowId === flowId);
    await call(secondClient, 'deploy_get_setup', { flowId }, { failure: 'SETUP_FLOW_NOT_FOUND' });
    await call(secondClient, 'deploy_get_setup', { commandId: start.commandId }, { failure: 'SETUP_FLOW_NOT_FOUND' });
    await call(bootstrapClient, 'deploy_start_setup', {
        ...start, catalogRevision: catalogRevision === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64),
    }, { failure: 'SETUP_COMMAND_REUSED' });

    const advance = { flowId, commandId: randomUUID(), expectedRevision: flow.revision, action: 'external-authorization' };
    const enrollment = { enrollmentOrigin: adminOrigin };
    const pending = await call(bootstrapClient, 'deploy_advance_setup', advance, enrollment);
    check(pending.state === 'WAITING_EXTERNAL_AUTHORIZATION' && pending.revision === 1 && pending.targetId === null);
    for (const recovered of [
        await call(bootstrapClient, 'deploy_advance_setup', advance, enrollment),
        await call(bootstrapClient, 'deploy_get_setup', { commandId: advance.commandId }, enrollment),
    ]) check(recovered.flowId === flowId && recovered.revision === pending.revision && recovered.state === pending.state);
}

async function verifyFixtures(client, fixtures, bind) {
    stage = 'three Provider namespace and repository fixtures';
    const connections = await call(client, 'deploy_list_repository_connections');
    for (const fixture of fixtures) {
        const { provider, kind, connectionId, namespaceId, remoteId, namespacePage, repositoryPage } = fixture;
        const connection = connections.find(row => row.connectionId === connectionId);
        check(connection?.state === 'READY' && connection.provider === provider);
        const namespaces = await call(client, 'deploy_list_repository_namespaces', { connectionId, page: namespacePage });
        check(namespaces.items.length <= 20 && namespaces.items.some(row =>
            row.id === namespaceId && row.kind === kind && row.instanceId === connection.instanceId));
        const page = await call(client, 'deploy_discover_repositories', { connectionId, namespaceId, page: repositoryPage });
        check(page.items.length <= 50 && page.items.every(row => row.connectionId === connectionId
            && row.namespaceId === namespaceId && row.instanceId === connection.instanceId && row.provider === provider));
        check(page.items.some(row => row.remoteId === remoteId));
        if (bind) {
            const args = { commandId: randomUUID(), connectionId, remoteId, expectedNamespaceId: namespaceId };
            const receipt = await call(client, 'deploy_bind_repository', args);
            check(receipt.state === 'created' && receipt.repositoryId && receipt.namespaceId === namespaceId && receipt.remoteId === remoteId);
            const recovered = await call(client, 'deploy_get_setup', { commandId: args.commandId });
            check(recovered.repositoryId === receipt.repositoryId && recovered.receiptId === receipt.receiptId);
            // Ready connections and bound repositories are managed after setup with their own command records.
            const detail = await call(client, 'deploy_get_repository_connection', { connectionId });
            check(detail.state === 'READY' && detail.repositoryCount >= 1 && Array.isArray(detail.namespaces)
                && !/credentialRef|tokenHash|secretRef/.test(JSON.stringify(detail)));
            const managed = { commandId: randomUUID(), repositoryId: receipt.repositoryId, action: 'update', input: { description: 'Mosaic acceptance fixture' } };
            const updated = await call(client, 'deploy_manage_repository', managed);
            check(updated.replayed === false && updated.repository?.description === 'Mosaic acceptance fixture');
            const replayed = await call(client, 'deploy_manage_repository', managed);
            check(replayed.replayed === true && replayed.repository?.description === 'Mosaic acceptance fixture');
            await call(client, 'deploy_manage_repository', { ...managed, action: 'refresh' }, { failure: 'SETUP_COMMAND_REUSED' });
            if (provider !== 'github') await call(client, 'deploy_manage_repository_connection', { commandId: randomUUID(), connectionId, action: 'archive' },
                { failure: 'REPOSITORY_ACTION_NOT_APPLICABLE' });
        }
    }
}

function readConfiguration() {
    const env = process.env;
    const mode = env.MOSAIC_TEST_ONBOARDING_MODE;
    const { MOSAIC_TEST_BASE_URL: portal, MOSAIC_TEST_ADMIN_URL: admin, MOSAIC_TEST_PASSWORD: password,
        MOSAIC_TEST_ACCOUNT: account = 'admin', MOSAIC_TEST_DEPLOY_SECRET_CANARY: canary } = env;
    check(portal && admin && password?.length >= 8 && canary?.length >= 8 && ['empty', 'fixtures'].includes(mode));
    remember(canary);
    if (mode === 'empty') {
        const { name, baseUrl, projectUuid, serverUuid, cloudConfirmed } = JSON.parse(env.MOSAIC_TEST_ONBOARDING_TARGET_OPTIONS);
        check(typeof name === 'string' && typeof baseUrl === 'string' && typeof projectUuid === 'string'
            && typeof serverUuid === 'string' && typeof cloudConfirmed === 'boolean');
        return { mode, portal, admin, account, password, options: { name, baseUrl, projectUuid, serverUuid, cloudConfirmed } };
    }
    const rows = JSON.parse(env.MOSAIC_TEST_ONBOARDING_FIXTURES);
    const requiredKinds = Object.entries(expectedKinds).flatMap(([provider, kinds]) => kinds.map(kind => `${provider}/${kind}`));
    const page = value => Number.isSafeInteger(value) && value >= 1 && value <= 1000;
    check(Array.isArray(rows) && rows.length === requiredKinds.length
        && requiredKinds.every(key => rows.some(row => `${row.provider}/${row.kind}` === key))
        && rows.every(row => typeof row.connectionId === 'string' && /^[a-f0-9-]{36}$/.test(row.connectionId)
            && typeof row.namespaceId === 'string' && /^[0-9A-Za-z_.:-]{1,64}$/.test(row.namespaceId)
            && typeof row.remoteId === 'string' && /^[1-9][0-9]{0,19}$/.test(row.remoteId)
            && page(row.namespacePage) && page(row.repositoryPage)));
    return { mode, portal, admin, account, password, fixtures: rows, bind: env.MOSAIC_TEST_ONBOARDING_BIND === '1' };
}

async function main() {
    const config = readConfiguration();
    const acceptance = deploymentMcpAcceptance({ ...config, clientName: 'mosaic-onboarding-acceptance', remember });
    stage = 'official OAuth DCR, PKCE and Consent';
    await acceptance.login();
    const connect = async scope => {
        const client = await acceptance.connect([scope]);
        clients.push(client);
        return client;
    };
    const client = await connect(bootstrap);
    const readClient = await connect(read);
    stage = 'tool boundaries and setup catalog';
    const tools = await client.listTools();
    scan(tools);
    assertTools(tools, setupTools);
    check(await acceptance.anonymousStatus() === 401);
    await call(readClient, 'deploy_start_setup', {}, { failure: 'INSUFFICIENT_SCOPE' });
    await call(readClient, 'deploy_bind_repository', {}, { failure: 'INSUFFICIENT_SCOPE' });
    await call(readClient, 'deploy_manage_repository', {}, { failure: 'INSUFFICIENT_SCOPE' });
    await call(readClient, 'deploy_manage_repository_connection', {}, { failure: 'INSUFFICIENT_SCOPE' });
    await call(client, 'deploy_trigger_deployment', {}, { failure: 'INSUFFICIENT_SCOPE' });
    await call(client, 'deploy_coolify_proxy', {}, { failure: 'MCP_TOOL_NOT_FOUND' });
    const catalog = await call(client, 'deploy_get_setup_catalog');
    checkCatalog(catalog);
    if (config.mode === 'empty') {
        const second = await connect(bootstrap);
        const inputCanary = randomUUID();
        remember(inputCanary);
        await verifyEmpty(client, readClient, second, catalog, config.options, new URL(config.admin).origin, inputCanary);
    } else await verifyFixtures(client, config.fixtures, config.bind);
    console.log('Repository Provider onboarding MCP checks passed for the selected fixture mode');
}

try {
    await main();
} catch {
    // SDK and HTTP exceptions may contain raw bodies, URLs or credentials.
    console.error(`Repository Provider onboarding MCP verification failed during ${stage}`);
    process.exitCode = 1;
} finally {
    await Promise.allSettled(clients.map(client => client.close()));
}
