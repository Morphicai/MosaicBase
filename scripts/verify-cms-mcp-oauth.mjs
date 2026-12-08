import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const require = createRequire(new URL('../packages/core/package.json', import.meta.url));
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { auth } = require('@modelcontextprotocol/sdk/client/auth.js');

const portal = (process.env.MOSAIC_TEST_BASE_URL || 'http://127.0.0.1:18386').replace(/\/$/, '');
const admin = (process.env.MOSAIC_TEST_ADMIN_URL || 'http://127.0.0.1:18390').replace(/\/$/, '');
const password = process.env.MOSAIC_TEST_PASSWORD;
if (!password) throw new Error('Set MOSAIC_TEST_PASSWORD for the disposable acceptance administrator');
const account = process.env.MOSAIC_TEST_ACCOUNT || 'admin';
const scopes = ['platform:content:read', 'platform:content:write', 'platform:content-model:define', 'platform:content-model:activate', 'platform:site:read', 'platform:site:write'];
const callback = 'http://127.0.0.1:19090/callback';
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

function browserCodeUrl(location) {
    return new URL(location, portal).toString();
}

async function browserAuthorize(authorizationUrl) {
    let response = await request(authorizationUrl);
    if (response.status !== 303) throw new Error(`authorize expected 303, got ${response.status}`);
    const interaction = browserCodeUrl(response.headers.get('location'));
    response = await request(interaction);
    let consentInteraction;
    if (response.status === 200) {
        consentInteraction = interaction;
    } else {
        if (response.status !== 303) throw new Error(`interaction expected Admin handoff, got ${response.status}`);
        const adminHandoff = new URL(response.headers.get('location'), admin);
        response = await request(adminHandoff, {}, true);
        if (response.status !== 303) throw new Error(`Admin handoff expected 303, got ${response.status}`);
        response = await request(browserCodeUrl(response.headers.get('location')));
        if (response.status !== 303) throw new Error(`consent interaction expected 303, got ${response.status}`);
        consentInteraction = browserCodeUrl(response.headers.get('location'));
    }
    response = await request(consentInteraction);
    if (response.status !== 200) throw new Error(`consent page expected 200, got ${response.status}`);
    const html = await response.text();
    if (!html.includes(callback) || !html.includes('client_id') && !html.includes('Client ID')) throw new Error('Consent client/redirect details missing');
    response = await request(`${consentInteraction}/consent`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'decision=accept',
    });
    if (response.status !== 303) throw new Error(`consent submit expected 303, got ${response.status}`);
    response = await request(browserCodeUrl(response.headers.get('location')));
    if (response.status !== 303) throw new Error(`client callback expected 303, got ${response.status}`);
    const target = new URL(response.headers.get('location'));
    const code = target.searchParams.get('code');
    if (!code || target.searchParams.get('state') !== 'sdk-closure-state') throw new Error('Invalid OAuth callback');
    return code;
}

class AcceptanceOAuthProvider {
    constructor(scope) {
        this.scope = scope;
        this.redirectUrl = callback;
        this.clientMetadata = {
            client_name: `official-sdk-${scope.includes('write') ? 'full' : 'read'}-${Date.now()}`,
            redirect_uris: [callback], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
            token_endpoint_auth_method: 'none', scope: scope.join(' '),
        };
    }
    state() { return 'sdk-closure-state'; }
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
    const first = await auth(provider, { serverUrl, scope: provider.scope.join(' ') });
    if (first !== 'REDIRECT') throw new Error(`Expected browser redirect, got ${first}`);
    const second = await auth(provider, { serverUrl, authorizationCode: provider.authorizationCode, scope: provider.scope.join(' ') });
    if (second !== 'AUTHORIZED' || !provider.oauthTokens?.access_token) throw new Error('SDK token exchange failed');
    const transport = new StreamableHTTPClientTransport(new URL(serverUrl), { authProvider: provider, scope: provider.scope.join(' ') });
    const client = new Client({ name: 'mosaic-official-acceptance', version: '1.0.0' });
    await client.connect(transport);
    return { client, transport };
}

async function call(client, name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw new Error(`${name}: ${JSON.stringify(result)}`);
    return JSON.parse(result.content[0].text);
}

async function tokenRequest(parameters) {
    const response = await request(`${portal}/oauth/token`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(parameters).toString(),
    });
    return { status: response.status, body: await response.json() };
}

const modelKey = `mcp-sdk-articles-${Date.now()}`;
const definition = {
    kind: 'multiple', modelKey, label: { 'zh-CN': 'SDK 文章', 'en-US': 'SDK Articles' },
    menu: { group: 'general', groupLabel: {}, order: 100, showInSidebar: true }, listColumns: ['title'],
    fields: [{ key: 'title', type: 'text', label: { 'zh-CN': '标题', 'en-US': 'Title' }, localized: true, required: true, public: true }],
};

async function main() {
    await loginAdmin();
    const provider = new AcceptanceOAuthProvider(scopes);
    const { client } = await connectProvider(provider);
    const discovered = await client.listTools();
    if (discovered.tools.length !== 14) throw new Error(`Expected 14 tools, got ${discovered.tools.length}`);
    console.log('1 official SDK OAuth + initialize + 14 tools OK');

    await call(client, 'cms_list_models');
    const created = await call(client, 'cms_create_model', definition);
    await call(client, 'cms_get_model', { modelKey });
    const replaced = await call(client, 'cms_replace_candidate', {
        modelKey, expectedCandidateRevision: created.candidateRevision,
        definition: {
            ...definition,
            fields: [...definition.fields, { key: 'body', type: 'textarea', label: { 'zh-CN': '正文', 'en-US': 'Body' }, localized: true, required: false, public: true }],
        },
    });
    const active = await call(client, 'cms_activate_model', { modelKey, expectedCandidateRevision: replaced.candidateRevision });
    console.log('2 list/create/get/replace/activate model OK');

    const values = key => ({
        shared: {},
        localized: {
            'zh-CN': { title: `正式文章 ${key}`, body: 'OAuth + MCP SDK 正文' },
            'en-US': { title: `Official article ${key}`, body: 'OAuth + MCP SDK body' },
        },
    });
    const first = await call(client, 'cms_create_record', { modelKey, recordKey: 'first', values: values(1), expectedDefinitionRevision: active.definitionRevision });
    const second = await call(client, 'cms_create_record', { modelKey, recordKey: 'second', values: values(2), expectedDefinitionRevision: active.definitionRevision });
    await call(client, 'cms_get_record', { modelKey, recordKey: 'first' });
    const updated = await call(client, 'cms_update_record', {
        modelKey, recordKey: 'first', values: values('updated'), expectedRevision: first.record.revision, expectedDefinitionRevision: active.definitionRevision,
    });
    await call(client, 'cms_set_record_visibility', { modelKey, recordKey: 'first', visible: true, expectedRevision: updated.record.revision });
    await call(client, 'cms_set_record_visibility', { modelKey, recordKey: 'second', visible: true, expectedRevision: second.record.revision });
    console.log('3 create/get/update/visibility records OK');

    const page1 = await call(client, 'cms_list_records', { modelKey, limit: 1, state: 'visible' });
    if (page1.items.length !== 1 || !page1.nextCursor) throw new Error('Missing opaque nextCursor');
    const page2 = await call(client, 'cms_list_records', { modelKey, limit: 1, state: 'visible', cursor: page1.nextCursor });
    if (page2.items.length !== 1 || page2.items[0].recordKey === page1.items[0].recordKey) throw new Error('Cursor page 2 mismatch');
    const archived = await call(client, 'cms_delete_record', { modelKey, recordKey: 'second', expectedRevision: second.record.revision + 1 });
    if (!archived.record.archived) throw new Error('Record was not archived');
    const archivedList = await call(client, 'cms_list_records', { modelKey, state: 'archived', limit: 10 });
    if (!archivedList.items.some(item => item.recordKey === 'second')) throw new Error('Archived record missing from archived state');
    console.log('4 cursor/state/archive OK — all record tools called');

    const conflict = await client.callTool({ name: 'cms_update_record', arguments: {
        modelKey, recordKey: 'first', values: values('conflict'), expectedRevision: 0, expectedDefinitionRevision: active.definitionRevision,
    } });
    if (!conflict.isError || conflict.structuredContent?.failureCode !== 'CONTENT_REVISION_CONFLICT') throw new Error(`Revision conflict contract missing: ${JSON.stringify(conflict)}`);
    await call(client, 'cms_deactivate_model', { modelKey });
    console.log('5 stable business error + deactivate OK — custom model tools called');

    const guidance = await call(client, 'cms_get_guidance');
    if (!guidance.skill?.uri || !guidance.skill.revision) throw new Error('Agent guidance has no Skill revision');
    const resources = await client.listResources();
    const skillResource = resources.resources.find(item => item.uri === guidance.skill.uri);
    if (!skillResource || skillResource.mimeType !== 'text/markdown') throw new Error('CMS Skill resource missing');
    const skill = await client.readResource({ uri: guidance.skill.uri });
    if (!skill.contents[0].text.includes('cms_execute_record_action') || skill.contents[0]._meta.revision !== guidance.skill.revision) throw new Error('Skill revision/content mismatch');
    console.log('6 Agent guidance + read-only Skill Resource OK');

    const providerModels = await call(client, 'cms_list_models');
    for (const key of ['builtin.blog.category', 'builtin.blog.article', 'builtin.site.config']) {
        if (!providerModels.some(item => item.modelKey === key)) throw new Error(`Built-in provider missing: ${key}`);
    }
    const articleDescriptor = await call(client, 'cms_get_model', { modelKey: 'builtin.blog.article' });
    if (!articleDescriptor.createInputSchema || !articleDescriptor.actions.publish) throw new Error('Built-in article guidance schema missing');
    const categoryPage = await call(client, 'cms_list_records', { modelKey: 'builtin.blog.category', state: 'all', limit: 50 });
    const categoryId = categoryPage.items[0]?.native.id;
    if (!Number.isSafeInteger(categoryId)) throw new Error('No real built-in category available');
    console.log('7 built-in provider discovery + category read OK');

    const translationGroup = randomUUID();
    const builtInSlug = `mcp-built-in-${Date.now()}`;
    const createInput = language => ({
        commandId: randomUUID(), title: language === 'zh-CN' ? 'MCP 内置文章' : 'MCP built-in article',
        content: language === 'zh-CN' ? '<p>通过通用 MCP 创建</p>' : '<p>Created through generic MCP</p>',
        categoryId, language, translationGroup, slug: builtInSlug,
        summary: language === 'zh-CN' ? '初始摘要' : 'Initial summary',
    });
    const zh = await call(client, 'cms_create_record', { modelKey: 'builtin.blog.article', input: createInput('zh-CN') });
    const en = await call(client, 'cms_create_record', { modelKey: 'builtin.blog.article', input: createInput('en-US') });
    const revised = await call(client, 'cms_update_record', { modelKey: 'builtin.blog.article', recordKey: zh.recordKey, input: {
        commandId: randomUUID(), expectedRevision: zh.revision, summary: '通过通用 input 修订',
    } });
    for (const record of [revised, en]) {
        await call(client, 'cms_execute_record_action', { modelKey: 'builtin.blog.article', recordKey: record.recordKey, action: 'publish', input: {
            commandId: randomUUID(), expectedRevision: record.revision, versionId: record.native.versionId,
        } });
    }
    for (const language of ['zh-CN', 'en-US']) {
        const publicArticles = await (await request(`${portal}/api/public/articles?language=${language}`)).json();
        if (!publicArticles.data?.items?.some(item => item.slug === builtInSlug)) throw new Error(`Published built-in article missing: ${language}`);
    }
    console.log('8 generic native create/update/publish + public bilingual read OK');

    const siteBefore = await call(client, 'cms_get_record', { modelKey: 'builtin.site.config', recordKey: '_singleton' });
    const siteConfig = JSON.parse(JSON.stringify(siteBefore.native.config));
    const defaultLanguage = siteConfig.defaultLanguage;
    siteConfig.copy[defaultLanguage].description = `MCP site acceptance ${Date.now()}`;
    const siteInput = {
        config: siteConfig, expectedRevision: siteBefore.revision,
        ...(siteBefore.native.presentationRevision !== undefined ? { expectedPresentationRevision: siteBefore.native.presentationRevision } : {}),
        ...(siteBefore.native.policyRevision !== undefined ? { expectedPolicyRevision: siteBefore.native.policyRevision } : {}),
    };
    const siteAfter = await call(client, 'cms_update_record', { modelKey: 'builtin.site.config', recordKey: '_singleton', input: siteInput });
    const publicSite = await (await request(`${portal}/api/public/site?language=${defaultLanguage}`)).json();
    if (publicSite.data?.description !== siteConfig.copy[defaultLanguage].description) throw new Error('Public site configuration did not update');
    if (siteAfter.revision === siteBefore.revision) throw new Error('Site revision did not advance');
    console.log('9 generic site singleton update + public read OK');

    const limitedProvider = new AcceptanceOAuthProvider(['platform:content:read']);
    const limited = await connectProvider(limitedProvider);
    if ((await limited.client.listTools()).tools.length !== 5) throw new Error('Read-only tool filtering failed');
    let scopeError;
    try { await limited.client.callTool({ name: 'cms_create_record', arguments: {} }); }
    catch (error) { scopeError = error; }
    if (scopeError?.data?.failureCode !== 'INSUFFICIENT_SCOPE') throw new Error(`Missing scope error: ${scopeError}`);
    let siteScopeError;
    try { await limited.client.callTool({ name: 'cms_get_record', arguments: { modelKey: 'builtin.site.config', recordKey: '_singleton' } }); }
    catch (error) { siteScopeError = error; }
    if (siteScopeError?.data?.failureCode !== 'INSUFFICIENT_SCOPE') throw new Error(`Missing site scope rejection: ${siteScopeError}`);
    const adminToken = adminCookie.split(';').find(value => value.trim().startsWith('mosaic_admin_session='))?.split('=')[1];
    if (!adminToken) throw new Error('Admin token unavailable for client revocation');
    const revoked = await request(`${portal}/oauth/clients/${limitedProvider.clientInfo.client_id}/revoke`, {
        method: 'POST', headers: { authorization: `Bearer ${decodeURIComponent(adminToken)}` },
    });
    if (revoked.status !== 200 && revoked.status !== 201) throw new Error(`Client revocation failed: ${revoked.status} ${await revoked.text()}`);
    const afterRevoke = await request(`${portal}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${limitedProvider.oauthTokens.access_token}` } });
    if (afterRevoke.status !== 401) throw new Error(`Revoked client access returned ${afterRevoke.status}`);
    await limited.client.close();
    console.log('6 scope enforcement + super-admin client revocation OK');

    const oldRefresh = provider.oauthTokens.refresh_token;
    const rotated = await auth(provider, { serverUrl: `${portal}/mcp`, scope: provider.scope.join(' ') });
    if (rotated !== 'AUTHORIZED') throw new Error('SDK refresh failed');
    const replay = await tokenRequest({ grant_type: 'refresh_token', refresh_token: oldRefresh, client_id: provider.clientInfo.client_id });
    if (replay.status !== 400 || replay.body.error !== 'invalid_grant') throw new Error(`Refresh replay failed: ${JSON.stringify(replay)}`);
    const rejected = await request(`${portal}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${provider.oauthTokens.access_token}` } });
    if (rejected.status !== 401) throw new Error(`Replay-revoked access returned ${rejected.status}`);
    await client.close();
    console.log('7 SDK refresh + replay grant revocation OK');
}

await main();
