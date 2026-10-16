import { IdentityAssurance1733440000003 } from './migrations/1733440000003-IdentityAssurance.mjs';
import 'reflect-metadata';
import { createConnection } from 'typeorm';
import { createDatabaseConfig } from '@mosaic-base/database-config';
import { BetterAuthSchema1733440000000 } from './migrations/1733440000000-BetterAuthSchema.mjs';
import { ManagedAuthentication1733440000001 } from './migrations/1733440000001-ManagedAuthentication.mjs';
import { CommonMethods1733440000002 } from './migrations/1733440000002-CommonMethods.mjs';

export async function migrateProvider(options = {}) {
  const config = options.databaseConfig || createDatabaseConfig({ entities: [], synchronize:false, fallbackSqlitePath:'./data/better-auth.sqlite' });
  const connection = await createConnection({ ...config, name:'better-auth-migration-'+Date.now(), entities:[], synchronize:false,
    migrations:[BetterAuthSchema1733440000000, ManagedAuthentication1733440000001, CommonMethods1733440000002, IdentityAssurance1733440000003] });
  try { await connection.runMigrations({transaction:'each'}); return { migrated:true, engine:config.type }; }
  finally { await connection.close(); }
}
if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  migrateProvider().then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error('Provider migration failed:',error.code || error.message);process.exitCode=1;});
}
