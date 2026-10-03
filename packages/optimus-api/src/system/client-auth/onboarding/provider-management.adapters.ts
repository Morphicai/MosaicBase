import { BadRequestException } from "@nestjs/common";
import { OnboardingDiscoverySnapshot, ProviderMethod, STANDARD_AUTH_METHOD_ICONS } from "@optimus/auth-provider-contract";

const observed = () => ({ discoveredAt: new Date().toISOString(), expiresAt: new Date(Date.now()+10*60_000).toISOString(), redacted: true });
const label = (value: unknown, fallback: string) => typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, "").slice(0,100) : fallback;
const slug = (kind: string) => kind === 'password' ? 'username-password' : kind === 'federated' ? 'oidc' : kind;

export async function discoverAuth0(credentials: Record<string,string>, context: { publicConfig: Record<string,unknown> }): Promise<OnboardingDiscoverySnapshot> {
    const { domain, clientId, clientSecret, accessToken } = credentials;
    if (!domain || !/^[a-z0-9.-]+$/i.test(domain) || !accessToken && (!clientId || !clientSecret)) throw new BadRequestException("Auth0 management credential is incomplete");
    const base = "https://"+domain;
    const token = accessToken ? { access_token: accessToken } : await json(base+"/oauth/token", { method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({client_id:clientId,client_secret:clientSecret,audience:base+"/api/v2/",grant_type:"client_credentials"}) });
    if (typeof token.access_token !== "string") throw new BadRequestException("Auth0 management credential was rejected");
    const headers={Authorization:`Bearer ${token.access_token}`};
    const [connections, apps] = await Promise.all([pages(base+"/api/v2/connections","connections",headers),pages(base+"/api/v2/clients","clients",headers)]);
    const selected = typeof context.publicConfig.clientId === "string" ? context.publicConfig.clientId : null;
    const methods: ProviderMethod[] = [], warnings:string[]=[];
    let complete=connections.complete && apps.complete;
    for (const row of connections.rows) {
        if (typeof row.id !== "string" || typeof row.strategy !== "string") continue;
        const kind = row.strategy === "google-oauth2" ? "google" : row.strategy === "auth0" ? "password" : ["waad","windowslive"].includes(row.strategy) ? "microsoft" : row.strategy;
        let state:ProviderMethod["upstreamState"]="unknown";
        if (selected) {
            try { state=await assigned(base,row.id,selected,headers) ? "enabled" : "disabled"; }
            catch { complete=false;warnings.push("auth0_application_assignment_unknown"); }
        }
        methods.push({methodKey:row.id,kind,slug:slug(kind),name:label(row.name,kind),icon:STANDARD_AUTH_METHOD_ICONS[slug(kind) as keyof typeof STANDARD_AUTH_METHOD_ICONS] || 'custom',interaction:"redirect",upstreamState:state,
            capabilities:{signIn:true,signUp:false,recovery:false}, upstreamConfig:{connection:label(row.name,""), issuer: base, clientId: context.publicConfig.clientId, redirectUri: context.publicConfig.redirectUri } } as ProviderMethod);
    }
    return {providerKind:"auth0",...observed(),complete,methods,warnings,scope:{tenantDomain:domain,applicationClientId:selected},
        resources:methods.map(method=>({connectionKey:"auth0-"+String(method.methodKey),upstreamConnection:(method as any).upstreamConfig.connection,methodKey:method.methodKey,kind:method.kind,upstreamState:method.upstreamState,upstreamConfig:(method as any).upstreamConfig})),
        applications:apps.rows.filter(row=>typeof row.client_id==="string").map(row=>({clientId:row.client_id,name:label(row.name,row.client_id),appType:label(row.app_type,"")}))};
}

export async function discoverSupabase(credentials: Record<string,string>): Promise<OnboardingDiscoverySnapshot> {
    const {projectRef,accessToken}=credentials;
    if(!projectRef || !accessToken)throw new BadRequestException("Supabase management credential is incomplete");
    const headers={Authorization:`Bearer ${accessToken}`};
    const project=await json(`https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}`,{headers});
    if(project.ref!==projectRef)throw new BadRequestException("Supabase Project identity did not match");
    const url=`https://${projectRef}.supabase.co`;
    let config:any={},complete=true;const warnings:string[]=[];
    try {config=await json(`https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/config/auth`,{headers});}
    catch {complete=false;warnings.push("supabase_auth_config_unknown");}
    const methods:ProviderMethod[]=[];
    // Auth config can contain secrets. Only booleans and known safe method names leave the adapter.
    for(const[kind,flag,interaction]of[["google","external_google_enabled","redirect"],["microsoft","external_azure_enabled","redirect"],["apple","external_apple_enabled","redirect"],["github","external_github_enabled","redirect"],["password","external_email_enabled","credential-request"],["phone","external_phone_enabled","challenge"]] as const){
        methods.push({methodKey:kind,kind,slug:kind,name:kind,icon:STANDARD_AUTH_METHOD_ICONS[kind as keyof typeof STANDARD_AUTH_METHOD_ICONS] || 'custom',interaction,upstreamState:typeof config[flag]==="boolean" ? config[flag] ? "enabled" : "disabled" : "unknown",capabilities:{signIn:true,signUp:false,recovery:false}});
    }
    return {providerKind:"supabase",...observed(),complete,methods,warnings,scope:{projectRef},
        resources:[{connectionKey:`supabase-${projectRef}`,projectRef,projectUrl:url,issuer:url+"/auth/v1",jwksUrl:url+"/auth/v1/.well-known/jwks.json",audience:"authenticated"}]};
}

async function json(url:string,options:RequestInit={}):Promise<any>{
    const response=await fetch(url,{...options,signal:AbortSignal.timeout(5000),redirect:"error"});
    if(!response.ok)throw new BadRequestException("Provider management request failed");
    return response.json();
}
async function pages(url:string,property:string,headers:Record<string,string>){
    const rows:any[]=[];
    for(let page=0;page<20;page++){
        const body=await json(url+`?include_totals=true&per_page=100&page=${page}`,{headers});
        const items=Array.isArray(body) ? body : body[property];
        if(!Array.isArray(items))throw new BadRequestException("Provider directory format is invalid");
        rows.push(...items);
        if(items.length<100 || typeof body.total==="number" && rows.length>=body.total)return{rows,complete:true};
    }
    return{rows,complete:false};
}
async function assigned(base:string,id:string,clientId:string,headers:Record<string,string>):Promise<boolean>{
    let cursor:string|undefined;const seen=new Set<string>();
    for(let page=0;page<20;page++){
        const url=new URL(base+`/api/v2/connections/${encodeURIComponent(id)}/clients`);url.searchParams.set("take","100");if(cursor)url.searchParams.set("from",cursor);
        const body=await json(url.toString(),{headers});if(!Array.isArray(body.clients))throw new Error("assignment format");
        if(body.clients.some(row=>row.client_id===clientId))return true;
        if(typeof body.next!=="string"||!body.next)return false;
        if(seen.has(body.next)||body.next.length>1000)throw new Error("assignment cursor");seen.add(body.next);cursor=body.next;
    }
    throw new Error("assignment incomplete");
}
