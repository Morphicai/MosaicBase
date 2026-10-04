import assert from 'node:assert/strict';
import test from 'node:test';
import { assertProviderInspection, ProviderInspection, assertProviderPublicMethod } from '../inspection';
import { toNativeCredentialRequestDescriptor, DEFAULT_LOCAL_PASSWORD_POLICY } from '../native-password';
import { ProviderExtensionRegistry } from '../extension';
import { STANDARD_AUTH_METHOD_SLUGS } from '../method-identity';

const inspection = (): ProviderInspection => ({ providerKind: 'fixture', scope: { key: 'fixture-main' }, connectionStatus: 'ready',
  observedAt: '2026-10-02T00:00:00Z', validUntil: '2026-10-02T00:05:00Z', configRevision: 'revision', coverage: { complete: false, description: 'protocol only' },
  methods: [{ methodKey: 'hosted-login', kind: 'federated', slug: 'oidc', name: 'Fixture', icon: 'oidc', listed: true, configuration: 'passed', upstreamState: 'unknown', mode: 'redirect', capabilities: { signIn: true, signUp: false, recovery: false } }], issues: [], actions: [] });

test('public methods accept extensible kinds and reject credentials and publication authority', () => {
  const descriptor = { kind: 'corporate-sso', slug: 'corporate-sso', name: 'Company login', icon: 'custom', mode: 'redirect' as const };
  assert.doesNotThrow(() => assertProviderPublicMethod(descriptor));
  for (const extra of [{ accessToken: 'private' }, { connectionKey: 'another' }, { published: true }]) assert.throws(() => assertProviderPublicMethod({ ...descriptor, ...extra } as any));
  assert.throws(() => assertProviderPublicMethod({ ...descriptor, kind: 'x'.repeat(33) }));
});

test('standard method slugs are provider-neutral and icon keys stay local', () => {
  assert.ok(STANDARD_AUTH_METHOD_SLUGS.includes('google'));
  assert.ok(STANDARD_AUTH_METHOD_SLUGS.includes('microsoft'));
  assert.doesNotThrow(() => assertProviderPublicMethod({ kind: 'google', slug: 'google', name: 'Google', icon: 'google', mode: 'redirect' }));
  assert.throws(() => assertProviderPublicMethod({ kind: 'google', slug: 'google', name: 'Google', icon: 'https://icons.example/google.svg', mode: 'redirect' }));
});

test('public logos permit image metadata and reject executable or credential-bearing sources', () => {
  const descriptor = { kind: 'google', slug: 'google', name: 'Google', icon: 'google', mode: 'redirect' as const };
  const logo = { url: 'https://assets.example/google.svg', darkUrl: '/auth/google-dark.svg' };
  assert.doesNotThrow(() => assertProviderPublicMethod({ ...descriptor, logo }));
  const observed = inspection(); observed.methods[0].logo = logo;
  assert.doesNotThrow(() => assertProviderInspection(observed));
  for (const invalid of [null, {}, { url: '//evil.example/icon' }, { url: '/\\evil.example/icon' },
    { url: 'javascript:alert(1)' }, { url: 'data:image/svg+xml,<svg/>' }, { url: 'http://assets.example/icon' },
    { url: 'https://user:password@assets.example/icon' }, { url: 'https://assets.example/icon?token=private' },
    { url: '/icon.svg#script' }, { url: '/icon.svg', html: '<svg/>' }, { url: '/icon.svg', darkUrl: 'javascript:alert(1)' }]) {
    assert.throws(() => assertProviderPublicMethod({ ...descriptor, logo: invalid } as any));
  }
});

test('public credential policy allows safe limits without accepting credential values', () => {
  const credentialRequest = toNativeCredentialRequestDescriptor('password-main', DEFAULT_LOCAL_PASSWORD_POLICY);
  assert.doesNotThrow(() => assertProviderPublicMethod({ kind: 'password', slug: 'username-password', name: 'Password', icon: 'username-password', mode: 'form', credentialRequest }));
  assert.throws(() => assertProviderPublicMethod({ kind: 'password', slug: 'username-password', name: 'Password', icon: 'username-password', mode: 'form', credentialRequest: { ...credentialRequest, password: { minimumLength: 1, maximumLength: 128 } } }));
  assert.throws(() => assertProviderPublicMethod({ kind: 'password', slug: 'username-password', name: 'Password', icon: 'username-password', mode: 'form', credentialRequest: { ...credentialRequest, password: { ...credentialRequest.password, value: 'private' } } as any }));
});

test('inspection permits partial observations but rejects credential material and platform authority', () => {
  assert.doesNotThrow(() => assertProviderInspection(inspection()));
  for (const extra of [{ accessToken: 'private' }, { published: true }, { userId: 'someone' }]) assert.throws(() => assertProviderInspection({ ...inspection(), ...extra } as any));
  const invalid = inspection(); invalid.methods.push({ ...invalid.methods[0] });
  assert.throws(() => assertProviderInspection(invalid));
});
test('dashboard actions reject embedded credentials and authorization query strings', () => {
  for (const url of ['http://console.example', 'https://user:pass@console.example', 'https://console.example?token=private']) {
    assert.throws(() => assertProviderInspection({ ...inspection(), actions: [{ key: 'console', kind: 'open_dashboard', label: 'Configure', url }] }));
  }
});
test('an inspection-only plugin registers without management and can reuse multiple internal runtime protocols', () => {
  const manifest = { providerKind: 'fixture', driverKey: 'oidc', contractVersion: '1.0.0', capabilities: ['manual' as const],
    manualPublicFields: [], runtimeSecretFields: [], provisioningCredentialFields: [], runtimeMethods: { federated: { driverKey: 'oidc', methodKind: 'federated' as const, mode: 'redirect' as const }, google: { driverKey: 'google', methodKind: 'google' as const, mode: 'redirect' as const } } };
  const config = { manifest, validateManual: () => ({ valid: true, errors: [] }), normalizeManual: () => ({ publicConfig: {} }), inspect: async () => inspection() };
  const conformance = { runtime: { success: true as const, expired: true as const, replay: true as const, sensitiveOutputRejected: true as const } };
  const registry = new ProviderExtensionRegistry(['fixture']);
  registry.register({ manifest, config, conformance: {} });
  assert.equal(registry.get('fixture').config, config);
  assert.throws(() => registry.register({ manifest, config, conformance }), /twice/);
  const runtime = { driverKey: 'undeclared', begin: async () => ({ mode: 'redirect' as const }), complete: async () => { throw new Error('unused'); } };
  assert.throws(() => new ProviderExtensionRegistry().register({ manifest, config, conformance, runtimes: [runtime] }), /does not match/);
  const complete = async () => ({ connectionId: 'fixture', issuer: 'https://fixture.example', subject: 'fixture', authenticatedAt: new Date(), evidence: { protocol: 'fixture' } });
  assert.doesNotThrow(() => new ProviderExtensionRegistry().register({ manifest, config, conformance, runtimes: ['oidc', 'google'].map(driverKey => ({ driverKey, begin: async () => ({ mode: 'redirect' as const }), complete })) }));
});

test('custom UI permits an installed component without requiring FormSchema', () => {
  const method = { kind: 'custom-login', slug: 'custom-login', name: 'Custom login', icon: 'custom', mode: 'custom-ui' as const, ui: { componentKey: 'vendor.login' } };
  assert.doesNotThrow(() => assertProviderPublicMethod(method));
  for (const invalid of [{ ...method, ui: undefined }, { ...method, ui: { componentKey: 'https://vendor.example/login.js' } }, { ...method, mode: 'challenge' }, { ...method, mode: 'credential-request' }, { ...method, interaction: 'custom-ui' }]) {
    assert.throws(() => assertProviderPublicMethod(invalid as any));
  }
});
