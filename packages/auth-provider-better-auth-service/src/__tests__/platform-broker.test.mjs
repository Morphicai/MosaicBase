import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { createConnection } from 'typeorm';
import { migrateProvider } from '../migrate.mjs';
import { createBetterAuthProvider } from '../service.mjs';
import { providerHttpServer } from '../server.mjs';
const load=createRequire(resolve('../optimus-api/package.json'));
const { createDatabaseConfig }=load('@mosaic-base/database-config');
const apiRoot=resolve('../optimus-api/dist/src');
const api=(name)=>load(join(apiRoot,name));

test('Better Auth proof passes the actual platform RCAM/Session services, with trial and Domain isolation',async()=>{
 process.env.DATABASE_PROVIDER='sqlite';
 const dir=mkdtempSync(join(tmpdir(),'ba-broker-'));let supplier,server,database;
 try{
  const net=await import('node:net');const holder=net.createServer();await new Promise(r=>holder.listen(0,'127.0.0.1',r));const port=holder.address().port;await new Promise(r=>holder.close(r));
  const baseURL=`http://127.0.0.1:${port}`,secret=randomBytes(32).toString('hex'),clientSecret=randomBytes(32).toString('hex'),filename=join(dir,'supplier.sqlite');
  await migrateProvider({databaseConfig:{type:'better-sqlite3',database:filename}});
  supplier=await createBetterAuthProvider({baseURL,secret,clientId:'optimus-broker',clientSecret,redirectUri:'http://localhost:8084/api/auth/callback',sqlitePath:filename});
  server=providerHttpServer(supplier,{baseURL});await new Promise(r=>server.listen(port,'127.0.0.1',r));
  const entity=(name,file)=>api('system/client-auth/entities/'+file+'.entity.js')[name];
  const User=api('business/client-user/entities/client-user.entity.js').ClientUserEntity;
  const Domain=entity('AuthIdentityDomainEntity','auth-identity-domain'),Realm=entity('AuthRealmEntity','auth-realm'),Connection=entity('AuthConnectionEntity','auth-connection'),Binding=entity('AuthRealmConnectionEntity','auth-realm-connection');
  const External=entity('AuthExternalIdentityEntity','auth-external-identity'),Canonical=entity('AuthCanonicalIdentityEntity','auth-canonical-identity'),Identifier=entity('AuthAccountIdentifierEntity','auth-account-identifier'),Audit=entity('AuthIdentifierAuditEntity','auth-identifier-audit'),Local=entity('AuthLocalCredentialEntity','auth-local-credential'),Transaction=entity('AuthTransactionEntity','auth-transaction'),Session=entity('AuthSessionEntity','auth-session');
  const Integration=api('system/client-auth/onboarding/auth-provider-integration.entity.js').AuthProviderIntegrationEntity;
  process.env.SQLITE_DATABASE_PATH=':memory:';
  database=await createConnection({...createDatabaseConfig({entities:[User,Domain,Realm,Connection,Binding,External,Canonical,Identifier,Audit,Local,Transaction,Session,Integration],synchronize:true}),name:'broker-'+randomBytes(3).toString('hex')});
  const repo=(type)=>database.getRepository(type);
  const domain=await repo(Domain).save(repo(Domain).create({domainKey:'pilot',name:'Pilot',enabled:true}));
  const domain2=await repo(Domain).save(repo(Domain).create({domainKey:'separate',name:'Separate',enabled:true}));
  const realm=await repo(Realm).save(repo(Realm).create({realmKey:'pilot',identityDomainId:String(domain.identityDomainId),name:'Pilot',enabled:true}));
  const realm2=await repo(Realm).save(repo(Realm).create({realmKey:'separate',identityDomainId:String(domain2.identityDomainId),name:'Separate',enabled:true}));
  const integration=await repo(Integration).save(repo(Integration).create({integrationKey:'better-local',providerKind:'better-auth',enabled:true,publicConfig:{issuer:baseURL+'/api/auth',clientId:'optimus-broker',redirectUri:'http://localhost:8084/api/auth/callback'},credentialRef:'authcred_probe',credentialVersion:1}));
  const connection=await repo(Connection).save(repo(Connection).create({connectionKey:'better-hosted',driverKey:'generic-oidc',methodKind:'federated',integrationId:String(integration.integrationId),upstreamMethodKey:'hosted-login',enabled:true}));
  for(const r of [realm,realm2])await repo(Binding).save(repo(Binding).create({realmId:String(r.realmId),connectionId:String(connection.connectionId),enabled:true,isDefault:true,displayOrder:0}));
  const {MemoryCacheService}=load('@mosaic-base/cache-contract'),{JwtService}=load('@nestjs/jwt');
  const state=new (api('system/client-auth/auth-state-store.service.js').AuthStateStoreService)(new MemoryCacheService());
  const lookupKey=randomBytes(32).toString('base64');
  const config={get:(key,fallback)=>key==='AUTH_IDENTIFIER_LOOKUP_KEY'?lookupKey:fallback};
  const directory=new (api('system/client-auth/client-identity-directory.service.js').ClientIdentityDirectoryService)(repo(External),repo(Domain),repo(Connection),repo(User),config,{verify:async()=>true});
  const sessions=new (api('system/client-auth/client-session.service.js').ClientSessionService)(repo(Session),repo(Realm),repo(Binding),repo(Domain),repo(Connection),new JwtService({secret:'broker-test-secret'}),config,state,{verify:async()=>true});
  const Registry=api('system/client-auth/providers/auth-provider-registry.service.js').AuthProviderRegistry,registry=new Registry();registry.initialize([new (api('system/client-auth/providers/generic-oidc.provider.js').GenericOidcProvider)()]);
  const credentials={resolve:async()=>({clientSecret})},Source=api('system/client-auth/auth-provider-source.service.js').AuthProviderSourceService,source=new Source(repo(Connection),repo(Integration),credentials);
  const runtime=new (api('system/client-auth/providers/auth-provider-runtime.service.js').AuthProviderRuntimeService)(repo(Connection),repo(Realm),repo(Binding),repo(Transaction),registry,state,credentials,directory,sessions,source);
  const signup=await fetch(baseURL+'/api/auth/sign-up/email',{method:'POST',headers:{origin:baseURL,'content-type':'application/json'},body:JSON.stringify({email:'owner@example.test',password:'ProbePassword123!',name:'Owner'})});assert.equal(signup.status,200);
  const cookie=signup.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
  async function finish(begin){const authorize=await fetch(begin.authorizationUrl,{headers:{cookie},redirect:'manual'});assert.equal(authorize.status,302);const url=new URL(authorize.headers.get('location'));return runtime.completeByProviderState(url.searchParams.get('state'),{code:url.searchParams.get('code')});}
  assert.equal((await runtime.publicConfig('pilot')).methods[0].kind,'federated'); // Publication does not require an administrator trial.
  const trial=await finish(await runtime.beginTrial('pilot','better-hosted'));assert.equal(trial.trialOnly,true);assert.equal(await repo(User).count(),0);assert.equal(await repo(Session).count(),0);
  assert.equal((await runtime.publicConfig('pilot')).methods[0].kind,'federated');
  const first=await finish(await runtime.begin('pilot','better-hosted')),again=await finish(await runtime.begin('pilot','better-hosted'));
  assert.equal(String(first.user.userId),String(again.user.userId));assert.equal(first.user.nickname,'Owner');
  const separate=await finish(await runtime.begin('separate','better-hosted'));assert.notEqual(String(separate.user.userId),String(first.user.userId));
  // Profile email is display data, including email_verified: true; no trusted contact alias is synthesized.
  assert.equal(await repo(Identifier).count(),0);
  const anchor=await repo(Canonical).findOne({where:{identityDomainId:String(domain.identityDomainId)}});
  await repo(Canonical).update({canonicalIdentityId:anchor.canonicalIdentityId},{userId:String(separate.user.userId)});
  const countBefore=await repo(Session).count();
  const conflictingBegin=await runtime.begin('pilot','better-hosted');
  await assert.rejects(()=>finish(conflictingBegin),/canonical|identity/i);
  assert.equal(await repo(Session).count(),countBefore);
  const supplierSession=await (await fetch(baseURL+'/api/auth/get-session',{headers:{cookie}})).json();assert.ok(supplierSession.user);
  await repo(Canonical).update({canonicalIdentityId:anchor.canonicalIdentityId},{userId:String(first.user.userId)});
  await repo(Connection).update({connectionId:connection.connectionId},{enabled:false});assert.ok(await sessions.verifyAccessToken(first.tokens.accessToken));assert.ok(await sessions.rotateRefreshToken(first.tokens.refreshToken));
  await repo(Connection).update({connectionId:connection.connectionId},{sessionVersion:2});assert.equal(await sessions.verifyAccessToken(again.tokens.accessToken),null);
  assert.equal(await repo(User).count(),2);assert.equal(await repo(Canonical).count(),2);
 }finally{await database?.close();if(server)await new Promise(r=>server.close(r));await supplier?.close();rmSync(dir,{recursive:true,force:true});delete process.env.DATABASE_PROVIDER;delete process.env.SQLITE_DATABASE_PATH;}
});
