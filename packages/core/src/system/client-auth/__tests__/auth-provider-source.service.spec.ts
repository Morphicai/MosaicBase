import { AuthProviderSourceService, integrationConfigRevision, sourceFingerprint } from "../auth-provider-source.service";

describe("Auth effective source and publication admission",()=>{
    function setup(){
        const integration:any={integrationId:"i1",providerKind:"auth0",enabled:true,status:"degraded",sessionVersion:1,credentialRef:"authcred_instance",credentialVersion:2,publicConfig:{issuer:"https://issuer.example",clientId:"app",redirectUri:"https://platform.example/api/auth/callback"},syncStatus:"failed",lastDiscoveredAt:new Date(0),discoverySnapshot:{methods:[{methodKey:"google",upstreamState:"enabled"}]}};
        const row:any={connectionId:"c1",connectionKey:"google",driverKey:"generic-oidc",integrationId:"i1",providerKind:"auth0",enabled:true,sessionVersion:1,publicConfig:{connection:"google-oauth2"},upstreamMethodKey:"google"};
        const credentials:any={resolve:jest.fn(async()=>({clientSecret:"server-only"}))};
        const connections:any={update:jest.fn(async(_q:any,change:any)=>Object.assign(row,change))};
        const service=new AuthProviderSourceService(connections,{findOne:async()=>integration}as any,credentials);
        return{service,row,integration,credentials};
    }
    it("shares instance config and secret references while stale inspection remains observation only",async()=>{
        const{service,row,credentials}=setup();
        const trial=await service.resolve(row,{trialOnly:true});
        expect(trial.publicConfig).toMatchObject({clientId:"app",connection:"google-oauth2"});
        expect(credentials.resolve).toHaveBeenCalledWith("authcred_instance");
        await expect(service.resolve(row)).resolves.toMatchObject({ configFingerprint: expect.any(String) });
        await service.recordSuccessfulAuth(row,trial.configFingerprint);
        await expect(service.resolve(row)).resolves.toMatchObject({configFingerprint:trial.configFingerprint});
        expect(JSON.stringify(await service.check(row))).not.toContain("server-only");
    });
    it("rejects explicit disabled evidence and strict freshness but keeps local choices",async()=>{
        const{service,row,integration}=setup();const trial=await service.resolve(row,{trialOnly:true});await service.recordSuccessfulAuth(row,trial.configFingerprint);
        await expect(service.resolve(row,{binding:{bindingConfig:{requireFreshInspection:true}}as any})).rejects.toThrow("provider_inspection_stale");
        integration.discoverySnapshot.methods[0].upstreamState="disabled";
        await expect(service.resolve(row)).rejects.toThrow("upstream_method_disabled");expect(row.enabled).toBe(true);
    });
    it("requires a current successful inspection only when strict freshness is explicitly selected", async () => {
        const { service, row, integration } = setup();
        const binding = { bindingConfig: { requireFreshInspection: true } } as any;
        integration.lastDiscoveredAt = new Date();
        integration.discoverySnapshot.connectionStatus = 'ready';
        integration.discoverySnapshot.configRevision = integrationConfigRevision(integration);
        await expect(service.resolve(row, { trialOnly: true, binding })).resolves.toBeDefined();
        integration.discoverySnapshot.connectionStatus = 'unknown';
        await expect(service.resolve(row, { trialOnly: true, binding })).rejects.toThrow('provider_inspection_stale');
        await expect(service.resolve(row, { trialOnly: true })).resolves.toBeDefined();
    });
    it("invalidates evidence for runtime config or source epochs, without redefining a path",async()=>{
        const{service,row,integration}=setup();const trial=await service.resolve(row,{trialOnly:true});await service.recordSuccessfulAuth(row,trial.configFingerprint);
        integration.credentialVersion++;
        await expect(service.resolve(row)).resolves.toMatchObject({ configFingerprint: expect.any(String) });
        row.publicConfig.issuer="https://other.example";
        await expect(service.resolve(row,{trialOnly:true})).rejects.toThrow("cannot override");
    });
    it("reports incomplete configuration and preserves last known disabled evidence",async()=>{
        const {service,row,integration}=setup();
        delete integration.publicConfig.clientId;
        expect(await service.check(row)).toMatchObject({configuration:"failed",reasonCode:"oidc_configuration_invalid"});
        integration.discoverySnapshot.methods[0]={methodKey:"google",upstreamState:"unknown",lastKnownUpstreamState:"disabled"};
        await expect(service.resolve(row,{trialOnly:true})).rejects.toThrow("upstream_method_disabled");
    });
    it("uses stable runtime fingerprints independent of object field order",()=>{
        const row:any={driverKey:"generic-oidc",enabled:true,sessionVersion:1};
        expect(sourceFingerprint(row,{issuer:"x",clientId:"y"})).toBe(sourceFingerprint(row,{clientId:"y",issuer:"x"}));
    });

    it("keeps the fingerprint on protocol keys only: policy changes do not invalidate, protocol changes do",async()=>{
        const {service,row}=setup();
        const before=(await service.resolve(row,{trialOnly:true})).configFingerprint;
        // 纯策略变更(方式层 loginDomains/ssoEnforced)不进入指纹——resolve 内剥离 + 白名单双保险
        row.publicConfig={...row.publicConfig,loginDomains:["corp.example"],ssoEnforced:true};
        expect((await service.resolve(row,{trialOnly:true})).configFingerprint).toBe(before);
        // 协议键变更使指纹失效(scope 属白名单;redirectUri 变更受「不可覆盖来源身份」约束,用 scope 验证)
        row.publicConfig={...row.publicConfig,scope:"openid email"};
        expect((await service.resolve(row,{trialOnly:true})).configFingerprint).not.toBe(before);
        // 非白名单键(任意供应商扩展键)不影响指纹
        delete row.publicConfig.scope;
        row.publicConfig={...row.publicConfig,unknownExtensionKey:"x"};
        expect((await service.resolve(row,{trialOnly:true})).configFingerprint).toBe(before);
        // sourceFingerprint 直接调用同样过滤白名单外键(纵深防御)
        const bare:any={driverKey:"generic-oidc",enabled:true,sessionVersion:1};
        expect(sourceFingerprint(bare,{issuer:"x",clientId:"y",loginDomains:["a.b"],ssoEnforced:true}))
            .toBe(sourceFingerprint(bare,{issuer:"x",clientId:"y"}));
    });

    it("treats driver identity anchors (appId/subject) as fingerprint keys: edits invalidate in-flight transactions (review fix)",()=>{
        // feishu/微信的身份锚点:appId 分域 issuer、subject 选 union_id/open_id。
        // 不入指纹=改键不作废在途事务、不被 enforced 锁定拦住,可静默改写身份映射。
        const row:any={driverKey:"feishu-web",enabled:true,sessionVersion:1};
        const base={appId:"cli_a",redirectUri:"https://app/api/auth/callback",subject:"union_id"};
        expect(sourceFingerprint(row,{...base,appId:"cli_b"})).not.toBe(sourceFingerprint(row,base));
        expect(sourceFingerprint(row,{...base,subject:"open_id"})).not.toBe(sourceFingerprint(row,base));
        expect(sourceFingerprint(row,{...base,apiBaseUrl:"https://open.feishu.cn"})).not.toBe(sourceFingerprint(row,base));
    });

    it('consumes an adapter-defined public method kind and does not expose an unclassified path', async () => {
        const { service, row } = setup();
        row.methodKind = 'corporate-sso'; row.displayName = 'Company login';
        const source = await service.resolve(row, { trialOnly: true });
        expect(await service.describePublicMethod(row, source)).toEqual({ kind: 'corporate-sso', slug: 'corporate-sso', name: 'Company login', icon: 'custom', mode: 'redirect' });
        row.methodKind = null;
        expect(await service.describePublicMethod(row, source)).toBeNull();
    });

    it('passes supplier logo metadata through its adapter without platform brand selection', async () => {
        const { service, row, integration } = setup();
        row.methodKind = 'corporate-sso'; row.displayName = 'Company login';
        const logo = { url: 'https://assets.example/company.svg', darkUrl: '/company-dark.svg' };
        integration.discoverySnapshot.methods[0].logo = logo;
        const source = await service.resolve(row, { trialOnly: true });
        expect(await service.describePublicMethod(row, source)).toMatchObject({ slug: 'corporate-sso', logo });
        integration.discoverySnapshot.methods[0].logo = { url: 'javascript:alert(1)' };
        await expect(service.describePublicMethod(row, source)).rejects.toThrow('Invalid auth method logo URL');
    });
});
