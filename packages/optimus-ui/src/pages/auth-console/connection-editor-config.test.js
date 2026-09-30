import { bindingReadiness, connectionEditPayload, connectionEditorKind, connectionMethodLabel } from './connection-editor-config';

const callback = 'http://localhost:8084/api/auth/callback';

test('editing Auth0 Google Social keeps its upstream identity source and existing Credential', () => {
  const connection = {
    driverKey: 'generic-oidc', methodKind: 'google', credentialRef: 'authcred_existing', credentialVersion: 4,
    publicConfig: { issuer: 'https://tenant.example.auth0.com/', discoveryUrl: 'https://tenant.example.auth0.com/.well-known/openid-configuration',
      clientId: 'auth0-app', redirectUri: callback, connection: 'google-oauth2', scope: 'openid profile email' },
  };
  expect(connectionEditorKind(connection)).toBe('auth0-google');
  expect(connectionMethodLabel(connection)).toBe('Google（Auth0 Social）');
  const edit = connectionEditPayload(connection, { issuer: connection.publicConfig.issuer,
    clientId: 'edited-auth0-app', redirectUri: callback });
  expect(edit.publicConfig).toMatchObject({ issuer: connection.publicConfig.issuer, connection: 'google-oauth2',
    discoveryUrl: connection.publicConfig.discoveryUrl, clientId: 'edited-auth0-app', scope: 'openid profile email' });
  expect(edit).not.toHaveProperty('runtimeSecret');
  expect(edit.publicConfig).not.toHaveProperty('credentialRef');
  expect(connectionEditPayload(connection, { issuer: connection.publicConfig.issuer, clientId: 'edited-auth0-app',
    redirectUri: callback, clientSecret: 'new-private-secret' }).runtimeSecret).toEqual({ clientSecret: 'new-private-secret' });
});

test('direct Google stays on Google issuer and a regular Auth0 connection retains uneditable OIDC fields', () => {
  const direct = { driverKey: 'generic-oidc', methodKind: 'google', publicConfig: {
    issuer: 'https://accounts.google.com', clientId: 'old-google-id', redirectUri: callback } };
  expect(connectionEditorKind(direct)).toBe('direct-google');
  expect(connectionMethodLabel(direct)).toBe('Google（直连）');
  expect(connectionEditPayload(direct, { clientId: 'new-google-id', redirectUri: callback }).publicConfig)
    .toMatchObject({ issuer: 'https://accounts.google.com', clientId: 'new-google-id' });

  const oidc = { driverKey: 'generic-oidc', methodKind: null, publicConfig: {
    issuer: 'https://tenant.example/', discoveryUrl: 'https://tenant.example/metadata', jwksUrl: 'https://tenant.example/keys',
    clientId: 'old-id', scope: 'openid email', redirectUri: callback, connection: 'database-users' } };
  const updated = connectionEditPayload(oidc, { issuer: 'https://tenant.example/', clientId: 'new-id',
    redirectUri: callback, connection: 'database-users' });
  expect(updated.publicConfig).toMatchObject({ discoveryUrl: oidc.publicConfig.discoveryUrl,
    jwksUrl: oidc.publicConfig.jwksUrl, scope: 'openid email', connection: 'database-users', clientId: 'new-id' });
});

test('Supabase JWKS algorithm restrictions and local password safety policy survive an unrelated edit', () => {
  const supabase = { driverKey: 'supabase-jwks', publicConfig: {
    issuer: 'https://project.supabase.co/auth/v1', jwksUrl: 'https://project.supabase.co/auth/v1/.well-known/jwks.json',
    audience: 'authenticated', algorithms: ['ES256'] } };
  expect(connectionEditPayload(supabase, { issuer: supabase.publicConfig.issuer,
    jwksUrl: supabase.publicConfig.jwksUrl, audience: 'authenticated' }).publicConfig.algorithms).toEqual(['ES256']);

  const password = { driverKey: 'local-password', publicConfig: {
    version: 1, loginIdentifiers: ['username'], registrationEnabled: false,
    password: { minimumLength: 8, maximumLength: 128 }, recoveryEnabled: false, requireVerifiedIdentifier: true } };
  expect(connectionEditPayload(password, { allowUsername: true, allowEmail: false, allowPhone: false,
    registrationEnabled: false, minimumPasswordLength: 12, maximumPasswordLength: 128 }).publicConfig)
    .toMatchObject({ password: { minimumLength: 12, maximumLength: 128 }, requireVerifiedIdentifier: true });
});

test('Realm topology reports the same local Google readiness as the Connection list', () => {
  expect(bindingReadiness({ enabled: true, connection: { enabled: true, methodKind: 'google', readiness: {
    ready: false, reason: 'Client Secret 不可用' } } }))
    .toEqual({ status: 'warning', text: 'Client Secret 不可用' });
  expect(bindingReadiness({ enabled: true, connection: { enabled: true, methodKind: 'google', readiness: { ready: true } } }))
    .toEqual({ status: 'processing', text: '本地配置就绪，待真实试登录' });
  expect(bindingReadiness({ enabled: false, connection: { enabled: true, methodKind: 'google', readiness: { ready: true } } }))
    .toEqual({ status: 'default', text: '已关闭' });
});
