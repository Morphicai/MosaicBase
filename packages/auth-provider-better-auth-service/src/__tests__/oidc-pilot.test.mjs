import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createDatabaseConfig } from '@mosaic-base/database-config';
import { migrateProvider } from '../migrate.mjs';
import { createBetterAuthProvider } from '../service.mjs';
import { providerHttpServer } from '../server.mjs';
const require=createRequire(import.meta.url);
const oidc=require('../../../optimus-api/node_modules/openid-client');

test('real Better Auth publishes RS256 OIDC, signs a PKCE login and keeps its tables private', async()=>{
  const directory=mkdtempSync(join(tmpdir(),'optimus-ba-'));
  const sqlitePath=join(directory,'provider.sqlite');
  const useMysql=process.env.BETTER_AUTH_TEST_MYSQL==='true';
  const databaseConfig=useMysql ? createDatabaseConfig({entities:[],synchronize:false}) : {type:'better-sqlite3',database:sqlitePath};
  await migrateProvider({databaseConfig});
  await migrateProvider({databaseConfig});
  // Allocate a loopback port before fixing the provider issuer.
  const net=await import('node:net');const probe=net.createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const baseURL=`http://127.0.0.1:${port}`,clientSecret=randomBytes(32).toString('hex'),redirectUri='http://localhost:8084/api/auth/callback';
  const options={baseURL,secret:randomBytes(32).toString('hex'),clientId:'optimus-broker',clientSecret,redirectUri,sqlitePath, ...(useMysql ? {databaseProvider:'mysql',mysql:{host:process.env.DATABASE_HOST,port:Number(process.env.DATABASE_PORT||3306),user:process.env.DATABASE_USERNAME,password:process.env.DATABASE_PASSWORD,database:process.env.DATABASE_NAME}} : {})};
  const provider=await createBetterAuthProvider(options);
  const reopened=await createBetterAuthProvider(options);await reopened.close();
  await assert.rejects(()=>createBetterAuthProvider({...options,clientSecret:randomBytes(32).toString('hex')}),/differs from the registered RP/);
  await assert.rejects(()=>createBetterAuthProvider({...options,redirectUri:'http://localhost:8084/wrong'}),/differs from the registered RP/);
  const server=providerHttpServer(provider,{baseURL});await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
  try{
    const config=await oidc.discovery(new URL(baseURL+'/api/auth'), 'optimus-broker',clientSecret,undefined,{execute:[oidc.allowInsecureRequests,oidc.enableNonRepudiationChecks]});
    assert.deepEqual(config.serverMetadata().id_token_signing_alg_values_supported,['RS256']);
    const signup=await fetch(baseURL+'/api/auth/sign-up/email',{method:'POST',headers:{'content-type':'application/json',origin:baseURL},body:JSON.stringify({email:'pilot@example.test',password:'ProbePassword123!',name:'Pilot'})});
    assert.equal(signup.status,200,await signup.clone().text());
    const cookies=signup.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
    const verifier=oidc.randomPKCECodeVerifier(),state=oidc.randomState(),nonce=oidc.randomNonce();
    const url=oidc.buildAuthorizationUrl(config,{response_type:'code',redirect_uri:redirectUri,scope:'openid profile email',state,nonce,code_challenge:await oidc.calculatePKCECodeChallenge(verifier),code_challenge_method:'S256'});
    const authorize=await fetch(url,{headers:{cookie:cookies},redirect:'manual'});
    assert.equal(authorize.status,302,await authorize.clone().text());
    const callback=new URL(authorize.headers.get('location'));
    assert.equal(callback.origin,new URL(redirectUri).origin);
    const tokens=await oidc.authorizationCodeGrant(config,callback,{expectedState:state,expectedNonce:nonce,pkceCodeVerifier:verifier,idTokenExpected:true});
    const claims=tokens.claims();assert.equal(claims.iss,baseURL+'/api/auth');assert.ok(claims.sub);
    const userInfo=await oidc.fetchUserInfo(config,tokens.access_token,claims.sub);assert.equal(userInfo.email,'pilot@example.test');
    const jwks=await (await fetch(baseURL+'/api/auth/jwks')).json();assert.ok(jwks.keys.every(key=>!key.d));
    const tables=useMysql ? (await provider.database.query("SHOW TABLES"))[0].flatMap(row=>Object.values(row)) : provider.database.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name);
    assert.ok(tables.includes('op_ba_user'));assert.ok(tables.includes('op_ba_oauth_client'));assert.ok(!tables.includes('op_biz_client_user'));
    await assert.rejects(()=>oidc.authorizationCodeGrant(config,callback,{expectedState:state,expectedNonce:nonce,pkceCodeVerifier:verifier,idTokenExpected:true}));
  } finally {await new Promise(resolve=>server.close(resolve));await provider.close();rmSync(directory,{recursive:true,force:true});}
});
