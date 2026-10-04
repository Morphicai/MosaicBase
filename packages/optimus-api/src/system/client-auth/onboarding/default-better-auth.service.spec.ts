import { DefaultBetterAuthService } from './default-better-auth.service';

describe('Default Better Auth pairing', () => {
  function fixture() {
    const deployment = { AUTH_DEFAULT_BETTER_AUTH_URL: 'http://127.0.0.1:8106', AUTH_DEFAULT_BETTER_AUTH_CLIENT_ID: 'broker', AUTH_DEFAULT_BETTER_AUTH_CLIENT_SECRET: 'private-broker-key', AUTH_DEFAULT_BETTER_AUTH_MANAGEMENT_KEY: 'private-management-key' };
    let source: any, binding: any, currentDefault: any;
    const integrations: any = { findOne: jest.fn(async () => source), findOneOrFail: jest.fn(async () => source) };
    const managed: any = { createIntegration: jest.fn(async value => { source = { ...value, integrationId: '1', enabled: true, credentialRef: 'stored' }; }),
      configureIntegration: jest.fn(async () => undefined), inspection: jest.fn(async () => ({ connectionStatus: 'ready' })), readSettings: jest.fn(async () => ({})),
      importMethod: jest.fn(async () => ({ connectionKey: 'hosted' })) };
    const control: any = { bindConnection: jest.fn(async (_key, value) => { binding = { ...value, connectionId: '11' }; }), updateBinding: jest.fn(async (_realm, _key, value) => { binding = { ...binding, ...value }; }) };
    const realms: any = { findOne: jest.fn(async () => ({ realmId: '10', realmKey: 'default-client', enabled: true })) };
    const bindings: any = { findOne: jest.fn(async ({ where }) => where.connectionId ? binding : currentDefault), findOneOrFail: jest.fn(async () => binding) };
    const service = new DefaultBetterAuthService({ get: (key, fallback) => deployment[key] || fallback } as any, managed, control, { resolve: async () => ({ clientSecret: deployment.AUTH_DEFAULT_BETTER_AUTH_CLIENT_SECRET, managementKey: deployment.AUTH_DEFAULT_BETTER_AUTH_MANAGEMENT_KEY }) } as any, integrations, realms, bindings, { findOneOrFail: async () => ({ connectionId: '11', connectionKey: 'hosted' }) } as any);
    return { service, managed, control, realms, setDefault: value => { currentDefault = value; }, setSource: value => { source = value; } };
  }
  it('creates, verifies and publishes the paired supplier idempotently without rotating the stored keys', async () => {
    const f = fixture(); expect(await f.service.ensure()).toMatchObject({ ready: true, isDefault: true });
    await f.service.ensure(); expect(f.managed.createIntegration).toHaveBeenCalledTimes(1); expect(f.control.bindConnection).toHaveBeenCalledTimes(1); expect(f.managed.configureIntegration).not.toHaveBeenCalled();
  });
  it('preserves an administrator-selected default until an explicit default selection', async () => {
    const f = fixture(); f.setDefault({ connectionId: 'other' });
    expect(await f.service.ensure()).toMatchObject({ ready: true, isDefault: false });
    expect(await f.service.ensure(true, 'admin')).toMatchObject({ isDefault: true }); expect(f.control.updateBinding).toHaveBeenCalledWith('default-client', 'hosted', { enabled: true, isDefault: true }, 'admin');
  });
  it('does not publish an unavailable or administrator-disabled supplier', async () => {
    const f = fixture(); f.managed.inspection.mockResolvedValue({ connectionStatus: 'unknown' });
    expect(await f.service.ensure()).toMatchObject({ ready: false }); expect(f.control.bindConnection).not.toHaveBeenCalled();
    f.setSource({ providerKind: 'better-auth', publicConfig: { issuer: 'http://127.0.0.1:8106/api/auth', clientId: 'broker' }, enabled: false, credentialRef: 'stored' });
    expect(await f.service.ensure()).toMatchObject({ reason: 'source_disabled_by_administrator' }); expect(f.control.bindConnection).not.toHaveBeenCalled();
  });
  it('rejects a mismatched source and waits for the default Realm', async () => {
    const f = fixture(); f.setSource({ providerKind: 'supabase' }); await expect(f.service.ensure()).rejects.toThrow('不匹配');
    f.realms.findOne.mockResolvedValue(null); expect(await f.service.ensure()).toMatchObject({ reason: 'default_realm_not_initialized' });
  });
});
