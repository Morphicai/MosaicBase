import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertAdapterInput, assertAdapterPublicData, assertProviderDriver } from '../../packages/auth-provider-contract/src';
import { createMorphixLoginDriver } from './server';

const config = {
  enabled: true, realmKey: 'default-client', applicationKey: 'client-app', connectionKey: 'morphix-dev',
  site: 'dev', audience: 'mosaic', issuer: 'https://issuer.example',
};
const connection = {
  connectionId: '42', connectionKey: config.connectionKey, driverKey: 'morphix', publicConfig: {},
};
function transaction() {
  return {
    transactionId: 'txn', connectionId: connection.connectionId, realmKey: config.realmKey,
    driverKey: connection.driverKey, context: { applicationKey: config.applicationKey, operation: 'signIn', adapterState: { challengeId, expiresAt: Date.now() + 60000 } },
    createdAt: new Date(), expiresAt: new Date(Date.now() + 60000),
  };
}
const challengeId = 'a'.repeat(43);
const start = async () => challengeId;
const verified = { issuer: config.issuer, subject: 'test-subject', authenticatedAt: new Date() };

test('publishes only the UI key and returns the verified identity privately to Core', async () => {
  const driver = createMorphixLoginDriver(config, async request => {
    assert.deepEqual(request, {
      transactionId: 'txn', challengeId, realm: config.realmKey, connection: config.connectionKey,
      site: config.site, audience: config.audience,
    });
    return { ...verified, extra: 'discard' };
  }, start);
  assertProviderDriver(driver);
  const txn = transaction();
  assert.deepEqual(await driver.begin(connection, txn), { mode: 'custom-ui', ui: { componentKey: 'morphix-login' } });
  assert.deepEqual(await driver.invoke!(connection, txn, 'authenticate', { challengeId }), {
    identity: { ...verified, connectionId: '42', evidence: { protocol: 'morphix-login-challenge' } },
  });
});

test('rejects disabled, mismatched and expired scopes before redemption', async () => {
  let calls = 0;
  const driver = createMorphixLoginDriver(config, async () => { calls++; return verified; }, start);
  const txn = transaction();
  for (const change of [
    { realmKey: 'another' }, { connectionId: '0' }, { expiresAt: new Date(0) },
    { context: { ...txn.context, applicationKey: 'admin-app' } },
    { context: { ...txn.context, operation: 'signUp' } },
  ]) {
    await assert.rejects(driver.invoke!(connection, { ...txn, ...change }, 'authenticate', { challengeId }));
  }
  await assert.rejects(driver.begin({ ...connection, connectionKey: 'other' }, txn));
  await assert.rejects(createMorphixLoginDriver({ ...config, enabled: false }, async () => verified, start).begin(connection, txn));
  await assert.rejects(driver.invoke!(connection, txn, 'other', { challengeId }));
  for (const values of [{ challengeId: 'bad' }, { challengeId, subject: 'other' }, { challengeId, site: 'other' }]) {
    await assert.rejects(driver.invoke!(connection, txn, 'authenticate', values));
  }
  assert.equal(calls, 0);
});

test('cannot complete on verifier failure, invalid identity or late redemption', async () => {
  for (const change of [{ issuer: 'another' }, { subject: '' }, { expiresAt: new Date(0) }]) {
    const driver = createMorphixLoginDriver(config, async () => ({ ...verified, ...change }), start);
    await assert.rejects(driver.invoke!(connection, transaction(), 'authenticate', { challengeId }));
  }
  const failed = createMorphixLoginDriver(config, async () => { throw new Error('already redeemed'); }, start);
  await assert.rejects(failed.invoke!(connection, transaction(), 'authenticate', { challengeId }));
  const txn = transaction();
  const delayed = createMorphixLoginDriver(config, async () => {
    txn.expiresAt = new Date(0);
    return verified;
  }, start);
  await assert.rejects(delayed.invoke!(connection, txn, 'authenticate', { challengeId }));
});

test('prepare is bounded, scoped and idempotent and only its matching lookup can be redeemed', async () => {
  const txn = transaction();
  Reflect.deleteProperty(txn.context, 'adapterState');
  txn.expiresAt = new Date(Date.now() + 600000);
  let calls = 0;
  const driver = createMorphixLoginDriver(config, async () => verified, async (binding, ttl) => {
    calls++;
    assert.equal(ttl, 300);
    assert.deepEqual(binding, {
      transactionId: 'txn', realm: config.realmKey, connection: config.connectionKey,
      site: config.site, audience: config.audience,
    });
    return challengeId;
  });
  const invoke = driver.invoke!;
  await assert.rejects(invoke(connection, txn, 'authenticate', { challengeId }));
  await assert.rejects(invoke(connection, txn, 'prepare', { site: 'other' }));
  const prepared = await invoke(connection, txn, 'prepare', {});
  assertAdapterPublicData(prepared.data);
  assertAdapterInput(prepared.state);
  assert.deepEqual(prepared.data, { challengeId });
  Object.assign(txn.context, { adapterState: prepared.state });
  assert.deepEqual((await invoke(connection, txn, 'prepare', {})).data, prepared.data);
  assert.equal(calls, 1);
  await assert.rejects(invoke(connection, txn, 'authenticate', { challengeId: 'b'.repeat(43) }));
  assert.equal((await invoke(connection, txn, 'authenticate', { challengeId })).identity?.subject, verified.subject);
});

test('prepare caps TTL at the remaining transaction lifetime and rejects malformed responses', async () => {
  const txn = transaction();
  Reflect.deleteProperty(txn.context, 'adapterState');
  const driver = createMorphixLoginDriver(config, async () => verified, async (_, ttl) => {
    assert.ok(ttl > 0 && ttl <= 60);
    return 'bad';
  });
  await assert.rejects(driver.invoke!(connection, txn, 'prepare', {}), /Invalid Morphix challenge response/);
});
