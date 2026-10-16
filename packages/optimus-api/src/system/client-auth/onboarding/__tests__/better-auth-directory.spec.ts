import { assertProviderInspection } from '@mosaic-base/auth-provider-contract';
import { ProviderOnboardingRegistry } from '../provider-onboarding.registry';
const issuer = 'https://auth.example.test/api/auth';
const context = { providerKind: 'better-auth', integrationKey: 'better-main', publicConfig: { issuer, clientId: 'broker', redirectUri: 'https://platform.example.test/api/auth/callback' }, secrets: { clientSecret: 'private', managementKey: 'private-management' }, configRevision: '1' };
const item = { methodKey: 'email-otp', name: '邮箱验证码', slug: 'email', icon: 'email', revision: '2', mode: 'redirect', capabilities: { signIn: true, signUp: true, recovery: false } };
const response = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
describe('Better Auth dynamic directory', () => {
  const original = global.fetch, plugin = new ProviderOnboardingRegistry().get('better-auth');
  afterEach(() => { global.fetch = original; });
  function directory(methods) {
    global.fetch = jest.fn(async url => response(String(url).endsWith('/auth/methods') ? { version: 1, issuer, methods } : String(url).endsWith('/jwks') ? { keys: [{ kty: 'RSA', use: 'sig', kid: 'test' }] } : {
      issuer, authorization_endpoint: issuer + '/oauth2/authorize', token_endpoint: issuer + '/oauth2/token', jwks_uri: issuer + '/jwks', id_token_signing_alg_values_supported: ['RS256'],
    })) as any;
  }
  it('consumes supplier metadata and routes new keys through the declared OIDC protocol', async () => {
    directory([item, { ...item, methodKey: 'new-provider', slug: 'new-provider', icon: 'custom', name: 'New Provider' }]);
    const result = await plugin.inspect(context); assertProviderInspection(result); expect(result.connectionStatus).toBe('ready');
    expect(result.methods).toContainEqual(expect.objectContaining({ methodKey: 'new-provider', name: 'New Provider' }));
    expect(plugin.describeMethod(context, 'new-provider')).toEqual({ driverKey: 'better-auth-oidc', methodKind: 'new-provider', mode: 'redirect', publicConfig: { authMethod: 'new-provider' } });
    expect(plugin.manifest.runtimeMethodFamilies).toEqual([{ driverKey: 'better-auth-oidc', mode: 'redirect' }]);
    expect(plugin.describePublicMethod({ connectionId: '1', connectionKey: 'test', driverKey: 'better-auth-oidc', publicConfig: { ...context.publicConfig, authMethod: 'email-otp' }, secrets: context.secrets },
      { kind: 'email-otp', methodKey: 'email-otp', displayName: '邮箱验证码', slug: 'email', icon: 'email' })).toMatchObject({ kind: 'email-otp', slug: 'email', mode: 'redirect' });
  });
  it.each([[{ ...item, mode: 'custom-ui' }], [item, item], [{ ...item, methodKey: 'hosted-login' }], [{ ...item, slug: '<script>' }]])('refuses malformed or duplicate entries', async (...methods) => {
    directory(methods); const result = await plugin.inspect(context); assertProviderInspection(result);
    expect(result.connectionStatus).toBe('unknown'); expect(result.methods).toEqual([]);
  });
  it('uses a single managed operation while the supplier owns field validation', async () => {
    global.fetch = jest.fn(async () => response({ revision: '2', observedAt: new Date().toISOString(), values: {}, methodRevisions: {} })) as any;
    await plugin.updateSettings(context, { operationKey: 'configure', expectedRevision: '1', input: { key: 'delivery-mail', values: { enabled: true, host: 'smtp.example.test' } } });
    const [url, request] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('https://auth.example.test/internal/auth/settings');
    expect(JSON.parse(request.body)).toEqual({ operationKey: 'delivery-mail', expectedRevision: '1', input: { enabled: true, host: 'smtp.example.test' } });
  });
  it('preserves supplier logo metadata into the published method description', async () => {
    const logo = { url: 'https://assets.example/email.svg', darkUrl: '/email-dark.svg' };
    directory([{ ...item, logo }]);
    const result = await plugin.inspect(context); assertProviderInspection(result);
    expect(result.methods.find(method => method.methodKey === item.methodKey).logo).toEqual(logo);
    expect(plugin.describePublicMethod({ connectionId: '1', connectionKey: 'test', driverKey: 'better-auth-oidc', publicConfig: { ...context.publicConfig, authMethod: 'email-otp' }, secrets: context.secrets },
      { kind: item.methodKey, methodKey: item.methodKey, displayName: item.name, slug: item.slug, icon: item.icon, logo })).toMatchObject({ logo });
  });
});
