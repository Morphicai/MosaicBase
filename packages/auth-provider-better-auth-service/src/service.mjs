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
  let changing = false;
  return { get auth() { return auth; }, database,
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
