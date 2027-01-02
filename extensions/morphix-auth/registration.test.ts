import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertProviderDriver, assertProviderExtension, assertProviderInspection, assertProviderPublicMethod,
} from '../../packages/auth-provider-contract/src';
import { createDevExtension } from './registration';

const env = {
  MORPHIX_MOSAIC_LOGIN_ENABLED: '1',
  MOSAIC_PORTAL_PUBLIC_URL: 'https://cms.dev.morphix.app',
  MORPHIX_MOSAIC_LOGIN_CENTER: 'https://cms.dev.morphix.app',
  MOSAIC_PORTAL_ROUTING_SECRET: 'routing-fixture',
  MORPHIX_MOSAIC_LOGIN_CONNECTION: 'morphix-dev',
  MORPHIX_MOSAIC_LOGIN_SECRET: 'secret-fixture',
  MORPHIX_MOSAIC_LOGIN_AUDIENCE: 'cms',
  MORPHIX_MOSAIC_LOGIN_ISSUER: 'https://issuer.example',
  MORPHIX_MOSAIC_LOGIN_API: 'https://api.example',
};

test('requires explicit Dev activation and host-only center sessions', () => {
  for (const change of [
    { MORPHIX_MOSAIC_LOGIN_ENABLED: '0' }, { MORPHIX_MOSAIC_LOGIN_SECRET: '' },
    { MOSAIC_PORTAL_PUBLIC_URL: 'https://morphix.app' }, { COOKIE_DOMAIN: '.morphix.app' },
    { MORPHIX_MOSAIC_LOGIN_CENTER: 'https://another.example' }, { MOSAIC_PORTAL_ROUTING_SECRET: '' },
  ]) assert.throws(() => createDevExtension({ ...env, ...change }));
});

test('publishes only the deployment-selected direct method and never serializes credentials', async () => {
  const extension = createDevExtension(env);
  assertProviderExtension(extension);
  assertProviderDriver(extension.runtime!);
  const adapter = extension.config!;
  const connection = { driverKey: 'morphix', connectionKey: 'morphix-dev', connectionId: '1', publicConfig: {} };
  const publication = { methodKey: null, kind: 'morphix', displayName: 'Morphix' };
  const context = { providerKind: 'morphix', integrationKey: 'dev', publicConfig: {}, configRevision: '1' };
  const inspection = await adapter.inspect!(context);
  assertProviderInspection(inspection);
  assert.deepEqual(adapter.normalizeManual({}), { publicConfig: {} });
  assert.throws(() => adapter.normalizeManual({ issuer: 'another' }));
  const method = adapter.describePublicMethod!(connection, publication);
  assert.ok(method);
  assertProviderPublicMethod(method);
  assert.equal(method.ui?.componentKey, 'morphix-login');
  assert.equal(adapter.describePublicMethod!({ ...connection, connectionKey: 'other' }, publication), null);
  assert.equal(adapter.describePublicMethod!(connection, { ...publication, kind: 'another' }), null);
  assert.doesNotMatch(JSON.stringify({ extension, inspection, method }), /secret-fixture|routing-fixture/);
});
