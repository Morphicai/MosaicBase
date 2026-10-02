import "reflect-metadata";
import { randomBytes } from "crypto";
import { createConnection, Connection } from "typeorm";
import { createDatabaseConfig } from "@optimus/database-config";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthCredentialEntity } from "../entities/auth-credential.entity";
import { AuthTransactionEntity } from "../entities/auth-transaction.entity";
import { AuthProviderIntegrationEntity } from "../onboarding/auth-provider-integration.entity";
import { AuthOnboardingRunEntity } from "../onboarding/auth-onboarding-run.entity";
import { AuthOnboardingPlanEntity } from "../onboarding/auth-onboarding-plan.entity";
import { ServiceRegistryEntity } from "../../service-ops/service-registry.entity";
import { AuthCredentialService } from "../auth-credential.service";
import { AuthProviderSourceService } from "../auth-provider-source.service";
import { AuthControlPlaneService } from "../auth-control-plane.service";
import { AuthManagedDiscoveryService } from "../onboarding/auth-managed-discovery.service";
import { ProviderOnboardingRegistry } from "../onboarding/provider-onboarding.registry";
import { SupabaseManagementOAuthService } from "../onboarding/supabase-management-oauth.service";
import { AuthStateStoreService } from "../auth-state-store.service";
import { MemoryCacheService } from "@optimus/cache-contract";

describe("source configuration with actual encrypted SQLite persistence", () => {
    let database:Connection, managed:AuthManagedDiscoveryService, control:AuthControlPlaneService, sources:AuthProviderSourceService, credentials:AuthCredentialService;
    const fetchBefore=global.fetch;
    beforeEach(async()=>{
        process.env.DATABASE_PROVIDER="sqlite"; process.env.SQLITE_DATABASE_PATH=":memory:";
        database=await createConnection({...createDatabaseConfig({entities:[ClientUserEntity,AuthConnectionEntity,AuthExternalIdentityEntity,AuthRealmEntity,AuthRealmConnectionEntity,
            AuthIdentityDomainEntity,AuthCredentialEntity,AuthProviderIntegrationEntity,AuthOnboardingRunEntity,AuthOnboardingPlanEntity,AuthTransactionEntity,ServiceRegistryEntity],synchronize:true}),name:"source-"+Math.random()} as any);
        const repository=<T>(type:any)=>database.getRepository<T>(type);
        const logs={createLog:jest.fn(async()=>undefined)} as any;
        const encryptionKey=randomBytes(32).toString("base64");
        credentials=new AuthCredentialService(repository(AuthCredentialEntity),{get:()=>encryptionKey} as any,logs);
        sources=new AuthProviderSourceService(repository(AuthConnectionEntity),repository(AuthProviderIntegrationEntity),credentials);
        control=new AuthControlPlaneService(repository(AuthConnectionEntity),repository(AuthRealmEntity),repository(AuthRealmConnectionEntity),repository(AuthIdentityDomainEntity),
            repository(ServiceRegistryEntity),logs,{revokeByRealmConnection:async()=>undefined,revokeByConnection:async()=>undefined} as any,credentials,{has:()=>true} as any,sources);
        managed=new AuthManagedDiscoveryService(repository(AuthProviderIntegrationEntity),repository(AuthOnboardingRunEntity),repository(AuthOnboardingPlanEntity),credentials,
            new ProviderOnboardingRegistry(),control,logs,sources);
        const domain=await control.createIdentityDomain({domainKey:"members",name:"Members"});
        for(const realmKey of ["shop","content"])await control.createRealm({realmKey,name:realmKey,identityDomainId:String(domain.identityDomainId)});
    });
    afterEach(async()=>{global.fetch=fetchBefore;await database.close();delete process.env.DATABASE_PROVIDER;delete process.env.SQLITE_DATABASE_PATH;});

    it("creates one Auth0 source with separate encrypted runtime/management credentials and reuses a verified path across projects",async()=>{
        global.fetch=jest.fn(async(url:any)=>({ok:true,json:async()=>String(url).endsWith("/oauth/token")?{access_token:"fixture-mgmt"}:
            String(url).includes("/connections?")?{connections:[{id:"con-google",name:"google-oauth2",strategy:"google-oauth2"}],total:1}:
            String(url).includes("/clients?")?{clients:[{client_id:"login-app",app_type:"regular_web"}],total:1}:{clients:[{client_id:"login-app"}]}})) as any;
        const values={issuer:"https://tenant.auth0.com/",clientId:"login-app",clientSecret:"runtime-value",redirectUri:"http://localhost:8084/api/auth/callback"};
        const created=await managed.createSource({providerKind:"auth0",displayName:"主认证",values,managementCredential:{domain:"tenant.auth0.com",clientId:"management-app",clientSecret:"management-value"}});
        expect(created.sourceKey).toMatch(/^auth0-/);
        expect(JSON.stringify(created)).not.toContain("runtime-value");expect(JSON.stringify(created)).not.toContain("management-value");
        const row=await database.getRepository(AuthProviderIntegrationEntity).findOneOrFail({where:{integrationKey:created.sourceKey}});
        expect(row.credentialRef).not.toBe(row.provisioningCredentialRef);
        expect(await credentials.resolve(row.credentialRef)).toEqual({clientSecret:"runtime-value"});
        expect(await credentials.resolve(row.provisioningCredentialRef)).toMatchObject({clientId:"management-app"});
        expect(JSON.stringify(await database.getRepository(AuthCredentialEntity).find())).not.toContain("runtime-value");
        const imported=await managed.importMethod(created.sourceKey,"con-google",{});
        const path=await database.getRepository(AuthConnectionEntity).findOneOrFail({where:{connectionKey:imported.connectionKey}});
        expect(await database.getRepository(AuthRealmConnectionEntity).count()).toBe(0);
        await control.bindConnection("shop",{connectionId:String(path.connectionId),enabled:false});
        await expect(control.updateBinding("shop",path.connectionKey,{enabled:true})).rejects.toThrow("method_trial_required");
        // Fixture records a successful provider trial; this verifies publication semantics, not live OAuth.
        const fingerprint=(await sources.resolve(path,{trialOnly:true})).configFingerprint;
        await sources.recordSuccessfulAuth(path,fingerprint);
        await control.updateBinding("shop",path.connectionKey,{enabled:true,bindingConfig:{displayName:"Google · 主认证"}});
        await control.bindConnection("content",{connectionId:String(path.connectionId),enabled:true});
        expect(await database.getRepository(AuthConnectionEntity).count()).toBe(1);
        expect(await database.getRepository(AuthCredentialEntity).count()).toBe(2);
        const {clientSecret,...publicValues}=values;
        await managed.configureSource("integration",created.sourceKey,{displayName:"更新显示名称",values:publicValues});
        const after=await database.getRepository(AuthConnectionEntity).findOneOrFail({where:{connectionId:path.connectionId}});
        expect((await sources.resolve(after)).configFingerprint).toBe(fingerprint);
        expect((await database.getRepository(AuthProviderIntegrationEntity).findOneOrFail({where:{integrationKey:created.sourceKey}})).displayName).toBe("更新显示名称");
        await expect(managed.configureSource("integration",created.sourceKey,{displayName:"changed",values:{...publicValues,clientId:"another-app"}})).rejects.toThrow("身份来源和登录应用已固定");
    });

    it("derives Supabase endpoints, rejects a mismatched management scope before writing and represents discovery failure explicitly",async()=>{
        const values={projectUrl:"https://abcdefghijklmnopqrst.supabase.co",publishableKey:"publishable-fixture",redirectUri:"http://localhost:8084/api/auth/callback"};
        await expect(managed.createSource({providerKind:"supabase",displayName:"产品账号",values,managementCredential:{projectRef:"different",accessToken:"fixture"}})).rejects.toThrow("当前 Supabase 项目");
        expect(await database.getRepository(AuthCredentialEntity).count()).toBe(0);
        global.fetch=jest.fn(async()=>{throw new Error("offline");});
        const created=await managed.createSource({providerKind:"supabase",displayName:"产品账号",values,managementCredential:{projectRef:"abcdefghijklmnopqrst",accessToken:"fixture"}});
        const directory=await managed.methodDirectory(created.sourceKey);
        expect(directory.integration.syncStatus).toBe("failed");
        expect(directory.integration.publicConfig).toMatchObject({issuer:values.projectUrl+"/auth/v1",jwksUrl:values.projectUrl+"/auth/v1/.well-known/jwks.json"});
        expect(await database.getRepository(AuthRealmConnectionEntity).count()).toBe(0);
    });

    it("replaces a deleted OAuth App's management grant on the same source without changing runtime credentials, paths or bindings", async () => {
        const projectRef = "abcdefghijklmnopqrst";
        global.fetch = jest.fn(async (url: any) => ({ ok: true, json: async () => String(url).endsWith("/config/auth")
            ? { external_google_enabled: true, external_email_enabled: true } : { ref: projectRef, name: "Fixture" } })) as any;
        const created = await managed.createSource({ providerKind: "supabase", displayName: "Original",
            values: { projectUrl: `https://${projectRef}.supabase.co`, publishableKey: "sb_publishable_original", redirectUri: "http://localhost:8084/api/auth/callback" },
            managementCredential: { projectRef, accessToken: "deleted-app-access", refreshToken: "deleted-app-refresh" } });
        const original = await database.getRepository(AuthProviderIntegrationEntity).findOneOrFail({ where: { integrationKey: created.sourceKey } });
        const imported = await managed.importMethod(created.sourceKey, "google", {});
        const path = await database.getRepository(AuthConnectionEntity).findOneOrFail({ where: { connectionKey: imported.connectionKey } });
        await control.bindConnection("shop", { connectionId: String(path.connectionId), enabled: false });
        await managed.setIntegrationStatus(created.sourceKey, false, "pause");
        const bindings = await database.getRepository(AuthRealmConnectionEntity).find();
        const originalRuntimeSecret = await credentials.resolve(original.credentialRef);
        const oauth = new SupabaseManagementOAuthService({ get: (key: string) => key === "NODE_ENV" ? "development" : undefined } as any,
            new AuthStateStoreService(new MemoryCacheService()), managed, {
                authorize: () => ({ authorizationUrl: "https://api.supabase.com/v1/oauth/authorize" }),
                exchangeCallback: async () => ({ accessToken: "new-app-access", refreshToken: "new-app-refresh" }),
                listResources: async () => [{ key: projectRef, displayName: "Fixture", scope: {}, metadata: {} }], prepareRuntimeCredential: async () => ({ publishableKey: "sb_publishable_fixture" }),
            } as any, { findOne: async () => ({ id: "admin" }) } as any, database.getRepository(AuthProviderIntegrationEntity));
        const nonce = randomBytes(32).toString("base64url");
        const begun = await oauth.begin("admin", nonce, created.sourceKey);
        const selection = await oauth.complete(nonce, begun.flowId, "new-code");
        await oauth.selectProject({ actorId: "admin", flowId: selection.flowId, projectRef, displayName: "Original" });
        const after = await database.getRepository(AuthProviderIntegrationEntity).findOneOrFail({ where: { integrationKey: created.sourceKey } });
        expect(await database.getRepository(AuthProviderIntegrationEntity).count()).toBe(1);
        expect(after).toMatchObject({ integrationId: original.integrationId, provisioningCredentialRef: original.provisioningCredentialRef,
            credentialRef: original.credentialRef, credentialVersion: original.credentialVersion, publicConfig: original.publicConfig, enabled: false, sessionVersion: original.sessionVersion, status: "disabled" });
        expect(await credentials.resolve(after.provisioningCredentialRef)).toMatchObject({ accessToken: "new-app-access", refreshToken: "new-app-refresh" });
        const versions = await database.getRepository(AuthCredentialEntity).find({ where: { credentialRef: after.provisioningCredentialRef }, order: { version: "ASC" } });
        expect(versions.map(row => ({ version: row.version, active: row.isActive }))).toEqual([{ version: 1, active: false }, { version: 2, active: true }]);
        expect(JSON.stringify(versions)).not.toMatch(/new-app-access|deleted-app-access/);
        expect(await database.getRepository(AuthConnectionEntity).count()).toBe(1);
        expect(await database.getRepository(AuthRealmConnectionEntity).find()).toEqual(bindings);
        expect(await credentials.resolve(after.credentialRef)).toEqual(originalRuntimeSecret);
        await expect(sources.resolve(path, { trialOnly: true })).rejects.toThrow("disabled or unavailable");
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
        await expect(sources.resolve(restored)).rejects.toThrow("method_trial_required");
        expect(await sources.check(restored)).toMatchObject({signIn:"pending"});
    });

    it("creates native and direct Google sources without external Integration rows, supports metadata edits and omits sensitive transaction metadata",async()=>{
        const native=await managed.createSource({providerKind:"username-password",displayName:"用户名密码",values:{allowUsername:true,registrationEnabled:true}});
        expect(native.sourceType).toBe("connection");
        const google=await managed.createSource({providerKind:"google",displayName:"Google 直连",values:{clientId:"fixture.apps.googleusercontent.com",clientSecret:"direct-fixture",redirectUri:"http://localhost:8084/api/auth/callback"}});
        const path=await database.getRepository(AuthConnectionEntity).findOneOrFail({where:{connectionKey:google.sourceKey}});
        expect(await database.getRepository(AuthProviderIntegrationEntity).count()).toBe(0);
        expect(await sources.check(path)).toMatchObject({configuration:"passed",signIn:"pending"});
        const config=path.publicConfig;
        await managed.configureSource("connection",google.sourceKey,{displayName:"换个显示名称",values:{clientId:config.clientId,redirectUri:config.redirectUri}});
        expect(await database.getRepository(AuthCredentialEntity).count()).toBe(1);
        await expect(managed.createSource({providerKind:"username-password",displayName:"phone",values:{allowUsername:false,allowPhone:true}})).rejects.toThrow("尚未支持");
        const realm=await database.getRepository(AuthRealmEntity).findOneOrFail({where:{realmKey:"shop"}});
        const tx=database.getRepository(AuthTransactionEntity);
        await tx.save(tx.create({transactionId:"fixture-tx",realmId:realm.realmId,connectionId:path.connectionId,flowType:"oidc",expiresAt:new Date(Date.now()+60_000),metadata:{code:"do-not-return",nonce:"do-not-return",providerContext:{clientSecret:"do-not-return"}}}));
        const records=await managed.checkRecords("connection",path.connectionKey);
        expect(records.authentications).toHaveLength(1);expect(JSON.stringify(records)).not.toContain("do-not-return");
    });
});
