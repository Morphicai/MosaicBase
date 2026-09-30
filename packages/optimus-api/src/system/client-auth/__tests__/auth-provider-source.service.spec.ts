import { AuthProviderSourceService, sourceFingerprint } from "../auth-provider-source.service";

describe("Auth effective source and publication admission",()=>{
    function setup(){
        const integration:any={integrationId:"i1",enabled:true,status:"degraded",sessionVersion:1,credentialRef:"authcred_instance",credentialVersion:2,publicConfig:{issuer:"https://issuer.example",clientId:"app",redirectUri:"https://platform.example/api/auth/callback"},syncStatus:"failed",lastDiscoveredAt:new Date(0),discoverySnapshot:{methods:[{methodKey:"google",upstreamState:"enabled"}]}};
        const row:any={connectionId:"c1",connectionKey:"google",driverKey:"generic-oidc",integrationId:"i1",enabled:true,sessionVersion:1,publicConfig:{connection:"google-oauth2"},upstreamMethodKey:"google"};
        const credentials:any={resolve:jest.fn(async()=>({clientSecret:"server-only"}))};
        const connections:any={update:jest.fn(async(_q:any,change:any)=>Object.assign(row,change))};
        const service=new AuthProviderSourceService(connections,{findOne:async()=>integration}as any,credentials);
        return{service,row,integration,credentials};
    }
    it("shares instance config and secret references while stale management remains observation only",async()=>{
        const{service,row,credentials}=setup();
        const trial=await service.resolve(row,{trialOnly:true});
        expect(trial.publicConfig).toMatchObject({clientId:"app",connection:"google-oauth2"});
        expect(credentials.resolve).toHaveBeenCalledWith("authcred_instance");
        await expect(service.resolve(row)).rejects.toThrow("method_trial_required");
        await service.recordSuccessfulAuth(row,trial.configFingerprint);
        await expect(service.resolve(row)).resolves.toMatchObject({configFingerprint:trial.configFingerprint});
        expect(JSON.stringify(await service.check(row))).not.toContain("server-only");
    });
    it("rejects explicit disabled evidence and strict freshness but keeps local choices",async()=>{
        const{service,row,integration}=setup();const trial=await service.resolve(row,{trialOnly:true});await service.recordSuccessfulAuth(row,trial.configFingerprint);
        await expect(service.resolve(row,{binding:{bindingConfig:{requireFreshManagementCheck:true}}as any})).rejects.toThrow("management_check_stale");
        integration.discoverySnapshot.methods[0].upstreamState="disabled";
        await expect(service.resolve(row)).rejects.toThrow("upstream_method_disabled");expect(row.enabled).toBe(true);
    });
    it("invalidates evidence for runtime config or source epochs, without redefining a path",async()=>{
        const{service,row,integration}=setup();const trial=await service.resolve(row,{trialOnly:true});await service.recordSuccessfulAuth(row,trial.configFingerprint);
        integration.credentialVersion++;
        await expect(service.resolve(row)).rejects.toThrow("method_trial_required");
        row.publicConfig.issuer="https://other.example";
        await expect(service.resolve(row,{trialOnly:true})).rejects.toThrow("cannot override");
    });
    it("reports incomplete configuration and preserves last known disabled evidence",async()=>{
        const {service,row,integration}=setup();
        delete integration.publicConfig.clientId;
        expect(await service.check(row)).toMatchObject({configuration:"failed",reasonCode:"OIDC Connection config is incomplete"});
        integration.discoverySnapshot.methods[0]={methodKey:"google",upstreamState:"unknown",lastKnownUpstreamState:"disabled"};
        await expect(service.resolve(row,{trialOnly:true})).rejects.toThrow("upstream_method_disabled");
    });
    it("uses stable runtime fingerprints independent of object field order",()=>{
        const row:any={driverKey:"generic-oidc",enabled:true,sessionVersion:1};
        expect(sourceFingerprint(row,{issuer:"x",clientId:"y"})).toBe(sourceFingerprint(row,{clientId:"y",issuer:"x"}));
    });
});
