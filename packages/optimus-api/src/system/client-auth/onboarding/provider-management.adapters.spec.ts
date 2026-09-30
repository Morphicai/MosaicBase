import { discoverAuth0, discoverSupabase } from "./provider-management.adapters";

describe("Provider management directory boundaries",()=>{
    const original=global.fetch;
    afterEach(()=>{global.fetch=original;});
    const reply=(body:any,ok=true)=>({ok,status:ok?200:403,json:async()=>body});
    it("checks Auth0 enabled-client cursor pages for the selected application, ignoring deprecated counts",async()=>{
        const urls:string[]=[];
        global.fetch=jest.fn(async(url:string)=>{
            urls.push(String(url));
            if(String(url).endsWith("/oauth/token"))return reply({access_token:"mgmt-token"});
            if(String(url).includes("/connections?"))return reply({connections:[{id:"con-google",name:"google-oauth2",strategy:"google-oauth2",enabled_clients:["other"]}],total:1});
            if(String(url).includes("/api/v2/clients?"))return reply({clients:[{client_id:"selected",name:"Web"}],total:1});
            if(String(url).includes("from=next"))return reply({clients:[{client_id:"selected"}]});
            return reply({clients:[{client_id:"other"}],next:"next"});
        })as any;
        const result=await discoverAuth0({domain:"tenant.auth0.com",clientId:"mgmt",clientSecret:"private"},{publicConfig:{clientId:"selected"}});
        expect(result.methods[0].upstreamState).toBe("enabled");expect(urls.some(url=>url.includes("from=next"))).toBe(true);
        expect(JSON.stringify(result)).not.toContain("private");expect(JSON.stringify(result)).not.toContain("mgmt-token");
    });
    it("keeps Supabase auth flags separate from runtime proof and strips secrets",async()=>{
        global.fetch=jest.fn(async(url:string)=>String(url).endsWith("/config/auth") ? reply({external_google_enabled:true,external_azure_enabled:false,external_google_secret:"never",smtp_pass:"never"}) : reply({ref:"abcdefghijklmnopqrst"}))as any;
        const result=await discoverSupabase({projectRef:"abcdefghijklmnopqrst",accessToken:"private"});
        expect(result.methods.find(method=>method.kind==="google").upstreamState).toBe("enabled");
        expect(result.methods.find(method=>method.kind==="microsoft").upstreamState).toBe("disabled");
        expect(JSON.stringify(result)).not.toContain("never");
        global.fetch=jest.fn(async(url:string)=>String(url).endsWith("/config/auth") ? reply({},false) : reply({ref:"abcdefghijklmnopqrst"}))as any;
        const partial=await discoverSupabase({projectRef:"abcdefghijklmnopqrst",accessToken:"private"});
        expect(partial.complete).toBe(false);expect(partial.methods.every(method=>method.upstreamState==="unknown")).toBe(true);
    });
});
