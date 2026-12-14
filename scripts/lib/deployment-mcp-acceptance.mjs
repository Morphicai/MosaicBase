import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { auth } = require('@modelcontextprotocol/sdk/client/auth.js');

export const setupTools = [
    'deploy_get_setup_catalog', 'deploy_start_setup', 'deploy_get_setup', 'deploy_advance_setup',
    'deploy_list_repository_connections', 'deploy_list_repository_namespaces', 'deploy_discover_repositories',
    'deploy_bind_repository', 'deploy_get_repository_connection', 'deploy_manage_repository_connection', 'deploy_manage_repository',
];

function serviceOrigin(value) {
    const url = URL.parse(value);
    const loopback = url?.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
    if (url && !url.username && !url.password && url.href === url.origin + '/' && (url.protocol === 'https:' || loopback))
        return url.origin;
    throw new Error('Expected an HTTPS service origin or a loopback fixture origin');
}

export function deploymentMcpAcceptance({ portal, admin, account, password, clientName, remember = () => {}, consent = null }) {
    const siteOrigin = serviceOrigin(portal);
    const adminOrigin = serviceOrigin(admin);
    const serverUrl = new URL('/mcp', siteOrigin);
    const callback = 'http://127.0.0.1:19091/callback';
    let adminSession;

    function destination(value, origin) {
        if (!value) throw new Error('Missing OAuth redirect');
        const url = new URL(value, origin);
        if (url.origin !== origin || url.username || url.password) throw new Error('Unexpected OAuth endpoint origin');
        return url;
    }

    /** The site may hand the browser to Admin for authentication; nowhere else is allowed. */
    function browserTarget(value, origin) {
        if (!value) throw new Error('Missing OAuth redirect');
        const url = new URL(value, origin);
        if (![siteOrigin, adminOrigin].includes(url.origin) || url.username || url.password) throw new Error('Unexpected OAuth endpoint origin');
        return url;
    }

    async function request(value, origin, init = {}) {
        return fetch(destination(value, origin), { ...init, redirect: 'manual', signal: init.signal ?? AbortSignal.timeout(30_000) });
    }
    const sdkFetch = (url, init) => request(url, siteOrigin, init);

    async function login() {
        remember(password);
        const response = await request('/api/session', adminOrigin, {
            method: 'POST', headers: { 'content-type': 'application/json', origin: adminOrigin },
            body: JSON.stringify({ account, password }),
        });
        if (!response.ok || !(await response.json()).ok) throw new Error('Fixture Admin login failed');
        adminSession = response.headers.getSetCookie().map(value => value.split(';')[0]).find(pair => pair.startsWith('mosaic_admin_session='));
        if (!adminSession) throw new Error('Missing fixture Admin session');
        remember(adminSession.slice(adminSession.indexOf('=') + 1));
    }

    async function connect(scopes) {
        const state = randomUUID();
        const cookies = new Map();
        const interactionRequest = async (value, init = {}) => {
            const headers = new Headers(init.headers);
            if (cookies.size) headers.set('cookie', [...cookies.values()].join('; '));
            const target = browserTarget(value, siteOrigin);
            const response = await fetch(target, { ...init, headers, redirect: 'manual', signal: init.signal ?? AbortSignal.timeout(30_000) });
            for (const cookie of response.headers.getSetCookie()) {
                const pair = cookie.split(';')[0];
                const separator = pair.indexOf('=');
                cookies.set(pair.slice(0, separator), pair);
                remember(pair.slice(separator + 1));
            }
            return response;
        };
        const redirect = response => {
            if (response.status !== 303) throw new Error('Expected OAuth redirect, got ' + response.status + ' at ' + response.headers.get('location'));
            return response.headers.get('location');
        };
        const provider = {
            redirectUrl: callback,
            clientMetadata: {
                client_name: `${clientName}-${randomUUID()}`,
                redirect_uris: [callback], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
                token_endpoint_auth_method: 'none', scope: scopes.join(' '),
            },
            state: () => state,
            clientInformation() { return this.clientInfo; },
            saveClientInformation(value) { this.clientInfo = value; remember(value.client_secret); },
            tokens() { return this.oauthTokens; },
            saveTokens(value) { this.oauthTokens = value; remember(value.access_token); remember(value.refresh_token); },
            codeVerifier() { return this.verifier; },
            saveCodeVerifier(value) { this.verifier = value; remember(value); },
            async redirectToAuthorization(url) {
                // The authorize endpoint may hand the browser to Admin for authentication; from there
                // every redirect must stay on the Admin origin until Core resumes the interaction.
                const entry = new URL(redirect(await interactionRequest(url)), siteOrigin);
                if (entry.origin !== siteOrigin && entry.origin !== adminOrigin) throw new Error('Unexpected OAuth endpoint origin');
                let interaction = entry;
                let response = await interactionRequest(interaction);
                if (response.status !== 200) {
                    // Admin resumes a Core interaction with the browser session. Without a session it
                    // redirects to its own login page (?oauth=<uid>); both forms only carry the uid.
                    const handoffUrl = destination(redirect(response), adminOrigin);
                    const carriesUid = handoffUrl.pathname === interaction.pathname && !handoffUrl.search && !handoffUrl.hash;
                    const loginHandoff = handoffUrl.pathname === '/login'
                        && [...handoffUrl.searchParams.keys()].every(key => key === 'oauth')
                        && handoffUrl.searchParams.get('oauth') === interaction.pathname.split('/').pop() && !handoffUrl.hash;
                    if (!carriesUid && !loginHandoff) throw new Error('Unexpected Admin OAuth handoff');
                    const handoff = await request(loginHandoff ? new URL(interaction.pathname, adminOrigin) : handoffUrl, adminOrigin, {
                        headers: { cookie: [adminSession, ...cookies.values()].join('; ') },
                    });
                    // Admin answers with a redirect back to the OAuth issuer (the site origin).
                    const resumed = new URL(redirect(handoff), adminOrigin);
                    if (resumed.origin !== siteOrigin || !resumed.pathname.startsWith('/oauth/'))
                        throw new Error('Unexpected OAuth resume origin: ' + resumed.origin + resumed.pathname);
                    interaction = resumed;
                    response = await interactionRequest(interaction);
                    // Resuming the authorization may itself redirect to the consent interaction.
                    for (let hop = 0; response.status === 303 && hop < 2; hop++) {
                        interaction = new URL(redirect(response), siteOrigin);
                        response = await interactionRequest(interaction);
                    }
                }
                if (response.status !== 200) throw new Error('OAuth Consent page unavailable: ' + response.status + ' at ' + interaction.origin + interaction.pathname);
                const html = await response.text();
                if (![callback, ...scopes].every(value => html.includes(value))) throw new Error('OAuth Consent details missing');
                // Without a decision callback the runner grants consent itself, which is only
                // acceptable for a disposable synthetic instance. A real environment must supply
                // a callback that waits for the actual account holder.
                if (consent) await consent({ clientName, scopes });
                response = await interactionRequest(new URL(interaction.pathname + '/consent', siteOrigin), {
                    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'decision=accept',
                });
                if (response.status !== 303) throw new Error('OAuth consent did not redirect: ' + response.status);
                response = await interactionRequest(redirect(response));
                if (response.status !== 303) throw new Error('OAuth callback handoff did not redirect: ' + response.status);
                const target = new URL(redirect(response));
                if (target.origin + target.pathname !== callback || target.username || target.password || target.hash
                    || target.searchParams.get('state') !== state || !target.searchParams.get('code'))
                    throw new Error('Invalid OAuth loopback callback');
                this.authorizationCode = target.searchParams.get('code');
                remember(this.authorizationCode);
            },
        };
        const options = { serverUrl, scope: scopes.join(' '), fetchFn: sdkFetch };
        if (await auth(provider, options) !== 'REDIRECT') throw new Error('Expected OAuth browser redirect');
        if (await auth(provider, { ...options, authorizationCode: provider.authorizationCode }) !== 'AUTHORIZED')
            throw new Error('SDK token exchange failed');
        const transport = new StreamableHTTPClientTransport(serverUrl, { authProvider: provider, scope: options.scope, fetch: sdkFetch });
        const client = new Client({ name: clientName, version: '1.0.0' });
        try {
            await client.connect(transport);
        } catch (error) {
            await client.close().catch(() => undefined);
            throw error;
        }
        return client;
    }

    return {
        login, connect,
        async anonymousStatus() {
            const response = await sdkFetch(serverUrl, { method: 'POST', headers: {
                'content-type': 'application/json', accept: 'application/json, text/event-stream',
            }, body: '{}' });
            await response.body?.cancel();
            return response.status;
        },
    };
}
