import assert from 'node:assert/strict';
import test from 'node:test';
import { assertAdapterInput, assertAdapterPublicData, assertAuthLoginMode, assertProviderDriver } from '../index';
test('only three login modes are accepted', () => {
  for (const mode of ['form', 'redirect', 'custom-ui']) assert.doesNotThrow(() => assertAuthLoginMode(mode));
  for (const mode of ['challenge', 'credential-request', 'supabase-social', '']) assert.throws(() => assertAuthLoginMode(mode));
});
test('adapter inputs remain opaque JSON while outputs reject credential material', () => {
  assert.doesNotThrow(() => assertAdapterInput({ selection: { groups: ['one', 'two'] }, passphrase: 'private' }));
  assert.doesNotThrow(() => assertAdapterPublicData({ message: 'Continue', options: ['one', 'two'] }));
  for (const value of [{ access_token: 'private' }, { nested: { password: 'private' } }, { identity: { subject: 'private' } }]) assert.throws(() => assertAdapterPublicData(value));
  assert.throws(() => assertAdapterInput({ value: 'x'.repeat(70000) }));
  assert.throws(() => assertAdapterInput(JSON.parse('{"__proto__":{"polluted":true}}')));
});
test('a custom UI driver can own its flow through invoke without a dummy complete handler', () => {
  assert.doesNotThrow(() => assertProviderDriver({ driverKey: 'custom-example', begin: async () => ({ mode: 'custom-ui', ui: { componentKey: 'example' } }), invoke: async () => ({ data: {} }) }));
});
