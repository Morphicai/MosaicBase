import { ProviderOnboardingRegistry } from '../provider-onboarding.registry';
import { assertProviderInspection } from '@mosaic-base/auth-provider-contract';
import { assertSupabasePublicKey } from '../../providers/supabase-public-key';

describe('Provider plugin inspection without management authorization', () => {
    const original = global.fetch;
    const registry = new ProviderOnboardingRegistry();
    const context: any = { providerKind: 'supabase', integrationKey: 'supplier', configRevision: 'revision',
        publicConfig: { issuer: 'https://abcdefghijklmnopqrst.supabase.co/auth/v1', projectRef: 'abcdefghijklmnopqrst', redirectUri: 'http://localhost:8084/api/auth/callback' }, secrets: { clientKey: 'sb_publishable_fixture' } };
    const response = (body: any) => ({ ok: true, status: 200, json: async () => body });
    afterEach(() => { global.fetch = original; });
    it('reads all public flags, retains unknown provider kinds and never presents them as executable', async () => {
        global.fetch = jest.fn(async () => response({ external: { google: true, azure: true, email: true, phone: true, github: false, future_provider: true, anonymous_users: true }, disable_signup: false, smtp_pass: 'private' })) as any;
        const plugin = registry.get('supabase');
        const result = await plugin.inspect(context); assertProviderInspection(result);
        expect(result).toMatchObject({ connectionStatus: 'ready', coverage: { complete: true } });
        expect(result.methods).toEqual(expect.arrayContaining([expect.objectContaining({ methodKey: 'azure', kind: 'microsoft' }), expect.objectContaining({ methodKey: 'future_provider', upstreamState: 'enabled' })]));
        expect(plugin.describeMethod(context, 'azure')).toMatchObject({ driverKey: 'supabase-social', methodKind: 'microsoft', mode: 'redirect' });
        expect(plugin.describeMethod(context, 'phone')).toMatchObject({ driverKey: 'supabase-phone-otp', methodKind: 'phone', mode: 'form' });
        expect(plugin.describeMethod(context, 'email')).toMatchObject({ driverKey: 'supabase-password', methodKind: 'password', mode: 'form' });
        expect((plugin.describePublicMethod as any)({ ...context, driverKey: 'supabase-password' }, { methodKey: 'email', kind: 'password', displayName: '邮箱密码' })).toMatchObject({ slug: 'email', name: '邮箱和密码', icon: 'email', mode: 'form', form: expect.objectContaining({ fields: expect.any(Array) }) });
        expect((plugin.describePublicMethod as any)({ ...context, driverKey: 'supabase-social' }, { methodKey: 'azure', kind: 'microsoft', displayName: 'Microsoft' })).toMatchObject({ kind: 'microsoft', slug: 'microsoft', name: 'Microsoft', icon: 'microsoft', mode: 'redirect' });
        expect(result.methods.find(method => method.methodKey === 'google').listed).toBe(true);
        expect(result.methods.find(method => method.methodKey === 'github').listed).toBe(false);
        expect(plugin.describeMethod(context, 'google').driverKey).toBe('supabase-google');
        expect(result.methods).toContainEqual(expect.objectContaining({ methodKey: 'anonymous_users', kind: 'anonymous', slug: 'anonymous', name: '匿名登录', icon: 'anonymous', mode: 'form' }));
        expect(JSON.stringify(result)).not.toMatch(/sb_publishable_fixture|private/);
        expect(result.actions).toContainEqual(expect.objectContaining({ key: 'redirect-console', url: 'https://supabase.com/dashboard/project/abcdefghijklmnopqrst/auth/url-configuration' }));
        expect((global.fetch as jest.Mock).mock.calls.map(([url]) => url)).toEqual(['https://abcdefghijklmnopqrst.supabase.co/auth/v1/settings']);
    });
    it('accepts public anon type but refuses privileged material before any request', () => {
        const jwt = role => Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.signature';
        expect(() => assertSupabasePublicKey(jwt('anon'))).not.toThrow();
        for (const key of [jwt('service_role'), 'sb_secret_private', 'signing-secret']) expect(() => assertSupabasePublicKey(key)).toThrow();
        expect(() => registry.get('supabase').normalizeSource({ projectUrl: 'https://abcdefghijklmnopqrst.supabase.co', redirectUri: context.publicConfig.redirectUri, clientKey: jwt('service_role') })).toThrow();
    });
    it('classifies missing/rejected keys and upstream timeouts without requesting management permissions', async () => {
        const plugin = registry.get('supabase');
        expect(await plugin.inspect({ ...context, secrets: {} })).toMatchObject({ connectionStatus: 'needs_setup', issues: [expect.objectContaining({ code: 'runtime_client_key_missing' })] });
        global.fetch = jest.fn(async () => ({ ok: false, status: 403 })) as any;
        expect(await plugin.inspect(context)).toMatchObject({ connectionStatus: 'needs_setup', issues: [expect.objectContaining({ code: 'runtime_client_key_rejected' })] });
        global.fetch = jest.fn(async () => { throw new Error('raw-provider-secret'); });
        const unknown = await plugin.inspect(context);
        expect(unknown.connectionStatus).toBe('unknown'); expect(JSON.stringify(unknown)).not.toContain('raw-provider-secret');
    });
    it('Auth0 discovery confirms protocol only, without inventing Google availability', async () => {
        const oidcContext = { ...context, providerKind: 'auth0', publicConfig: { issuer: 'https://tenant.auth0.com', clientId: 'app', redirectUri: context.publicConfig.redirectUri }, secrets: { clientSecret: 'private' } };
        global.fetch = jest.fn(async url => response(String(url).endsWith('jwks') ? { keys: [{ kty: 'RSA', use: 'sig', kid: 'fixture' }] } : {
            issuer: 'https://tenant.auth0.com/', authorization_endpoint: 'https://tenant.auth0.com/authorize', token_endpoint: 'https://tenant.auth0.com/oauth/token', jwks_uri: 'https://tenant.auth0.com/jwks', id_token_signing_alg_values_supported: ['RS256'] })) as any;
        const result = await registry.get('auth0').inspect(oidcContext); assertProviderInspection(result);
        expect(result).toMatchObject({ connectionStatus: 'ready', coverage: { complete: false } });
        expect(result.methods.map(item => item.kind)).toEqual(['federated']);
        expect(result.methods[0].upstreamState).toBe('unknown');
        expect((global.fetch as jest.Mock).mock.calls.some(([url]) => String(url).includes('/api/v2'))).toBe(false);
    });
    it('OIDC rejects wrong issuer/algorithms and missing application credentials', async () => {
        const input = { ...context, providerKind: 'auth0', publicConfig: { issuer: 'https://tenant.auth0.com', clientId: 'app', redirectUri: context.publicConfig.redirectUri }, secrets: { clientSecret: 'private' } };
        const plugin = registry.get('auth0');
        expect((await plugin.inspect({ ...input, secrets: {} })).connectionStatus).toBe('needs_setup');
        for (const body of [{ issuer: 'https://other.example' }, { issuer: input.publicConfig.issuer, authorization_endpoint: 'http://unsafe.example', token_endpoint: 'https://tenant.auth0.com/token', jwks_uri: 'https://tenant.auth0.com/jwks', id_token_signing_alg_values_supported: ['HS256'] }]) {
            global.fetch = jest.fn(async () => response(body)) as any;
            expect((await plugin.inspect(input)).connectionStatus).toBe('unknown');
        }
    });
    it('a registered third-party plugin needs no platform supplier branch', async () => {
        const plugin = { ...registry.get('oidc'), manifest: { ...registry.get('oidc').manifest, providerKind: 'fixture' } };
        registry.register(plugin);
        const result = await registry.get('fixture').inspect({ ...context, providerKind: 'fixture', secrets: {}, publicConfig: {} });
        expect(result.providerKind).toBe('fixture');
        expect(() => registry.register(plugin)).toThrow();
    });
});
