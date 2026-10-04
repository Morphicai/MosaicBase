import { accountState, authRequest } from './identity-assurance.mjs';
import { createHash, timingSafeEqual } from 'node:crypto';
import { betterAuth } from 'better-auth';
import Sqlite from 'better-sqlite3';
import mysql from 'mysql2/promise';
import { authOptions } from './options.mjs';
import { createSettingsStore } from './settings-store.mjs';
import { applyMethodChange, METHOD_CATALOG, DELIVERY_CATALOG, methodView, methodConfig, deliveryView, deliveryReady, supportsPasskeyOrigin } from './method-catalog.mjs';
import { socialOptions } from './social-options.mjs';

/** Supplier account/session ownership stays private. Platform connects only through standard OIDC. */
export async function createBetterAuthProvider(options) {
  if (!options.secret || options.secret.length < 32 || !options.clientSecret || options.clientSecret.length < 32) throw new Error('Dedicated provider and broker secrets are required');
  if (options.managementKey && options.managementKey.length < 32) throw Error('Dedicated management key must contain at least 32 characters');
  const database = options.database || (options.databaseProvider === 'mysql' ? mysql.createPool({ ...options.mysql, timezone: "Z" }) : new Sqlite(options.sqlitePath));
  const store = await createSettingsStore(options);
  let current = await store.read();
  const build = async settings => betterAuth(authOptions({ ...options, database, authSettings: settings, preparedSocialProviders: await socialOptions(settings, options.socialProviders) }));
  let auth = await build(current.settings), loadedAt = Date.now();
  // The library exposes a SERVER_ONLY admin API, never an anonymous client-registration route.
  const db = await auth.$context;
  const existing = await db.adapter.findOne({ model:'oauthClient',where:[{field:'clientId',value:options.clientId}] });
  if (existing && (existing.clientSecret !== createHash('sha256').update(options.clientSecret).digest('base64url') ||
      JSON.stringify(existing.redirectUris) !== JSON.stringify([options.redirectUri]) || existing.disabled ||
      existing.tokenEndpointAuthMethod !== 'client_secret_post' || existing.requirePKCE !== true)) {
    await store.close();
    if (!options.database) { if (options.databaseProvider === 'mysql') await database.end(); else database.close(); }
    throw new Error('Configured broker client differs from the registered RP; reconcile its configuration before starting');
  }
  // Seed our operator-configured first-party RP through the supported DB adapter.
  // The SERVER_ONLY admin endpoint also requires a supplier session; no synthetic end-user account is created.
  if (!existing) await db.adapter.create({ model:'oauthClient', data:{ clientId:options.clientId,
    clientSecret:createHash('sha256').update(options.clientSecret).digest('base64url'), name:'Optimus Broker',
    scopes:['openid','profile','email'], redirectUris:[options.redirectUri], disabled:false, skipConsent:true,
    tokenEndpointAuthMethod:'client_secret_post', applicationType:'web', requirePKCE:true,
    grantTypes:['authorization_code'], responseTypes:['code'], createdAt:new Date(),updatedAt:new Date() } });

  const snapshot = () => ({ revision: String(current.revision), observedAt: new Date().toISOString(),
    values: { methods: METHOD_CATALOG.map(method => methodView(method, current.settings, options.baseURL)), delivery: DELIVERY_CATALOG.map(item => deliveryView(item, current.settings)) },
    methodRevisions: Object.fromEntries(METHOD_CATALOG.map(method => [method.key, String(methodConfig(current.settings, method.key).revision)])) });
  const currentAccount = async headers => {
    const session = await auth.api.getSession({ headers });
    if (!session?.user || !session.session?.id) { const error = Error('Authentication required'); error.status = 401; throw error; }
    const context = await auth.$context;
    const stored = await context.adapter.findOne({ model: 'session', where: [{ field: 'id', value: session.session.id }] });
    const security = await accountState(context.adapter, options.secret, session.user.id);
    const proofs = JSON.parse(stored?.contactProofs || '[]');
    const recent = stored && new Date(stored.createdAt).getTime() > Date.now() - 300000 && stored.accountSecurityVersion === security.version && proofs.length > 0;
    return { session, security, recent };
  };
  let changing = false;
  return { get auth() { return auth; }, database,
    handle: request => authRequest.run({}, () => auth.handler(request)),
    authorizeBroker: authorization => typeof authorization === 'string' && authorization.startsWith('Basic ') &&
      timingSafeEqual(createHash('sha256').update(authorization).digest(), createHash('sha256').update('Basic ' + Buffer.from(options.clientId + ':' + options.clientSecret).toString('base64')).digest()),
    accountState: async subject => {
      const context = await auth.$context;
      if (typeof subject !== 'string' || !subject || subject.length > 191 || !await context.adapter.findOne({ model: 'user', where: [{ field: 'id', value: subject }] })) throw Error('Account unavailable');
      return accountState(context.adapter, options.secret, subject);
    },
    accountCapabilities: async headers => {
      const { security, recent } = await currentAccount(headers);
      return { hasPassword: !security.autoLinkEligible, canEstablishPassword: security.autoLinkEligible && recent, requiresReauthentication: security.autoLinkEligible && !recent };
    },
    establishPassword: async (headers, password, username) => {
      const { security, recent } = await currentAccount(headers);
      if (!security.autoLinkEligible || !recent || !methodConfig(current.settings, 'username').enabled && !methodConfig(current.settings, 'email').enabled) { const error = Error('Recent verified authentication is required'); error.status = 403; throw error; }
      if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw Error('Invalid password length');
      if (username !== undefined) {
        if (!methodConfig(current.settings, 'username').enabled) throw Error('Username login is unavailable');
        await auth.api.updateUser({ headers, body: { username } });
      } else if (!methodConfig(current.settings, 'email').enabled) throw Error('A username is required');
      await auth.api.setPassword({ headers, body: { newPassword: password } });
      return { established: true, reauthenticationRequired: true };
    },
    // Apple secrets are generated with a 24-hour lifetime and refreshed on traffic well before expiry.
    prepareRuntime: async () => {
      if (Date.now() - loadedAt < 3600000 || changing) return;
      changing = true;
      try { const candidate = await build(current.settings); await candidate.$context; auth = candidate; loadedAt = Date.now(); }
      finally { changing = false; }
    },
    authorizeManagement: authorization => typeof authorization === 'string' && authorization.startsWith('Bearer ') && !!options.managementKey && authorization.length < 8192 &&
      timingSafeEqual(createHash('sha256').update(authorization.slice(7)).digest(), createHash('sha256').update(options.managementKey).digest()),
    publicMethods: () => ({ version: 1, issuer: options.baseURL.replace(/\/$/, '') + '/api/auth', emailVerification: deliveryReady(current.settings, 'mail'),
      recovery: deliveryReady(current.settings, 'mail') && methodConfig(current.settings, 'email').recoveryEnabled,
      methods: snapshot().values.methods.filter(method => method.ready).map(({ methodKey, name, slug, icon, mode, revision, registrationEnabled, interaction }) =>
      ({ methodKey, name, slug, icon, mode, revision, interaction, capabilities: { signIn: true, signUp: methodKey !== 'passkey' && registrationEnabled !== false,
        recovery: ['email', 'username'].includes(methodKey) && deliveryReady(current.settings, 'mail') && methodConfig(current.settings, 'email').recoveryEnabled } })) }),
    readSettings: async () => snapshot(),
    updateSettings: async change => {
      if (changing) { const error = Error('正在保存设置，请稍后重试'); error.status = 409; throw error; }
      if (change?.expectedRevision !== String(current.revision)) { const error = Error('设置已更新，请刷新后重试'); error.status = 409; throw error; }
      changing = true;
      try {
        if (change.operationKey === 'passkey' && change.input?.enabled && !supportsPasskeyOrigin(options.baseURL)) throw Error('Passkey requires a DNS hostname and a secure origin');
        const next = applyMethodChange(current.settings, change.operationKey, change.input);
        const candidate = await build(next);
        await candidate.$context;
        const revision = await store.save(current.revision, next);
        auth = candidate; loadedAt = Date.now(); current = { revision, settings: next }; return snapshot();
      } finally { changing = false; }
    },
    close:async()=>{ await store.close(); if(options.database)return; if(options.databaseProvider==='mysql')await database.end();else database.close(); } };
}
