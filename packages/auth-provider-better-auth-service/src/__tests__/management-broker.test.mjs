import { setup as setupSupplier, mailConfig } from './common-support.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createConnection } from 'typeorm';
import { migrateProvider } from '../migrate.mjs';
import { createBetterAuthProvider } from '../service.mjs';
import { providerHttpServer } from '../server.mjs';
import { ApiClient } from '../../../optimus-cli/src/core/request.mjs';
import { ActorSession } from '../../../optimus-cli/src/core/actor-session.mjs';
import { Redactor } from '../../../optimus-cli/src/core/output.mjs';
import { runCli } from '../../../optimus-cli/src/cli.mjs';
const load = createRequire(resolve('../optimus-api/package.json')), apiRoot = resolve('../optimus-api/dist/src');
const api = path => load(join(apiRoot, path));
const { Test } = load('@nestjs/testing'), { ConfigService } = load('@nestjs/config'), { JwtService } = load('@nestjs/jwt');
const { UnauthorizedException, ForbiddenException } = load('@nestjs/common');
const cookieParser = load('cookie-parser');
const sdkRequire = createRequire(new URL('../../../auth-sdk/package.json', import.meta.url)), { createAuthClient } = sdkRequire('@mosaic-base/auth-sdk');

// Full platform APIs/SQLite/Cookies/CLI + real Better Auth. No external social account is used.
test('management → runtime → directory → publication → exact method → stable platform user → CLI session', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ba-broker-management-')), sqlitePath = join(directory, 'supplier.sqlite');
  const net = await import('node:net'), holder = net.createServer(); await new Promise(resolve => holder.listen(0, '127.0.0.1', resolve)); const supplierPort = holder.address().port; await new Promise(resolve => holder.close(resolve));
  const baseURL = `http://127.0.0.1:${supplierPort}`, clientSecret = randomBytes(32).toString('hex'), managementKey = randomBytes(32).toString('hex');
  await migrateProvider({ databaseConfig: { type: 'better-sqlite3', database: sqlitePath } });
  const messages = [];
  const supplier = await createBetterAuthProvider({ baseURL, secret: randomBytes(32).toString('hex'), clientId: 'optimus-broker', clientSecret, managementKey, redirectUri: 'http://localhost:8084/api/auth/callback', sqlitePath,
    rateLimit: { enabled: false }, mailTransport: { sendMail: async message => messages.push(message) } });
  const server = providerHttpServer(supplier, { baseURL }); await new Promise(resolve => server.listen(supplierPort, '127.0.0.1', resolve));
  let database, app;
  try {
    process.env.DATABASE_PROVIDER = 'sqlite'; process.env.SQLITE_DATABASE_PATH = ':memory:';
    const entity = (name, file) => api('system/client-auth/entities/' + file + '.entity.js')[name];
    const User = api('business/client-user/entities/client-user.entity.js').ClientUserEntity;
    const Domain = entity('AuthIdentityDomainEntity', 'auth-identity-domain'), Realm = entity('AuthRealmEntity', 'auth-realm'), Connection = entity('AuthConnectionEntity', 'auth-connection'), Binding = entity('AuthRealmConnectionEntity', 'auth-realm-connection');
    const External = entity('AuthExternalIdentityEntity', 'auth-external-identity'), Canonical = entity('AuthCanonicalIdentityEntity', 'auth-canonical-identity'), Identifier = entity('AuthAccountIdentifierEntity', 'auth-account-identifier'), Audit = entity('AuthIdentifierAuditEntity', 'auth-identifier-audit'), Local = entity('AuthLocalCredentialEntity', 'auth-local-credential'), Transaction = entity('AuthTransactionEntity', 'auth-transaction'), Session = entity('AuthSessionEntity', 'auth-session'), Credential = entity('AuthCredentialEntity', 'auth-credential');
    const Integration = api('system/client-auth/onboarding/auth-provider-integration.entity.js').AuthProviderIntegrationEntity, Run = api('system/client-auth/onboarding/auth-onboarding-run.entity.js').AuthOnboardingRunEntity, Plan = api('system/client-auth/onboarding/auth-onboarding-plan.entity.js').AuthOnboardingPlanEntity, Service = api('system/service-ops/service-registry.entity.js').ServiceRegistryEntity;
    const { createDatabaseConfig } = load('@mosaic-base/database-config');
    database = await createConnection({ ...createDatabaseConfig({ entities: [User, Domain, Realm, Connection, Binding, External, Canonical, Identifier, Audit, Local, Transaction, Session, Credential, Integration, Run, Plan, Service], synchronize: true }), name: 'managed-ba-' + randomBytes(4).toString('hex') });
    const repo = type => database.getRepository(type), logs = [], operationLogs = { createLog: async value => { logs.push(value); } };
    const deployment = { AUTH_SECRET_ENCRYPTION_KEY: randomBytes(32).toString('base64'), AUTH_IDENTIFIER_LOOKUP_KEY: randomBytes(32).toString('base64'), CLIENT_USER_JWT_SECRET: 'fixture-session-signing-secret',
      AUTH_DEFAULT_BETTER_AUTH_URL: baseURL, AUTH_DEFAULT_BETTER_AUTH_CLIENT_ID: 'optimus-broker', AUTH_DEFAULT_BETTER_AUTH_CLIENT_SECRET: clientSecret, AUTH_DEFAULT_BETTER_AUTH_MANAGEMENT_KEY: managementKey };
    const config = { get: (key, fallback) => deployment[key] ?? fallback };
    const Catalog = api('system/client-auth/onboarding/provider-onboarding.registry.js').ProviderOnboardingRegistry, catalog = new Catalog();
    const Credentials = api('system/client-auth/auth-credential.service.js').AuthCredentialService, credentials = new Credentials(repo(Credential), config, operationLogs);
    const Source = api('system/client-auth/auth-provider-source.service.js').AuthProviderSourceService, sources = new Source(repo(Connection), repo(Integration), credentials, catalog);
    const { MemoryCacheService } = load('@mosaic-base/cache-contract');
    const State = api('system/client-auth/auth-state-store.service.js').AuthStateStoreService, state = new State(new MemoryCacheService());
    const Registry = api('system/client-auth/providers/auth-provider-registry.service.js').AuthProviderRegistry, registry = new Registry();
    const AccountSecurity = api('system/client-auth/auth-account-security.service.js').AuthAccountSecurityService, accountSecurity = new AccountSecurity(registry, sources);
    const Directory = api('system/client-auth/client-identity-directory.service.js').ClientIdentityDirectoryService, identity = new Directory(repo(External), repo(Domain), repo(Connection), repo(User), config, accountSecurity);
    const Sessions = api('system/client-auth/client-session.service.js').ClientSessionService, sessions = new Sessions(repo(Session), repo(Realm), repo(Binding), repo(Domain), repo(Connection), new JwtService({ secret: deployment.CLIENT_USER_JWT_SECRET }), config, state, accountSecurity);

    registry.initialize([new (api('system/client-auth/providers/generic-oidc.provider.js').GenericOidcProvider)(), new (api('system/client-auth/providers/better-auth-oidc.provider.js').BetterAuthOidcProvider)()]);
    const Control = api('system/client-auth/auth-control-plane.service.js').AuthControlPlaneService, control = new Control(repo(Connection), repo(Realm), repo(Binding), repo(Domain), repo(Service), operationLogs, sessions, credentials, registry, sources);
    const Managed = api('system/client-auth/onboarding/auth-provider-integration.service.js').AuthProviderIntegrationService, managed = new Managed(repo(Integration), repo(Run), repo(Plan), credentials, catalog, control, operationLogs, sources);
    const Default = api('system/client-auth/onboarding/default-better-auth.service.js').DefaultBetterAuthService, defaults = new Default(config, managed, control, credentials, repo(Integration), repo(Realm), repo(Binding), repo(Connection));
    const Runtime = api('system/client-auth/providers/auth-provider-runtime.service.js').AuthProviderRuntimeService, runtime = new Runtime(repo(Connection), repo(Realm), repo(Binding), repo(Transaction), registry, state, credentials, identity, sessions, sources);
    const domain = await control.createIdentityDomain({ domainKey: 'fixture', name: 'Fixture' }); await control.createRealm({ realmKey: 'default-client', name: 'Fixture', identityDomainId: String(domain.identityDomainId) });
    const OnboardingController = api('system/client-auth/onboarding/auth-onboarding.controller.js').AuthOnboardingController, AuthController = api('system/client-auth/auth-provider.controller.js').AuthProviderController;
    const Enrollment = api('system/client-auth/providers/local-password-enrollment.service.js').LocalPasswordEnrollmentService;
    const module = await Test.createTestingModule({ controllers: [OnboardingController, AuthController], providers: [
      { provide: Catalog, useValue: catalog }, { provide: Managed, useValue: managed }, { provide: Default, useValue: defaults }, { provide: Runtime, useValue: runtime },
      { provide: Sessions, useValue: sessions }, { provide: Enrollment, useValue: {} }, { provide: ConfigService, useValue: config },
    ] }).compile();
    app = module.createNestApplication(); app.setGlobalPrefix('api'); app.use(cookieParser());
    app.useGlobalGuards({ canActivate(context) { const req = context.switchToHttp().getRequest(); if (!req.path.startsWith('/api/auth/onboarding/')) return true;
      if (!req.headers.authorization) throw new UnauthorizedException(); if (req.headers.authorization !== 'Bearer fixture-admin') throw new ForbiddenException(); req.user = { id: 'fixture-admin' }; return true; } });
    await app.listen(0, '127.0.0.1'); const origin = `http://127.0.0.1:${app.getHttpServer().address().port}`;
    const target = { name: 'fixture', origin, stateDirectory: join(directory, 'cli') }, redactor = new Redactor(), adminActor = new ActorSession(target, 'admin', redactor); adminActor.setBearer('fixture-admin');
    const admin = new ApiClient({ target, session: adminActor, redactor });
    const adminCall = async (method, path, body) => { const result = await admin.request(method, path, body); assert.ok([200, 201].includes(result.httpStatus)); assert.equal(result.businessCode, 200); return result.data; };
    assert.equal((await fetch(origin + '/api/auth/onboarding/default-better-auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
    const pairing = await adminCall('POST', '/api/auth/onboarding/default-better-auth', {}); assert.equal(pairing.isDefault, true);
    const source = pairing.sourceKey, root = '/api/auth/onboarding/integrations/' + source;
    assert.equal((await adminCall('POST', '/api/auth/onboarding/default-better-auth', {})).connectionKey, pairing.connectionKey);
    assert.equal(await repo(Integration).count(), 1);
    const settings = await adminCall('GET', root + '/settings');
    await adminCall('POST', root + '/settings', { operationKey: 'configure', expectedRevision: settings.revision, input: { key: 'google', values: { enabled: true, clientId: 'fixture-google-id', clientSecret: 'fixture-google-secret' } } });
    const directoryResult = await adminCall('GET', root + '/methods'); assert.ok(directoryResult.methods.find(method => method.methodKey === 'google' && method.supported));
    const imported = await adminCall('POST', root + '/methods/email/import', {}), google = await adminCall('POST', root + '/methods/google/import', {});
    const emailConnection = await repo(Connection).findOneOrFail({ where: { connectionKey: imported.connectionKey } });
    await control.bindConnection('default-client', { connectionId: String(emailConnection.connectionId), enabled: true });
    const googleConnection = await repo(Connection).findOneOrFail({ where: { connectionKey: google.connectionKey } });
    await control.bindConnection('default-client', { connectionId: String(googleConnection.connectionId), enabled: true });
    const actor = new ActorSession(target, 'user', redactor), client = new ApiClient({ target, session: actor, redactor }), auth = createAuthClient({ realmKey: 'default-client', transport: client.authTransport() });
    const configResult = await auth.getConfig(); assert.equal(configResult.error, null); assert.ok(configResult.data.methods.find(method => method.slug === 'google'));
    async function supplierLogin(authorizationUrl, email) {
      const redirect = await fetch(authorizationUrl, { redirect: 'manual' }); const loginPage = new URL(redirect.headers.get('location'), baseURL);
      const signed = await fetch(baseURL + '/api/auth/sign-in/email', { method: 'POST', headers: { origin: baseURL, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'ProbePassword123!', oauth_query: loginPage.search.slice(1) }) });
      assert.equal(signed.status, 200); return new URL((await signed.json()).url, baseURL);
    }
    // Establish the password account with actual mailbox verification before later OTP login.
    const initialConfigure = async (key, values) => adminCall('POST', root + '/settings', { operationKey: 'configure', expectedRevision: (await adminCall('GET', root + '/settings')).revision, input: { key, values } });
    await initialConfigure('delivery-mail', { enabled: true, host: 'smtp.example.test', port: 587, user: 'fixture', smtpPass: 'private-fixture-smtp', from: 'auth@example.test' });
    await initialConfigure('email', { enabled: true, requireVerification: true });
    const signedUp = await fetch(baseURL + '/api/auth/sign-up/email', { method: 'POST', headers: { origin: baseURL, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'fixture-user@example.test', password: 'ProbePassword123!', name: 'Fixture User' }) }); assert.equal(signedUp.status, 200);
    const initialVerification = new URL(messages.at(-1).text.match(/https?:\/\/[^\s]+/)[0]);
    assert.equal((await fetch(initialVerification, { redirect: 'manual' })).status, 302);
    const begun = await auth.begin({ connectionKey: imported.connectionKey }); assert.equal(begun.error, null);
    const callback = await supplierLogin(begun.data.authorizationUrl, 'fixture-user@example.test');
    const completed = await client.request('GET', callback.pathname + callback.search); assert.equal(completed.httpStatus, 302);
    const session = await client.request('GET', '/api/auth/session'); assert.equal(session.data.authenticated, true); const userId = session.data.user.userId; assert.match(userId, /^[0-9a-f-]{36}$/);
    await actor.run(async () => {}, { load: false });
    let output = '';
    const env = { OPTIMUS_CLI_ORIGIN: origin, OPTIMUS_CLI_TARGET: target.name, OPTIMUS_CLI_STATE_DIR: target.stateDirectory };
    const cli = async args => { output = ''; assert.equal(await runCli([...args, '--as', 'user', '--json'], { env, stdout: { write: chunk => { output += chunk; } } }), 0); const result = JSON.parse(output); assert.equal(result.businessCode, 200); return result.data; };
    assert.equal((await cli(['auth', 'session'])).user.userId, userId); assert.equal((await cli(['auth', 'refresh'])).user.userId, userId);
    await cli(['auth', 'logout']); assert.equal((await cli(['auth', 'session'])).authenticated, false);
    const hosted = await auth.begin({ connectionKey: pairing.connectionKey }); assert.equal(hosted.error, null);
    const again = await supplierLogin(hosted.data.authorizationUrl, 'fixture-user@example.test');
    assert.equal((await client.request('GET', again.pathname + again.search)).httpStatus, 302);
    assert.equal((await client.request('GET', '/api/auth/session')).data.user.userId, userId);
    await client.request('POST', '/api/auth/session/logout');
    const invalidBegin = await auth.begin({ connectionKey: google.connectionKey }); assert.equal(invalidBegin.error, null);
    const wrong = await supplierLogin(invalidBegin.data.authorizationUrl, 'fixture-user@example.test');
    const rejected = await fetch(origin + wrong.pathname + wrong.search, { redirect: 'manual' }); assert.equal(rejected.status, 400);
    const beforeSessions = await repo(Session).count(), staleBegin = await auth.begin({ connectionKey: imported.connectionKey });
    assert.equal(staleBegin.error, null);
    const current = await adminCall('GET', root + '/settings');
    const changed = await adminCall('POST', root + '/settings', { operationKey: 'configure', expectedRevision: current.revision, input: { key: 'email', values: { enabled: true, registrationEnabled: true } } });
    const changedCallback = await supplierLogin(staleBegin.data.authorizationUrl, 'fixture-user@example.test');
    assert.equal((await fetch(origin + changedCallback.pathname + changedCallback.search, { redirect: 'manual' })).status, 400);
    assert.equal(await repo(Session).count(), beforeSessions);
    const disabled = await adminCall('POST', root + '/settings', { operationKey: 'configure', expectedRevision: changed.revision, input: { key: 'email', values: { enabled: false } } });
    await adminCall('GET', root + '/methods');
    assert.ok(!(await runtime.publicConfig('default-client')).methods.some(method => method.connectionKey === imported.connectionKey));
    assert.equal((await auth.begin({ connectionKey: imported.connectionKey })).error.status, 400); // Even a cached SDK config cannot bypass supplier shutdown.
    await adminCall('POST', root + '/settings', { operationKey: 'configure', expectedRevision: disabled.revision, input: { key: 'email', values: { enabled: true } } });
    const configure = async (key, values) => adminCall('POST', root + '/settings', { operationKey: 'configure', expectedRevision: (await adminCall('GET', root + '/settings')).revision, input: { key, values } });
    await configure('delivery-mail', { enabled: true, host: 'smtp.example.test', port: 587, user: 'fixture', smtpPass: 'private-fixture-smtp', from: 'auth@example.test' });
    await configure('email-otp', { enabled: true });
    const discovered = await adminCall('GET', root + '/methods');
    assert.ok(discovered.methods.find(method => method.methodKey === 'email-otp' && method.supported));
    const otpPath = await adminCall('POST', root + '/methods/email-otp/import', {});
    const otpConnection = await repo(Connection).findOneOrFail({ where: { connectionKey: otpPath.connectionKey } });
    await control.bindConnection('default-client', { connectionId: String(otpConnection.connectionId), enabled: true });
    await auth.getConfig();
    const otpBegin = await auth.begin({ connectionKey: otpPath.connectionKey }); assert.equal(otpBegin.error, null);
    const otpRedirect = await fetch(otpBegin.data.authorizationUrl, { redirect: 'manual' });
    const otpLoginPage = new URL(otpRedirect.headers.get('location'), baseURL);
    const otpHeaders = { origin: baseURL, 'content-type': 'application/json' }, email = 'fixture-user@example.test';
    assert.equal((await fetch(baseURL + '/api/auth/email-otp/send-verification-otp', { method: 'POST', headers: otpHeaders, body: JSON.stringify({ email, type: 'sign-in' }) })).status, 200);
    const code = messages.at(-1).text.match(/\b\d{6}\b/)[0];
    const otpSigned = await fetch(baseURL + '/api/auth/sign-in/email-otp', { method: 'POST', headers: otpHeaders, body: JSON.stringify({ email, otp: code, oauth_query: otpLoginPage.search.slice(1) }) });
    assert.equal(otpSigned.status, 200); const otpResult = await otpSigned.json();
    let otpUrl = otpResult.url;
    if (!otpUrl) {
      const consent = await fetch(baseURL + '/api/auth/oauth2/consent', { method: 'POST', headers: { ...otpHeaders, cookie: otpSigned.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') }, body: JSON.stringify({ accept: true, oauth_query: otpLoginPage.search.slice(1) }) });
      assert.equal(consent.status, 200); otpUrl = (await consent.json()).url;
    }
    const otpCallback = new URL(otpUrl, baseURL);
    assert.equal((await client.request('GET', otpCallback.pathname + otpCallback.search)).httpStatus, 302);
    assert.equal((await client.request('GET', '/api/auth/session')).data.user.userId, userId);
    await client.request('POST', '/api/auth/session/logout');
    // End-to-end security lifecycle: resetting the supplier password invalidates platform access and refresh.
    await configure('email', { enabled: true, recoveryEnabled: true });
    const beforeReset = await auth.begin({ connectionKey: imported.connectionKey });
    const beforeResetCallback = await supplierLogin(beforeReset.data.authorizationUrl, 'fixture-user@example.test');
    assert.equal((await client.request('GET', beforeResetCallback.pathname + beforeResetCallback.search)).httpStatus, 302);
    assert.equal((await client.request('GET', '/api/auth/session')).data.user.userId, userId);
    const guardedSession = (await repo(Session).find({ where: { userId, status: 'active' } })).at(-1);
    assert.ok(guardedSession.metadata.accountSecurity, 'Managed sessions must contain the admitted account security state');
    assert.equal((await fetch(baseURL + '/api/auth/request-password-reset', { method: 'POST', headers: otpHeaders, body: JSON.stringify({ email, redirectTo: baseURL + '/reset-password' }) })).status, 200);
    const resetLink = new URL(messages.at(-1).text.match(/https?:\/\/[^\s]+/)[0]);
    const resetRedirect = await fetch(resetLink, { redirect: 'manual' });
    const resetCode = new URL(resetRedirect.headers.get('location')).searchParams.get('token');
    const newPassword = 'ResetPassword456!';
    assert.equal((await fetch(baseURL + '/api/auth/reset-password', { method: 'POST', headers: otpHeaders, body: JSON.stringify({ token: resetCode, newPassword }) })).status, 200);
    assert.notEqual((await supplier.accountState(guardedSession.metadata.accountSecurity.subject)).version, guardedSession.metadata.accountSecurity.version);
    assert.equal((await client.request('POST', '/api/auth/session/refresh')).businessCode, 401);
    assert.equal((await client.request('GET', '/api/auth/session')).data.authenticated, false);
    const afterReset = await auth.begin({ connectionKey: imported.connectionKey });
    const afterResetRedirect = await fetch(afterReset.data.authorizationUrl, { redirect: 'manual' });
    const afterResetLogin = new URL(afterResetRedirect.headers.get('location'), baseURL);
    const newSigned = await fetch(baseURL + '/api/auth/sign-in/email', { method: 'POST', headers: otpHeaders, body: JSON.stringify({ email, password: newPassword, oauth_query: afterResetLogin.search.slice(1) }) });
    assert.equal(newSigned.status, 200);
    const afterResetCallback = new URL((await newSigned.json()).url, baseURL);
    assert.equal((await client.request('GET', afterResetCallback.pathname + afterResetCallback.search)).httpStatus, 302);
    assert.equal((await client.request('GET', '/api/auth/session')).data.user.userId, userId);
    await client.request('POST', '/api/auth/session/logout');
    assert.equal(await repo(User).count(), 1);
    // A second deployed adapter and a separate issuer consume the same protocol without platform brand branches.
    const second = await setupSupplier();
    try {
      await second.change('delivery-mail', mailConfig); await second.change('email-otp', { enabled: true });
      const baseAdapter = catalog.get('better-auth');
      catalog.register({ ...baseAdapter, manifest: { ...baseAdapter.manifest, providerKind: 'custom-auth', identityEvidenceCapability: { protocol: 'optimus-oidc-evidence/v1', sources: { email: 'custom-email', phone: 'custom-phone' } } } });
      const secondSource = await adminCall('POST', '/api/auth/onboarding/sources', { providerKind: 'custom-auth', displayName: 'Second Supplier', values: { serviceUrl: second.baseURL, clientId: second.options.clientId, clientSecret: second.options.clientSecret, redirectUri: second.options.redirectUri } });
      const secondRoot = '/api/auth/onboarding/integrations/' + secondSource.sourceKey;
      const secondPath = await adminCall('POST', secondRoot + '/methods/email-otp/import', {});
      const secondConnection = await repo(Connection).findOneOrFail({ where: { connectionKey: secondPath.connectionKey } });
      await control.bindConnection('default-client', { connectionId: String(secondConnection.connectionId), enabled: true });
      await control.updateIdentityDomainLinkPolicy('fixture', { policy: { version: 1, trustedEmailSources: ['google-id-token','better-auth-email','custom-email'], autoLinkEmailSources: ['better-auth-email','custom-email'], trustedPhoneSources: ['better-auth-phone','custom-phone'], unverifiedEmailAction: 'pending' } });
      await auth.getConfig();
      async function otpAcross(connectionKey, address, supplierURL, mailbox) {
        const begin = await auth.begin({ connectionKey }); assert.equal(begin.error, null);
        const start = await fetch(begin.data.authorizationUrl, { redirect: 'manual' }); const page = new URL(start.headers.get('location'), supplierURL);
        const headers = { origin: supplierURL, 'content-type': 'application/json' };
        assert.equal((await fetch(supplierURL + '/api/auth/email-otp/send-verification-otp', { method: 'POST', headers, body: JSON.stringify({ email: address, type: 'sign-in' }) })).status, 200);
        const code = mailbox.at(-1).text.match(/\b\d{6}\b/)[0];
        const signed = await fetch(supplierURL + '/api/auth/sign-in/email-otp', { method: 'POST', headers, body: JSON.stringify({ email: address, otp: code, oauth_query: page.search.slice(1) }) });
        assert.equal(signed.status, 200); const result = await signed.json(); let url = result.url;
        if (!url) { const consent = await fetch(supplierURL + '/api/auth/oauth2/consent', { method: 'POST', headers: { ...headers, cookie: signed.headers.getSetCookie().map(item => item.split(';')[0]).join('; ') }, body: JSON.stringify({ accept: true, oauth_query: page.search.slice(1) }) }); assert.equal(consent.status, 200); url = (await consent.json()).url; }
        const callback = new URL(url, supplierURL); return client.request('GET', callback.pathname + callback.search);
      }
      const sharedEmail = 'shared-mailbox@example.test';
      assert.equal((await otpAcross(otpPath.connectionKey, sharedEmail, baseURL, messages)).httpStatus, 302);
      const sharedUser = (await client.request('GET', '/api/auth/session')).data.user.userId;
      await client.request('POST', '/api/auth/session/logout');
      assert.equal((await otpAcross(secondPath.connectionKey, sharedEmail, second.baseURL, second.messages)).httpStatus, 302);
      assert.equal((await client.request('GET', '/api/auth/session')).data.user.userId, sharedUser);
      assert.equal(await repo(User).count(), 2);
      await client.request('POST', '/api/auth/session/logout');
      // An existing password credential does not become auto-linkable by completing email OTP.
      await otpAcross(otpPath.connectionKey, email, baseURL, messages);
      await client.request('POST', '/api/auth/session/logout');
      await otpAcross(secondPath.connectionKey, email, second.baseURL, second.messages);
      assert.equal((await client.request('GET', '/api/auth/session')).data.authenticated, false);
      assert.equal(await repo(User).count(), 2);
    } finally { await second.close(); }
 assert.equal(await repo(Local).count(), 0);
    assert.ok(!JSON.stringify(redactor.sanitize(admin.calls)).includes('fixture-google-secret')); assert.ok(!JSON.stringify(logs).includes('fixture-google-secret'));
    auth.dispose();
  } finally { await app?.close(); await database?.close(); await new Promise(resolve => server.close(resolve)); await supplier.close(); await rm(directory, { recursive: true, force: true }); delete process.env.DATABASE_PROVIDER; delete process.env.SQLITE_DATABASE_PATH; }
});
