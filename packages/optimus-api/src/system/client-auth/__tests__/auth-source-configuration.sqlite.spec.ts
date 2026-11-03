import "reflect-metadata";
import { randomBytes } from "crypto";
import { createConnection, Connection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthCredentialEntity } from "../entities/auth-credential.entity";
import { AuthTransactionEntity } from "../entities/auth-transaction.entity";
import { AuthApplicationEntity } from "../entities/auth-application.entity";
import { AuthProviderIntegrationEntity } from "../onboarding/auth-provider-integration.entity";
import { AuthOnboardingRunEntity } from "../onboarding/auth-onboarding-run.entity";
import { AuthOnboardingPlanEntity } from "../onboarding/auth-onboarding-plan.entity";
import { ServiceRegistryEntity } from "../../service-ops/service-registry.entity";
import { AuthCredentialService } from "../auth-credential.service";
import { AuthProviderSourceService } from "../auth-provider-source.service";
import { AuthControlPlaneService } from "../auth-control-plane.service";
import { AuthProviderIntegrationService } from "../onboarding/auth-provider-integration.service";
import { ProviderOnboardingRegistry } from "../onboarding/provider-onboarding.registry";
import { AuthStateStoreService } from "../auth-state-store.service";
import { MemoryCacheService } from "@mosaic-base/cache-contract";

describe("source configuration with actual encrypted SQLite persistence", () => {
    let database:Connection, managed:AuthProviderIntegrationService, control:AuthControlPlaneService, sources:AuthProviderSourceService, credentials:AuthCredentialService;
    const fetchBefore=global.fetch;
    beforeEach(async()=>{
        process.env.DATABASE_PROVIDER="sqlite"; process.env.SQLITE_DATABASE_PATH=":memory:";
        database=await createConnection({...createDatabaseConfig({entities:[ClientUserEntity,AuthConnectionEntity,AuthExternalIdentityEntity,AuthRealmEntity,AuthRealmConnectionEntity,
            AuthIdentityDomainEntity,AuthCredentialEntity,AuthProviderIntegrationEntity,AuthOnboardingRunEntity,AuthOnboardingPlanEntity,AuthTransactionEntity, AuthApplicationEntity,ServiceRegistryEntity],synchronize:true}),name:"source-"+Math.random()} as any);
        const repository=<T>(type:any)=>database.getRepository<T>(type);
        const logs={createLog:jest.fn(async()=>undefined)} as any;
        const encryptionKey=randomBytes(32).toString("base64");
        credentials=new AuthCredentialService(repository(AuthCredentialEntity),{get:()=>encryptionKey} as any,logs);
        sources=new AuthProviderSourceService(repository(AuthConnectionEntity),repository(AuthProviderIntegrationEntity),credentials);
        control=new AuthControlPlaneService(repository(AuthConnectionEntity),repository(AuthRealmEntity),repository(AuthRealmConnectionEntity),repository(AuthIdentityDomainEntity),
            repository(ServiceRegistryEntity),logs,{revokeByRealmConnection:async()=>undefined,revokeByConnection:async()=>undefined} as any,credentials,{has:()=>true} as any,sources,
            {invalidate:async()=>undefined} as any);
        managed=new AuthProviderIntegrationService(repository(AuthProviderIntegrationEntity),repository(AuthOnboardingRunEntity),repository(AuthOnboardingPlanEntity),credentials,
            new ProviderOnboardingRegistry(),control,logs,sources,{invalidate:async()=>undefined} as any);
        const domain=await control.createIdentityDomain({domainKey:"members",name:"Members"});
        for(const realmKey of ["shop","content"])await control.createRealm({realmKey,name:realmKey,identityDomainId:String(domain.identityDomainId)});
    });
    afterEach(async()=>{global.fetch=fetchBefore;await database.close();delete process.env.DATABASE_PROVIDER;delete process.env.SQLITE_DATABASE_PATH;});

    it("creates one Auth0 source without management credentials and reuses a verified path across projects",async()=>{
        global.fetch=jest.fn(async(url:any)=>({ok:true,json:async()=>String(url).endsWith('/jwks') ? {keys:[{kty:'RSA',use:'sig',kid:'fixture'}]} :
            {issuer:'https://tenant.auth0.com/',authorization_endpoint:'https://tenant.auth0.com/authorize',token_endpoint:'https://tenant.auth0.com/token',jwks_uri:'https://tenant.auth0.com/jwks',id_token_signing_alg_values_supported:['RS256']}})) as any;
        const values={issuer:"https://tenant.auth0.com/",clientId:"login-app",clientSecret:"runtime-value",redirectUri:"http://localhost:8084/api/auth/callback",connection:"google-oauth2"};
        const created=await managed.createSource({providerKind:"auth0",displayName:"主认证",values});
        expect(created.sourceKey).toMatch(/^auth0-/);
        expect(JSON.stringify(created)).not.toContain("runtime-value");expect(JSON.stringify(created)).not.toContain("management-value");
        const row=await database.getRepository(AuthProviderIntegrationEntity).findOneOrFail({where:{integrationKey:created.sourceKey}});
        expect(row.provisioningCredentialRef).toBeNull();
        expect(await credentials.resolve(row.credentialRef)).toEqual({clientSecret:"runtime-value"});
        expect(JSON.stringify(await database.getRepository(AuthCredentialEntity).find())).not.toContain("runtime-value");
        const imported=await managed.importMethod(created.sourceKey,"google-oauth2",{});
        const path=await database.getRepository(AuthConnectionEntity).findOneOrFail({where:{connectionKey:imported.connectionKey}});
        expect(await database.getRepository(AuthRealmConnectionEntity).count()).toBe(0);
        await control.bindConnection("shop",{connectionId:String(path.connectionId),enabled:false});
        await expect(control.updateBinding("shop",path.connectionKey,{enabled:true})).resolves.toBeDefined();
        // Fixture records a successful provider trial; this verifies publication semantics, not live OAuth.
        const fingerprint=(await sources.resolve(path,{trialOnly:true})).configFingerprint;
        await sources.recordSuccessfulAuth(path,fingerprint);
        await control.updateBinding("shop",path.connectionKey,{enabled:true,bindingConfig:{displayName:"Google · 主认证"}});
        await control.bindConnection("content",{connectionId:String(path.connectionId),enabled:true});
        expect(await database.getRepository(AuthConnectionEntity).count()).toBe(1);
        expect(await database.getRepository(AuthCredentialEntity).count()).toBe(1);
        const {clientSecret,...publicValues}=values;
        await managed.configureSource("integration",created.sourceKey,{displayName:"更新显示名称",values:publicValues});
        const after=await database.getRepository(AuthConnectionEntity).findOneOrFail({where:{connectionId:path.connectionId}});
        expect((await sources.resolve(after)).configFingerprint).toBe(fingerprint);
        expect((await database.getRepository(AuthProviderIntegrationEntity).findOneOrFail({where:{integrationKey:created.sourceKey}})).displayName).toBe("更新显示名称");
        await expect(managed.configureSource("integration",created.sourceKey,{displayName:"changed",values:{...publicValues,clientId:"another-app"}})).rejects.toThrow("身份来源和登录应用已固定");
    });

    it("derives Supabase endpoints and reports missing public settings without a management request", async () => {
        const values = { projectUrl:'https://abcdefghijklmnopqrst.supabase.co', clientKey:'sb_publishable_fixture', redirectUri:'http://localhost:8084/api/auth/callback' };
        global.fetch = jest.fn(async () => { throw new Error('offline'); });
        const created = await managed.createSource({ providerKind:'supabase', displayName:'产品账号', values });
        const directory = await managed.methodDirectory(created.sourceKey);
        expect(directory.integration.syncStatus).toBe('unknown');
        expect(directory.integration.provisioningCredentialRef).toBeNull();
        expect(directory.integration.publicConfig).toMatchObject({ issuer:values.projectUrl+'/auth/v1', jwksUrl:values.projectUrl+'/auth/v1/.well-known/jwks.json' });
        expect(await database.getRepository(AuthRealmConnectionEntity).count()).toBe(0);
    });

    it("derives the Better Auth issuer from its service origin and keeps confidential RP credentials write-only",async()=>{
        const created=await managed.createSource({providerKind:"better-auth",displayName:"自建认证",values:{serviceUrl:"http://127.0.0.1:8106",clientId:"optimus-broker",clientSecret:"fixture-rp-secret",redirectUri:"http://localhost:8084/api/auth/callback"}});
        expect(created.source.publicConfig).toMatchObject({issuer:"http://127.0.0.1:8106/api/auth",clientId:"optimus-broker"});
        expect(JSON.stringify(created)).not.toContain("fixture-rp-secret");
        await expect(managed.createSource({providerKind:"better-auth",displayName:"missing",values:{serviceUrl:"http://127.0.0.1:8106",clientId:"optimus-broker",redirectUri:"http://localhost:8084/api/auth/callback"}})).rejects.toThrow("请补齐来源配置");
    });

    it("does not advertise an undeployed Runtime Driver as platform support",async()=>{
        const created=await managed.createSource({providerKind:"oidc",displayName:"托管认证",values:{issuer:"https://idp.example",clientId:"app",redirectUri:"http://localhost:8084/api/auth/callback"}});
        (control as any).providerRegistry.has=()=>false;
        const directory=await managed.methodDirectory(created.sourceKey);
        expect(directory.methods[0]).toMatchObject({supported:false,unsupportedReason:"runtime_driver_unavailable"});
        await expect(managed.importMethod(created.sourceKey,"hosted-login",{})).rejects.toThrow("deployed adapter");
    });

    it("preserves the revocation epoch through archive/restore and rejects old Runtime trial evidence",async()=>{
        const created=await managed.createSource({providerKind:"oidc",displayName:"归档验收",values:{issuer:"https://idp.example",clientId:"app",redirectUri:"http://localhost:8084/api/auth/callback"}});
        const imported=await managed.importMethod(created.sourceKey,"hosted-login",{});
        const repository=database.getRepository(AuthConnectionEntity);
        const path=await repository.findOneOrFail({where:{connectionKey:imported.connectionKey}});
        const source=await sources.resolve(path,{trialOnly:true});await sources.recordSuccessfulAuth(path,source.configFingerprint);
        expect(await sources.check(path)).toMatchObject({signIn:"passed"});
        await control.archiveConnection(path.connectionKey);
        const archived=await repository.findOneOrFail({where:{connectionKey:path.connectionKey}});
        expect(archived.sessionVersion).toBe(path.sessionVersion+1);
        expect(archived.archivedAt).not.toBeNull();
        await control.restoreConnection(path.connectionKey);await control.setConnectionStatus(path.connectionKey,true,undefined,"pause");
        const restored=await repository.findOneOrFail({where:{connectionKey:path.connectionKey}});
        expect(restored.sessionVersion).toBe(archived.sessionVersion);
        await expect(sources.resolve(restored)).resolves.toBeDefined();
        expect(await sources.check(restored)).toMatchObject({signIn:"pending"});
    });

    it("rejects consumption policy on the source layer and enforces method-level uniqueness and enforced-SSO gating",async()=>{
        global.fetch=jest.fn(async(url:any)=>{
            const address=String(url);
            if(address.endsWith("/jwks"))return{ok:true,json:async()=>({keys:[{kty:"RSA",use:"sig",kid:"fixture"}]})};
            const issuer=address.replace("/.well-known/openid-configuration","");
            return{ok:true,json:async()=>({issuer,authorization_endpoint:issuer+"/authorize",token_endpoint:issuer+"/token",jwks_uri:issuer+"/jwks",id_token_signing_alg_values_supported:["RS256"]})};
        }) as any;
        const base={issuer:"https://idp-one.example",clientId:"app-one",clientSecret:"secret-one",redirectUri:"http://localhost:8084/api/auth/callback"};
        // 来源层拒收消费策略(P1/D2):loginDomains/ssoEnforced 在来源字段白名单中已不存在
        await expect(managed.createSource({providerKind:"oidc",displayName:"租户零",values:{...base,loginDomains:"corp.example"}})).rejects.toThrow("未知字段");
        await expect(managed.createSource({providerKind:"oidc",displayName:"租户零",values:{...base,ssoEnforced:true}})).rejects.toThrow("未知字段");
        const first=await managed.createSource({providerKind:"oidc",displayName:"租户一",values:base});
        const imported=await managed.importMethod(first.sourceKey,"hosted-login",{});
        const path=await database.getRepository(AuthConnectionEntity).findOneOrFail({where:{connectionKey:imported.connectionKey}});
        // 方式层声明域名;同一域名不能被第二个启用中的方式声明(管理面按方式层唯一性判定)
        await control.updateConnectionConfiguration(path.connectionKey,{publicConfig:{loginDomains:["corp.example"]}} as any);
        await expect(control.createConnection({connectionKey:"manual-idp",displayName:"手工",driverKey:"generic-oidc",methodKind:"federated",
            publicConfig:{issuer:"https://idp-nine.example",clientId:"app-nine",redirectUri:"http://localhost:8084/api/auth/callback",loginDomains:["corp.example"]}} as any)).rejects.toThrow("corp.example");
        // 无成功登录记录时开启 enforced 被拒
        const repository=database.getRepository(AuthConnectionEntity);
        let current=await repository.findOneOrFail({where:{connectionKey:path.connectionKey}});
        await expect(control.updateConnectionConfiguration(current.connectionKey,{publicConfig:{loginDomains:["corp.example"],ssoEnforced:true}} as any)).rejects.toThrow("强制 SSO");
        // 记录一次成功登录后允许开启
        const fingerprint=(await sources.resolve(current,{trialOnly:true})).configFingerprint;
        await sources.recordSuccessfulAuth(current,fingerprint);
        current=await repository.findOneOrFail({where:{connectionKey:path.connectionKey}});
        await control.updateConnectionConfiguration(current.connectionKey,{publicConfig:{loginDomains:["corp.example"],ssoEnforced:true}} as any);
        current=await repository.findOneOrFail({where:{connectionKey:path.connectionKey}});
        expect(current.publicConfig).toMatchObject({loginDomains:["corp.example"],ssoEnforced:true});
        // enforced 生效期间 redirectUri 锁定(issuer/clientId 属来源行,变更需新建来源;redirectUri 在方式行上被锁)
        await expect(control.updateConnectionConfiguration(current.connectionKey,{publicConfig:{loginDomains:["corp.example"],ssoEnforced:true,redirectUri:"http://localhost:8084/api/auth/callback-alt"}} as any)).rejects.toThrow("redirectUri");
        // 策略变更不进入事务指纹:加域名前后指纹一致(D8 白名单)
        const withPolicy=await repository.findOneOrFail({where:{connectionKey:path.connectionKey}});
        expect((await sources.resolve(withPolicy)).configFingerprint).toBe(fingerprint);
    });

    it("creates native sources, rejects removed direct Google setup, supports metadata edits and omits sensitive transaction metadata",async()=>{
        const native=await managed.createSource({providerKind:"username-password",displayName:"用户名密码",values:{allowUsername:true,registrationEnabled:true}});
        expect(native.sourceType).toBe("connection");
        await expect(managed.createSource({providerKind:"google",displayName:"Google 直连",values:{}})).rejects.toThrow("Unknown Provider Extension");
        const path=await database.getRepository(AuthConnectionEntity).findOneOrFail({where:{connectionKey:native.sourceKey}});
        expect(await database.getRepository(AuthProviderIntegrationEntity).count()).toBe(0);
        expect(await sources.check(path)).toMatchObject({configuration:"passed",signIn:"passed"});
        await managed.configureSource("connection",native.sourceKey,{displayName:"换个显示名称",values:{allowUsername:true,registrationEnabled:true}});
        expect(await database.getRepository(AuthCredentialEntity).count()).toBe(0);
        await expect(managed.createSource({providerKind:"username-password",displayName:"phone",values:{allowUsername:false,allowPhone:true}})).rejects.toThrow("尚未支持");
        const realm=await database.getRepository(AuthRealmEntity).findOneOrFail({where:{realmKey:"shop"}});
        const tx=database.getRepository(AuthTransactionEntity);
        await tx.save(tx.create({transactionId:"fixture-tx",realmId:realm.realmId,connectionId:path.connectionId,flowType:"oidc",expiresAt:new Date(Date.now()+60_000),metadata:{code:"do-not-return",nonce:"do-not-return",providerContext:{clientSecret:"do-not-return"}}}));
        const records=await managed.checkRecords("connection",path.connectionKey);
        expect(records.authentications).toHaveLength(1);expect(JSON.stringify(records)).not.toContain("do-not-return");
    });
});
