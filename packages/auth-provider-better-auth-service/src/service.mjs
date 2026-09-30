import { createHash } from 'node:crypto';
import { betterAuth } from 'better-auth';
import Sqlite from 'better-sqlite3';
import mysql from 'mysql2/promise';
import { authOptions } from './options.mjs';

/** Supplier account/session ownership stays private. Platform connects only through standard OIDC. */
export async function createBetterAuthProvider(options) {
  if (!options.secret || options.secret.length < 32 || !options.clientSecret || options.clientSecret.length < 32) throw new Error('Dedicated provider and broker secrets are required');
  const database = options.database || (options.databaseProvider === 'mysql' ? mysql.createPool({ ...options.mysql, timezone: "Z" }) : new Sqlite(options.sqlitePath));
  const auth = betterAuth(authOptions({ ...options, database }));
  // The library exposes a SERVER_ONLY admin API, never an anonymous client-registration route.
  const db = await auth.$context;
  const existing = await db.adapter.findOne({ model:'oauthClient',where:[{field:'clientId',value:options.clientId}] });
  if (existing && (existing.clientSecret !== createHash('sha256').update(options.clientSecret).digest('base64url') ||
      JSON.stringify(existing.redirectUris) !== JSON.stringify([options.redirectUri]) || existing.disabled ||
      existing.tokenEndpointAuthMethod !== 'client_secret_post' || existing.requirePKCE !== true)) {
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

  return { auth, database, close:async()=>{ if(options.database)return; if(options.databaseProvider==='mysql')await database.end();else database.close(); } };
}
