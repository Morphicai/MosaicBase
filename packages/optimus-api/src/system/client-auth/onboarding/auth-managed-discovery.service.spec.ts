import { AuthManagedDiscoveryService } from "./auth-managed-discovery.service";
import { ProviderOnboardingRegistry } from "./provider-onboarding.registry";

function repository() {
    const records: any[] = [];
    return {
        create: jest.fn((value) => value),
        save: jest.fn(async (value) => { const saved = { ...value, createdAt: value.createdAt || new Date() }; const prior=records.find(row => row.integrationKey && row.integrationKey===saved.integrationKey || row.runId && row.runId===saved.runId); if(prior)Object.assign(prior,saved);else records.push(saved); return prior || saved; }),
        find: jest.fn(async ({where}:any = {}) => records.filter(record => !where || Object.entries(where).every(([key,value])=>record[key]===value))),
        count: jest.fn(async () => 0),
        update: jest.fn(async (where, value) => { const found = records.find(record => Object.entries(where).every(([key, item]) => record[key] === item)); if (found) Object.assign(found, value); return { affected: found ? 1 : 0 }; }),
        findOne: jest.fn(async ({ where }: any) => records.find((record) => Object.entries(where).every(([key, value]) => record[key] === value)) || null),
    } as any;
}

describe("AuthManagedDiscoveryService", () => {
    function managedFixture() {
        const integrations=repository(), runs=repository(), plans=repository();
        const paths=[{connectionId:"c1",connectionKey:"google",integrationId:"i1",upstreamMethodKey:"google",enabled:false}];
        const pathRepo={find:async()=>paths,count:async()=>paths.length,findOne:async()=>null};
        integrations.manager={getRepository:(type:any)=>type.name==="AuthConnectionEntity"?pathRepo:type.name==="AuthProviderIntegrationEntity"?integrations:{find:async()=>[]},transaction:async(callback:any)=>callback(integrations.manager)};
        const stored:any={old:{projectRef:"abcdefghijklmnopqrst",accessToken:"old-secret"}};
        const credentials={recordMutation:jest.fn(async()=>undefined),storeForConnection:jest.fn(async(_manager:any,ref:string,value:any)=>{stored[ref || "new"]=value;return{action:"rotate",metadata:{credentialRef:ref || "new",version:2}};}),resolve:jest.fn(async(ref:string)=>stored[ref]),create:jest.fn(async(value:any)=>{stored.new=value;return{credentialRef:"new",version:1};}),rotate:jest.fn(async(ref:string,value:any)=>{stored[ref]=value;return{credentialRef:ref,version:2};})};
        const catalog=new ProviderOnboardingRegistry();
        const adapter:any={ ...catalog.get("supabase") };
        adapter.discover=jest.fn(async()=>({providerKind:"supabase",complete:true,methods:[{methodKey:"google",kind:"google",upstreamState:"enabled"}]})) as any;
        const control={canExecuteDriver:()=>true,createConnection:jest.fn(async()=>({connectionId:"c2"})),bindConnection:jest.fn(async()=>({}))};
        const logs={createLog:jest.fn(async()=>undefined)};
        const sources={check:async()=>({configuration:"passed",signIn:"pending"})};
        const service=new AuthManagedDiscoveryService(integrations,runs,plans,credentials as any,{get:(kind:string)=>kind==="supabase"?adapter:catalog.get(kind)} as any,control as any,logs as any,sources as any);
        const initial={integrationId:"i1",integrationKey:"supplier",providerKind:"supabase",mode:"managed",enabled:true,provisioningCredentialRef:"old",publicConfig:{issuer:"https://abcdefghijklmnopqrst.supabase.co/auth/v1"},discoverySnapshot:{methods:[{methodKey:"google",kind:"google",upstreamState:"enabled"}]}};
        return{service,integrations,credentials,adapter,control,paths,initial,logs};
    }

    it("reconciles new methods without publishing, preserves explicit closure across unknown and retains local switches",async()=>{
        const f=managedFixture();await f.integrations.save(f.initial);
        f.adapter.discover.mockResolvedValueOnce({complete:true,methods:[{methodKey:"google",kind:"google",upstreamState:"disabled"},{methodKey:"github",kind:"github",upstreamState:"enabled"}]});
        const closed=await f.service.rediscover("supplier");
        expect(closed.methods).toContainEqual(expect.objectContaining({methodKey:"github",supported:false,connectionKey:null}));
        expect(closed.methods[0]).toMatchObject({upstreamState:"disabled",localEnabled:false});
        expect(f.control.createConnection).not.toHaveBeenCalled();expect(f.control.bindConnection).not.toHaveBeenCalled();
        f.adapter.discover.mockResolvedValueOnce({complete:false,methods:[{methodKey:"google",kind:"google",upstreamState:"enabled"}]});
        const partial=await f.service.rediscover("supplier");
        expect(partial.methods[0]).toMatchObject({upstreamState:"unknown",lastKnownUpstreamState:"disabled"});
        expect(partial.methods).toHaveLength(2);
        f.adapter.discover.mockRejectedValueOnce(new Error("upstream failed"));
        expect((await f.service.rediscover("supplier")).integration.syncStatus).toBe("failed");
        expect(f.paths[0].enabled).toBe(false);
        expect(f.logs.createLog).toHaveBeenCalledWith(expect.objectContaining({action:"rediscover_failed"}));
        f.adapter.discover.mockResolvedValueOnce({complete:true,methods:[]});
        expect((await f.service.rediscover("supplier")).methods.every(method=>method.upstreamState==="disabled")).toBe(true);
    });

    it("fixes provider and management scope, rotates credentials in the same scope and retains child selections on pause/reopen",async()=>{
        const f=managedFixture();await f.integrations.save(f.initial);
        await expect(f.service.discover({providerKind:"auth0",integrationKey:"supplier",provisioningPayload:{domain:"other.auth0.com",clientId:"m2m",clientSecret:"new"}})).rejects.toThrow("provider kind is fixed");
        await expect(f.service.configureIntegration("supplier",{managementCredential:{projectRef:"another",accessToken:"new"}})).rejects.toThrow("Management scope is fixed");
        await expect(f.service.configureIntegration("supplier",{publicConfig:{issuer:"https://other.example/auth/v1"}})).rejects.toThrow("身份来源和登录应用已固定");
        await f.service.configureIntegration("supplier",{managementCredential:{projectRef:"abcdefghijklmnopqrst",accessToken:"rotated"}});
        expect(f.adapter.discover).toHaveBeenCalledWith({projectRef:"abcdefghijklmnopqrst",accessToken:"rotated"},expect.any(Object));
        await f.service.setIntegrationStatus("supplier",false,"pause");await f.service.setIntegrationStatus("supplier",true,"pause");
        expect(f.paths[0].enabled).toBe(false);
    });

    it("refuses to recreate a reconnect target deleted or replaced after OAuth began", async () => {
        const f = managedFixture();
        const input = { providerKind: "supabase", integrationKey: "supplier", requireExistingIntegrationId: "i1", provisioningPayload: { projectRef: "abcdefghijklmnopqrst", accessToken: "new-token" } };
        await expect(f.service.discover(input)).rejects.toThrow("source changed");
        await f.integrations.save({ ...f.initial, integrationId: "replacement" });
        await expect(f.service.discover(input)).rejects.toThrow("source changed");
        expect(f.adapter.discover).not.toHaveBeenCalled();
        expect(f.credentials.rotate).not.toHaveBeenCalled();
        expect(f.credentials.create).not.toHaveBeenCalled();
    });

    it("discovers a redacted Supabase project and persists only a credential reference", async () => {
        const integrations = repository();
        const runs = repository();
        const plans = repository();
        const credentials = { create: jest.fn(async () => ({ credentialRef: "authcred_provisioning" })) } as any;
        const originalFetch = global.fetch;
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ ref: "abcdefghijklmnopqrst", name: "Test" }) })) as any;
        try {
            const control = { createConnection: jest.fn(async () => ({ connectionId: "connection-1" })), bindConnection: jest.fn(async () => ({ realmConnectionId: "binding-1" })) } as any;
            const service = new AuthManagedDiscoveryService(integrations, runs, plans, credentials, new ProviderOnboardingRegistry(), control, { createLog: jest.fn(async () => undefined) } as any, {} as any);
            const result = await service.discover({ providerKind: "supabase", integrationKey: "supabase-test", provisioningPayload: { projectRef: "abcdefghijklmnopqrst", accessToken: "secret-token" }, actorId: "admin" });
            expect(result.integration.provisioningCredentialRef).toBe("authcred_provisioning");
            expect(JSON.stringify(result)).not.toContain("secret-token");
            expect(result.plan.actions).toContainEqual(expect.objectContaining({ action: "bind", resource: "auth-realm", key: "default-client" }));
            expect(credentials.create).toHaveBeenCalledWith({ projectRef: "abcdefghijklmnopqrst", accessToken: "secret-token" }, "admin");
            await service.apply({ runId: result.runId, planVersion: result.plan.version, providerKind: "supabase", connectionKey: "supabase-abcdefghijklmnopqrst", actorId: "admin" });
            expect(control.bindConnection).toHaveBeenCalledWith("default-client", { connectionId: "connection-1", enabled: false, isDefault: false }, "admin");
        } finally {
            global.fetch = originalFetch;
        }
    });

    it("rejects retargeting a managed preview to another Realm during apply", async () => {
        const integrations = repository();
        const runs = repository();
        const plans = repository();
        const originalFetch = global.fetch;
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ ref: "abcdefghijklmnopqrst" }) })) as any;
        try {
            const control = { createConnection: jest.fn(), bindConnection: jest.fn() } as any;
            const service = new AuthManagedDiscoveryService(integrations, runs, plans, { create: jest.fn(async () => ({ credentialRef: "authcred_provisioning" })) } as any, new ProviderOnboardingRegistry(), control, { createLog: jest.fn(async () => undefined) } as any, {} as any);
            const result = await service.discover({ providerKind: "supabase", integrationKey: "supabase-target-test", provisioningPayload: { projectRef: "abcdefghijklmnopqrst", accessToken: "secret-token" } });
            await expect(service.apply({ runId: result.runId, planVersion: result.plan.version, providerKind: "supabase", connectionKey: "supabase-abcdefghijklmnopqrst", realmKey: "another-app" })).rejects.toThrow("does not match the preview plan");
            expect(control.createConnection).not.toHaveBeenCalled();
        } finally {
            global.fetch = originalFetch;
        }
    });
});
