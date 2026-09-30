import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTH_PROVIDER_PROTOCOL, parseProviderContext, parseProviderIdentity,
  providerAccountIssuer, providerContextsMatch, serializeProviderIdentity,
  runProviderConformanceSuite, assertNoSensitiveIdentityOutput } from '../index';

const context = () => ({ protocol: AUTH_PROVIDER_PROTOCOL, transactionId: 'tx-1', realmKey: 'shop',
  identityDomainId: 'd1', integrationId: 'i1', connectionId: 'c1', methodKey: 'google',
  configFingerprint: 'version-1', nonce: 'server-nonce', expiresAt: new Date(Date.now() + 60_000).toISOString() });
test('fixed contexts reject expiry and compare every server-owned field', () => {
  const a = parseProviderContext(context());
  assert.equal(providerContextsMatch(a, { ...a }), true);
  for (const key of ['realmKey','identityDomainId','integrationId','connectionId','methodKey','nonce','configFingerprint']) {
    assert.equal(providerContextsMatch(a, { ...a, [key]: 'different' }), false);
  }
  assert.throws(() => parseProviderContext({ ...a, expiresAt: new Date(0).toISOString() }), /expired/);
  assert.throws(() => parseProviderContext({ ...a, clientChosenIssuer: 'untrusted' }), /invalid/);
});
test('provider account namespaces keep domains distinct', () => {
  assert.notEqual(providerAccountIssuer('i1','d1'), providerAccountIssuer('i1','d2'));
});
test('identity serialization rejects credential output and stale authentication', () => {
  const identity = { connectionId: 'c1', issuer: 'https://example.test', subject: 'u1',
    authenticatedAt: new Date(), evidence: { protocol: 'password-authentication' }, profile: { nickname: 'User' } };
  const safe = serializeProviderIdentity(identity);
  assert.equal(parseProviderIdentity(safe,'c1').subject,'u1');
  assert.throws(() => serializeProviderIdentity({ ...identity, profile: { password: 'fixture-secret' } }), /credential/);
  assert.throws(() => parseProviderIdentity({ ...safe, authenticatedAt: new Date(0).toISOString() },'c1'), /current/);
  assert.throws(() => parseProviderIdentity(safe,'another'), /source/);
});

test('conformance and wire serialization both accept accessTokenType metadata', async () => {
  const identity = { connectionId: 'c1', issuer: 'https://example.test', subject: 'u1',
    authenticatedAt: new Date(), evidence: { protocol: 'supabase-jwks',
      algorithm: 'ES256', accessTokenType: 'supabase-access-token' } };
  const serialized = serializeProviderIdentity(identity);
  assert.equal(parseProviderIdentity(serialized, 'c1').evidence.accessTokenType, 'supabase-access-token');
  await runProviderConformanceSuite({
    driverKey: 'fixture', begin: async () => ({ kind: 'credential-request' }), complete: async () => identity,
  }, {
    connection: { connectionId: 'c1', connectionKey: 'fixture', driverKey: 'fixture', publicConfig: {} },
    transaction: { transactionId: 'tx1', realmKey: 'shop', connectionId: 'c1', driverKey: 'fixture',
      createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), context: {} },
    successInput: {},
  });
});

test('actual credential fields remain rejected in both naming styles and nested profiles', () => {
  const payloadKeys = ['accessToken', 'access_token', 'refreshToken', 'idToken', 'platformToken',
    'clientSecret', 'app_secret', 'passwordHash', 'apiKey', 'private_key', 'sessionKey', 'authorization', 'cookie'];
  for (const key of payloadKeys) {
    assert.throws(() => assertNoSensitiveIdentityOutput({ evidence: { [key]: 'fixture-material' } }), /credential/);
    assert.throws(() => assertNoSensitiveIdentityOutput({ profile: { nested: { [key]: 'fixture-material' } } }), /credential/);
  }
  assert.throws(() => assertNoSensitiveIdentityOutput({ evidence: { accessTokenType: { accessToken: 'fixture' } } }), /metadata/);
  assert.throws(() => assertNoSensitiveIdentityOutput({ profile: { accessTokenType: 'fixture' } }), /credential/);
});
