import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { handleApi } from "../src/lib/server-api";
import { adminPlaneProxy } from "../src/lib/embed";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { SESSION_COOKIE } from "../src/lib/core";
import { adminSsoMethods, publicFile } from "../src/lib/core";
import { adminSsoCallback } from "../src/lib/sso";
import { AdminSsoButtons } from "../src/components/admin-sso-buttons";
import type { Dictionary } from "../src/lib/dictionary";
import { defaultSiteConfig } from "@mosaic-base/site-contract";
let siteConfig = defaultSiteConfig(), siteWrites = 0, siteRevision = 1;
let disputeReview: unknown;
let adminIdentityRegister: unknown, adminIdentityRevokePath = "";
let ssoBeginPath = "", ssoBeginBody: unknown, ssoBeginOutcome: "ok" | "form" | "no-url" | "rate" = "ok";
const ssoBeginUrl = "https://idp.example.com/oauth/authorize?fixture=1";
let ssoExchangeOutcome: "ok" | "expired" | "empty" = "ok", ssoExchangeTicket = "";
let ssoLinkOutcome: "ok" | "rejected" | "bad" = "ok", ssoLinkCompleteBody: unknown;
let ssoPublicConfig: unknown = { methods: [{ realmKey: "fixture-realm", connectionKey: "feishu-admin", name: "飞书", icon: "", displayOrder: 1 }] };
let adminConnectionCreate: unknown;
let serviceWritePath="";
let operationCalls = 0;
let upstream: ReturnType<typeof createServer>, bff: ReturnType<typeof createServer>, url: string;
let initialized = true, state = "ready", permissions = ["platform:content:read"], adminType = 1, loginCalls = 0, articleCalls = 0, lastAuthorization = "", lastQuery = "";
const tokenExpiresAt = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
const fixtureJwtHeader = Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url");
const token = fixtureJwtHeader + "." + Buffer.from(JSON.stringify({ exp: tokenExpiresAt })).toString("base64url") + ".fixtureSignature";
const delegation=fixtureJwtHeader+"."+Buffer.from(JSON.stringify({mosaicEmbed:{ownerKey:"audit-demo",serviceKey:"audit-demo",scope:"audit-demo"}})).toString("base64url")+".fixtureDelegation";
let gatewayCookie="", gatewayAuthorization="";
let embedTrust = "third-party";
let setupPayload: Record<string, unknown> = {};
let mediaUploadBody = "";
let mediaProxyPath = "", mediaContentPath = "";
let userWrite: Record<string, unknown> = {};
let ownProfile: Record<string, string> = {}, personalPassword: Record<string, string> = {};
let loginCode = 200002;
let loginProtection: { challengeRequired: boolean; retryAfterSeconds: number } | undefined;
let challengeCalls = 0;
let upstreamCalls = 0;
let revoked = false, sessionPurpose: "normal" | "password-change" = "normal", recoveryRequiresLogin = false;
const originalApi = process.env.MOSAIC_API_URL, originalOrigin = process.env.MOSAIC_ADMIN_PUBLIC_URL;
before(async()=>{
  upstream = createServer(async(req,res)=>{
    upstreamCalls++;
    const chunks: Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
    const route = new URL(req.url!, "http://fixture").pathname;
    if(route.startsWith("/api/proxy/file/")){mediaProxyPath=req.url!;res.writeHead(200,{"Content-Type":"image/png","Cache-Control":"public, max-age=0, must-revalidate"});res.end(Buffer.from([137,80,78,71]));return;}
    const ok=(data: unknown, status=200)=>{res.writeHead(status,{"Content-Type":"application/json"});res.end(JSON.stringify({code:200,data}));};
    if(state==="unavailable"){res.writeHead(503,{"Content-Type":"application/json"});res.end(JSON.stringify({statusCode:503}));return;}
    if(route==="/api/setup/status")return ok({isInitialized:initialized,databaseStatus:{connected:state!=="database-down"},apiStatus:{status:"ok"}});
    if(route==="/api/setup/initialize"){setupPayload=JSON.parse(Buffer.concat(chunks).toString());initialized=true;return ok({builtinSubapps:[]},201);}
    if(route==="/api/login/challenge"){challengeCalls++;return ok({parameters:{algorithm:"PBKDF2/SHA-256"},signature:"signed"});}
    if(route==="/api/login"){loginCalls++;const data=JSON.parse(Buffer.concat(chunks).toString());if(data.password!=="fixture-password"){res.writeHead(201,{"Content-Type":"application/json"});res.end(JSON.stringify({code:loginCode,msg:"invalid",data:loginProtection?{protection:loginProtection,secret:"must-not-leak"}:null}));return;}return ok({accessToken:"Bearer "+token,refreshToken:"never-forward"},201);}
    if(route==="/api/auth/introspect"){const body=JSON.parse(Buffer.concat(chunks).toString());return ok(body.token===delegation?{active:true,embed:{scope:"audit-demo",serviceKey:"audit-demo",trustLevel:embedTrust}}:{active:false});}
    if(route==="/api/auth/admin/public-config"&&req.method==="GET")return ok(ssoPublicConfig);
    if(/^\/api\/auth\/realms\/[A-Za-z0-9_-]{1,100}\/begin$/.test(route)&&req.method==="POST"){ssoBeginPath=route;ssoBeginBody=JSON.parse(Buffer.concat(chunks).toString());if(ssoBeginOutcome==="rate"){res.writeHead(429,{"Content-Type":"application/json"});res.end(JSON.stringify({code:200006,data:{protection:{challengeRequired:false,retryAfterSeconds:30}}}));return;}if(ssoBeginOutcome==="form")return ok({mode:"form",authorizationUrl:ssoBeginUrl});if(ssoBeginOutcome==="no-url")return ok({mode:"redirect",authorizationUrl:"javascript:alert(1)"});return ok({mode:"redirect",transactionId:"txn-fixture",expiresAt:"2026-10-22T00:00:00.000Z",authorizationUrl:ssoBeginUrl});}
    if(route==="/api/auth/admin/sso/exchange"&&req.method==="POST"){ssoExchangeTicket=String(JSON.parse(Buffer.concat(chunks).toString()).ticket);if(ssoExchangeOutcome==="expired"){res.writeHead(401,{"Content-Type":"application/json"});res.end(JSON.stringify({statusCode:401}));return;}return ok(ssoExchangeOutcome==="empty"?{}:{accessToken:"Bearer "+token});}
    if (route.startsWith("/admin/audit-demo/_esmapp/assets/")) {
      const mode = new URL(req.url!, "http://fixture").searchParams.get("mode");
      if (mode === "redirect") {
        res.writeHead(302, { Location: "/admin/audit-demo/assets/app.js" });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/javascript" });
      res.end(mode === "changed" ? "export const revision = 2;" : "export const revision = 1;");
      return;
    }
    if(route.startsWith("/admin/audit-demo/")){gatewayCookie=String(req.headers.cookie||"");gatewayAuthorization=String(req.headers.authorization||"");res.writeHead(200,{"Content-Type":"application/json","Set-Cookie":"mosaic_admin_session=malicious; Path=/"});res.end(JSON.stringify({ok:true}));return;}
    lastAuthorization=String(req.headers.authorization||"");
    if(lastAuthorization!=="Bearer "+token||state==="expired"||revoked){res.writeHead(401,{"Content-Type":"application/json"});res.end(JSON.stringify({statusCode:401}));return;}
    if(route==="/api/auth/admin/logout"||route==="/api/auth/admin/logout-all"){revoked=true;return ok({revoked:true});}
    if(route==="/api/auth/admin/sso/link/complete"&&req.method==="POST"){ssoLinkCompleteBody=JSON.parse(Buffer.concat(chunks).toString());if(ssoLinkOutcome==="rejected"){res.writeHead(401,{"Content-Type":"application/json"});res.end(JSON.stringify({statusCode:401}));return;}return ok(ssoLinkOutcome==="bad"?{linked:false}:{linked:true});}
    if(route==="/api/auth/admin/session")return ok({purpose:sessionPurpose,expiresAt:Date.now()+900000});
    if(route==="/api/auth/admin/recovery") { sessionPurpose="normal"; return ok(recoveryRequiresLogin?{passwordChanged:true,requiresLogin:true}:{passwordChanged:true,accessToken:"Bearer "+token}); }
    if(route==="/api/update/token")return ok({accessToken:"Bearer "+token});
    if(sessionPurpose==="password-change"){res.writeHead(401,{"Content-Type":"application/json"});res.end(JSON.stringify({statusCode:401}));return;}
    if(route==="/api/user/me"){
      if(req.method==="PUT")ownProfile={...ownProfile,...JSON.parse(Buffer.concat(chunks).toString())};
      return ok({id:"42",account:"fixture-account",fullName:"Fixture",phoneNum:"",email:"",...ownProfile,avatar:"",type:adminType,perms:permissions,password:"credential-marker",salt:"salt-marker",credentialVersion:1,accessToken:token});
    }
    if(route==="/api/changePassword"){
      personalPassword=JSON.parse(Buffer.concat(chunks).toString());
      if(personalPassword.password==="wrong"){res.writeHead(200,{"Content-Type":"application/json"});res.end(JSON.stringify({code:200002,msg:"wrong old password"}));return;}
      return ok(null);
    }
    if(route==="/api/site"){
      if(req.method==="PUT"){
        const input=JSON.parse(Buffer.concat(chunks).toString());
        if(input.expectedRevision!==siteRevision){res.writeHead(409,{"Content-Type":"application/json"});res.end(JSON.stringify({statusCode:409}));return;}
        siteWrites++;siteConfig=input.config;siteRevision++;
      }
      return ok({config:siteConfig,revision:siteRevision});
    }
    if(route==="/api/site/language-impact/preview")return ok({expectedRevision:siteRevision,inputDigest:"a".repeat(64),impactDigest:"b".repeat(64),confirmation:"signed",impact:{disabledLanguages:[],defaultLanguage:{before:"en-US",after:"en-US"},affectedLanguages:[],removedCopyLanguages:[],affectedArticles:0,requiresConfirmation:false}});
    if(route==="/api/files/list"){if(req.url?.includes("malformed"))return ok({items:[]});return ok({list:[{id:51,ossKey:"fixture.png",originalName:"Original.png",fileKey:"e2e/admin-media/fixture.png",size:4,type:"image/png",url:"/api/proxy/file/e2e/admin-media/fixture.png",accessType:"public",userId:"1",ownerKind:"admin",status:"ready",storageId:"local-1",storageName:"Local fixture",storageState:"enabled",thumbnailContentUrl:"/api/files/51/content?variant=thumbnail"}],total:1,page:1,pageSize:12,totalPages:1});}
    if(route==="/api/files/51/content"){mediaContentPath=req.url!;res.writeHead(200,{"Content-Type":"image/png","Cache-Control":"public, max-age=3600","Set-Cookie":"unexpected=upstream"});res.end(Buffer.from([137,80,78,71,0,255,128]));return;}
    if(route==="/api/files/52/content"){res.writeHead(403,{"Content-Type":"application/json"});res.end(JSON.stringify({code:403}));return;}
    if(route==="/api/files/53/content"){res.writeHead(200,{"Content-Type":"text/html","Content-Disposition":"inline; filename=unsafe.html"});res.end('<html>attachment</html>');return;}
    if(route==="/api/files/upload"){mediaUploadBody=Buffer.concat(chunks).toString();return ok([{id:51,originalName:"fixture.png",fileKey:"fixture.png",size:4,type:"image/png",url:"/api/proxy/file/fixture.png",accessType:"private",userId:"1",ownerKind:"admin",status:"ready",storageId:"local-1",storageName:"Local fixture",storageState:"enabled"}]);}
    if(route==="/api/user" && req.method==="PUT"){userWrite=JSON.parse(Buffer.concat(chunks).toString());return ok(null);}
    if(route==="/api/register"){userWrite=JSON.parse(Buffer.concat(chunks).toString());return ok({id:"51",...userWrite});}
    if(route==="/api/user/password/reset/51")return ok({temporaryPassword:"fixture-temporary-value"});
    if(req.method==="POST"&&req.url==="/api/article/9/preview-snapshot/11?language=en-US")return ok({pin:null,metadata:null});
    if(req.url==="/api/article/preview-route?language=en-US")return ok({available:true});
    if(route==="/api/article/9")return ok({id:9,language:"en-US",title:"Preview source",editRevision:1,currentVersionId:11,currentVersion:{id:11,title:"Draft preview",publicationMeta:{slug:"preview",categoryId:1}}});
    if(route==="/api/article"){articleCalls++;lastQuery=req.url!;return ok({items:[{id:"1",slug:"fixture",status:"draft",language:"zh-CN",currentVersion:{title:"From Core"}}],total:1,page:1,pageSize:10,totalPages:1});}
    if(route==="/api/system/services")return ok([{key:"mosaic-admin",builtin:true,name:"Admin",baseUrl:"http://test"}]);
    if(route==="/api/system/services/status")return ok([]);
    if(/^\/api\/system\/service-applications\/related-app\/(operations|diagnose)$/.test(route)) {
      operationCalls++;
      return ok({ appId: "related-app", route });
    }
    if(/^\/api\/system\/services\/[a-z]+$/.test(route)&&req.method==="PUT"){serviceWritePath=route;return ok({ok:true});}
    if(route==="/api/auth/control/summary")return ok({identityDomains:[{identityDomainId:1,domainKey:"fixture",name:"Fixture",linkPolicy:{}}],realms:[{realmId:1,realmKey:"fixture",name:"Fixture",identityDomainId:1,publicConfig:null},{realmId:2,realmKey:"admin-fixture",name:"Admin Fixture",identityDomainId:1,entryDomain:"admin",publicConfig:{completionRedirectUri:"https://admin.example.com/sso/callback"}}],connections:[{connectionId:9,connectionKey:"feishu-admin",displayName:"Feishu Admin",driverKey:"feishu-web",methodKind:"oidc",entryDomain:"admin",enabled:true,publicConfig:{},check:{configuration:"passed"}}],bindings:[]});
    if(route==="/api/auth/control/identifier-disputes")return ok([{id:"12",identityDomainId:"1",kind:"email",actorUserId:"actor",ownerUserId:"owner",status:"open",decision:null}]);
    if(route==="/api/auth/control/identifier-disputes/12/review"){disputeReview=JSON.parse(Buffer.concat(chunks).toString());return ok({reviewed:true});}
    if(route==="/api/auth/control/admin-identities"&&req.method==="GET"){lastQuery=req.url!;return ok([{adminIdentityId:7,userId:"42",connectionId:3,connectionKey:"feishu-admin",driverKey:"feishu-web",issuer:"https://open.feishu.cn",subject:"ou_fixture",status:"pending",verifiedAt:null,lastAuthenticatedAt:null,createdAt:"2026-10-22T00:00:00.000Z"}]);}
    if(route==="/api/auth/control/admin-identities"){adminIdentityRegister=JSON.parse(Buffer.concat(chunks).toString());return ok({adminIdentityId:"8",status:"pending"});}
    if(route==="/api/auth/control/connections"&&req.method==="POST"){adminConnectionCreate=JSON.parse(Buffer.concat(chunks).toString());return ok({connectionId:"9",connectionKey:"feishu-admin",entryDomain:"admin"});}
    if(/^\/api\/auth\/control\/admin-identities\/[^/?]+\/revoke$/.test(route)){adminIdentityRevokePath=route;return ok({adminIdentityId:"8",status:"revoked"});}
    if(route==="/api/system/i18n/namespaces")return ok([{namespace:"portal",count:1,contentRevision:1,locales:["zh-CN","ja-JP"]}]);
    if(route==="/api/system/i18n/entries")return ok({list:[{id:"1",namespace:"portal",key:"search",rowRevision:1,translations:{"zh-CN":"搜索"}}],total:1,page:1,pageSize:50,namespaceRevision:1});
    if(route==="/api/system/i18n/missing")return ok([{key:"search",source:"搜索",rowRevision:1,entryId:"1"}]);
    res.writeHead(404);res.end();
  });
  await new Promise<void>(resolve=>upstream.listen(0,"127.0.0.1",resolve));
  process.env.MOSAIC_API_URL="http://127.0.0.1:"+(upstream.address() as {port:number}).port+"/api";
  process.env.MOSAIC_ADMIN_PUBLIC_URL="http://localhost:8090";
  bff=createServer(async(req,res)=>{
    const chunks: Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
    const headers=new Headers();for(const [key,value] of Object.entries(req.headers))if(value)headers.set(key,Array.isArray(value)?value.join(","):value);
    const request=new Request("http://localhost:8090"+req.url,{method:req.method,headers,...(req.method!=="GET"&&req.method!=="HEAD"?{body:Buffer.concat(chunks).toString()}:{})});
    const result=await handleApi(request,new URL(request.url).pathname.replace(/^\/api\//,""));
    res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));
  });
  await new Promise<void>(resolve=>bff.listen(0,"127.0.0.1",resolve));
  url="http://127.0.0.1:"+(bff.address() as {port:number}).port;
});
after(async()=>{
  await Promise.all([new Promise<void>(r=>upstream.close(()=>r())),new Promise<void>(r=>bff.close(()=>r()))]);
  if(originalApi===undefined)delete process.env.MOSAIC_API_URL;else process.env.MOSAIC_API_URL=originalApi;
  if(originalOrigin===undefined)delete process.env.MOSAIC_ADMIN_PUBLIC_URL;else process.env.MOSAIC_ADMIN_PUBLIC_URL=originalOrigin;
});
beforeEach(()=>{initialized=true;state="ready";adminType=1;permissions=["platform:content:read"];loginCalls=0;articleCalls=0;lastQuery="";loginCode=200002;loginProtection=undefined;challengeCalls=0;revoked=false;sessionPurpose="normal";recoveryRequiresLogin=false;adminIdentityRegister=undefined;adminIdentityRevokePath="";ssoBeginPath="";ssoBeginBody=undefined;ssoBeginOutcome="ok";ssoExchangeTicket="";ssoExchangeOutcome="ok";ssoLinkCompleteBody=undefined;ssoLinkOutcome="ok";ssoPublicConfig={methods:[{realmKey:"fixture-realm",connectionKey:"feishu-admin",name:"飞书",icon:"",displayOrder:1}]};adminConnectionCreate=undefined;process.env.MOSAIC_ADMIN_PUBLIC_URL="http://localhost:8090";});
const auth={Cookie:SESSION_COOKIE+"="+token};
const post=(path: string, body: unknown, headers: Record<string,string>={})=>fetch(url+path,{method:"POST",headers:{Origin:process.env.MOSAIC_ADMIN_PUBLIC_URL!,"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
test("calculation challenges use same-origin POST with bounded account validation", async () => {
  assert.equal((await post("/api/login/challenge",{account:"operator"},{Origin:"https://evil.test"})).status,403);
  assert.equal((await post("/api/login/challenge",{account:""})).status,400);
  assert.equal(challengeCalls,0);
  assert.equal((await post("/api/login/challenge",{account:"operator"})).status,200);
  assert.equal(challengeCalls,1);
});
test("login protection exposes only validated retry metadata and a Retry-After header", async () => {
  loginProtection={challengeRequired:true,retryAfterSeconds:30}; loginCode=200006;
  const r=await post("/api/session",{account:"operator",password:"incorrect",altcha:"signed-proof"});
  assert.equal(r.status,429);assert.equal(r.headers.get("retry-after"),"30");
  assert.deepEqual(await r.json(),{error:"loginRateLimited",protection:loginProtection});
  loginCode=200005;loginProtection={challengeRequired:true,retryAfterSeconds:0};
  const challenge=await post("/api/session",{account:"operator",password:"incorrect"});
  assert.equal(challenge.status,400);assert.deepEqual(await challenge.json(),{error:"challengeRequired",protection:loginProtection});
  loginProtection.retryAfterSeconds=1000;
  const malformed=await post("/api/session",{account:"operator",password:"incorrect"});
  assert.deepEqual(await malformed.json(),{error:"challengeRequired"});
});
test("site settings require a captured revision, preserve conflicts and enforce independent permissions", async () => {
  siteConfig=defaultSiteConfig();siteWrites=0;siteRevision=1;
  const put=(body: unknown)=>fetch(url+"/api/site",{method:"PUT",headers:{...auth,Origin:process.env.MOSAIC_ADMIN_PUBLIC_URL!,"Content-Type":"application/json"},body:JSON.stringify(body)});
  assert.equal((await fetch(url+"/api/site",{headers:auth})).status,403);
  permissions=["platform:document:read"];
  assert.deepEqual(await(await fetch(url+"/api/site",{headers:auth})).json(),{config:siteConfig,revision:1});
  assert.equal((await put({config:siteConfig,expectedRevision:1})).status,403);
  assert.equal((await post("/api/site/language-impact/preview",{config:siteConfig,expectedRevision:1},auth)).status,403);
  permissions.push("platform:document:write");
  for(const body of [siteConfig,{config:siteConfig},{config:siteConfig,expectedRevision:"1"},{config:{...siteConfig,secretKey:"not-allowed"},expectedRevision:1},{config:siteConfig,expectedRevision:1,secret:"no"}])assert.equal((await put(body)).status,400);
  assert.equal(siteWrites,0);
  assert.equal((await post("/api/site/language-impact/preview",{config:siteConfig,expectedRevision:1,confirmation:"no"},auth)).status,400);
  assert.equal((await post("/api/site/language-impact/preview",{config:siteConfig,expectedRevision:1},auth)).status,200);
  const input={config:{...siteConfig,copy:{...siteConfig.copy,"en-US":{...siteConfig.copy["en-US"],name:" Updated site "}}},expectedRevision:1};
  const response=await put(input);
  assert.equal(response.status,200);const saved=await response.json();assert.equal(saved.config.copy["en-US"].name,"Updated site");assert.equal(saved.revision,2);assert.equal(siteWrites,1);
  assert.equal((await put(input)).status,409);assert.equal(siteWrites,1);
});
test("anonymous reads and unknown proxy paths are refused",async()=>{
  assert.equal((await fetch(url+"/api/me")).status,401);
  assert.equal((await fetch(url+"/api/unknown-proxy",{headers:auth})).status,404);
});
test("identifier disputes preserve canonical IDs and review requires a super administrator", async () => {
  disputeReview=undefined;
  assert.equal((await fetch(url+"/api/auth/control/identifier-disputes",{headers:auth})).status,403);
  adminType=0;
  const rows=await(await fetch(url+"/api/auth/control/identifier-disputes",{headers:auth})).json();assert.equal(rows[0].id,"12");assert.equal(rows[0].kind,"email");
  assert.equal((await post("/api/auth/control/identifier-disputes/undefined/review",{decision:"no-transfer"},auth)).status,404);assert.equal(disputeReview,undefined);
  assert.equal((await post("/api/auth/control/identifier-disputes/12/review",{decision:"manual-recovery-required"},auth)).status,200);assert.deepEqual(disputeReview,{decision:"manual-recovery-required"});
  adminType=1;disputeReview=undefined;assert.equal((await post("/api/auth/control/identifier-disputes/12/review",{decision:"no-transfer"},auth)).status,403);assert.equal(disputeReview,undefined);
});
test("admin identity pre-binding stays super-admin only and validates the userId query before forwarding", async () => {
  // 非超管:读写在 BFF 就被拦下(adminManagement 的 type=0 闸门)。
  assert.equal((await fetch(url+"/api/auth/control/admin-identities?userId=42",{headers:auth})).status,403);
  assert.equal((await post("/api/auth/control/admin-identities",{userId:"42",connectionKey:"feishu-admin",issuer:"https://open.feishu.cn",subject:"ou_fixture"},auth)).status,403);
  assert.equal(adminIdentityRegister,undefined);
  adminType=0;
  // userId 查询参数缺失/非数字:BFF 先拒绝,不产生上游调用。
  assert.equal((await fetch(url+"/api/auth/control/admin-identities",{headers:auth})).status,400);
  assert.equal((await fetch(url+"/api/auth/control/admin-identities?userId=abc",{headers:auth})).status,400);
  assert.equal(lastQuery,"");
  const rows=await(await fetch(url+"/api/auth/control/admin-identities?userId=42",{headers:auth})).json();
  assert.equal(rows[0].adminIdentityId,"7");
  assert.equal(rows[0].connectionId,"3"); // SQLite 数字主键归一为字符串
  assert.equal(rows[0].status,"pending");
  assert.equal(lastQuery,"/api/auth/control/admin-identities?userId=42");
  // 登记:请求体原样转发 Core(Core 侧 DTO 负责校验)。
  assert.equal((await post("/api/auth/control/admin-identities",{userId:"42",connectionKey:"feishu-admin",issuer:"https://open.feishu.cn",subject:"ou_x"},auth)).status,200);
  assert.deepEqual(adminIdentityRegister,{userId:"42",connectionKey:"feishu-admin",issuer:"https://open.feishu.cn",subject:"ou_x"});
  // 解除绑定:白名单 key 字符集之外的路径在 BFF 拒绝,合法路径转发 Core。
  assert.equal((await post("/api/auth/control/admin-identities/8/revoke/extra",{},auth)).status,404);
  assert.equal((await post("/api/auth/control/admin-identities/a.b/revoke",{},auth)).status,404);
  assert.equal(adminIdentityRevokePath,"");
  assert.equal((await post("/api/auth/control/admin-identities/8/revoke",{},auth)).status,200);
  assert.equal(adminIdentityRevokePath,"/api/auth/control/admin-identities/8/revoke");
});
test("admin SSO begin proxies anonymously and returns only the redirect target",async()=>{
  const before=upstreamCalls, begin=(body: unknown)=>post("/api/auth/admin/sso/begin",body);
  // 跨站发起在 BFF 拦下,不触达 Core。
  const cross=await fetch(url+"/api/auth/admin/sso/begin",{method:"POST",headers:{"Content-Type":"application/json",Origin:"https://evil.example"},body:JSON.stringify({realmKey:"fixture-realm",connectionKey:"feishu-admin"})});
  assert.equal(cross.status,403);
  assert.equal(upstreamCalls,before);
  assert.equal((await begin({realmKey:"fixture-realm/../escape",connectionKey:"x"})).status,400);
  assert.equal((await begin({realmKey:"fixture-realm",connectionKey:"has space"})).status,400);
  assert.equal((await begin({realmKey:"fixture-realm",connectionKey:"feishu-admin",transactionId:"forged"})).status,400);
  assert.equal(upstreamCalls,before);
  // 成功:仅透传 authorizationUrl,事务 id/过期时间不出 BFF;begin 匿名转发(不带会话)。
  const response=await begin({realmKey:"fixture-realm",connectionKey:"feishu-admin"});
  assert.equal(response.status,200);
  const body=await response.json();
  assert.deepEqual(Object.keys(body),["authorizationUrl"]);
  assert.equal(body.authorizationUrl,ssoBeginUrl);
  assert.equal(ssoBeginPath,"/api/auth/realms/fixture-realm/begin");
  assert.deepEqual(ssoBeginBody,{connectionKey:"feishu-admin",applicationKey:"admin-app"});
  // Core 响应形状不达标:一律 503,不把异常数据交给浏览器。
  ssoBeginOutcome="form";assert.equal((await begin({realmKey:"fixture-realm",connectionKey:"feishu-admin"})).status,503);
  ssoBeginOutcome="no-url";assert.equal((await begin({realmKey:"fixture-realm",connectionKey:"feishu-admin"})).status,503);
  // Core 限流(200006)透传为 429 + loginRateLimited,登录页据此展示限流文案。
  ssoBeginOutcome="rate";
  const limited=await begin({realmKey:"fixture-realm",connectionKey:"feishu-admin"});
  assert.equal(limited.status,429);
  assert.equal((await limited.json()).error,"loginRateLimited");
});
test("the SSO callback exchanges tickets for an HttpOnly session and routes link tokens",async()=>{
  const ticket="t".repeat(43), request=(query: string)=>adminSsoCallback(new Request("http://localhost:8090/sso/callback?"+query));
  const ok=await request("admin_sso_ticket="+ticket);
  assert.equal(ok.status,303);
  assert.equal(ok.headers.get("Location"),"/");
  const cookie=ok.headers.get("Set-Cookie")||"";
  assert.ok(cookie.startsWith(SESSION_COOKIE+"="+encodeURIComponent(token)),cookie);
  assert.match(cookie,/HttpOnly/);
  assert.equal(ssoExchangeTicket,ticket);
  // 票据形状不对:不请求 Core,直接回登录页。
  const before=upstreamCalls;
  assert.equal((await request("admin_sso_ticket=too-short")).headers.get("Location"),"/login?sso=invalid");
  assert.equal(upstreamCalls,before);
  // Core 拒绝(过期/一次性已用):引导重新登录。
  ssoExchangeOutcome="expired";
  assert.equal((await request("admin_sso_ticket="+ticket)).headers.get("Location"),"/login?sso=expired");
  // 兑换结果不含合法会话:通用失败态。
  ssoExchangeOutcome="empty";
  assert.equal((await request("admin_sso_ticket="+ticket)).headers.get("Location"),"/login?sso=failed");
  // 绑定令牌:只转交给 /sso/link,令牌形状校验后编码透传。
  assert.equal((await request("admin_sso_link="+ticket)).headers.get("Location"),"/sso/link?token="+ticket);
  assert.equal((await request("admin_sso_link=malformed!")).headers.get("Location"),"/login?sso=invalid");
  assert.equal((await request("noise=1")).headers.get("Location"),"/login");
});
test("first-login link completion requires a password session and forwards the one-time token",async()=>{
  const link="l".repeat(43), complete=(body: unknown, headers: Record<string,string>={})=>post("/api/sso/link/complete",body,headers);
  const before=upstreamCalls;
  assert.equal((await complete({link})).status,401,"no session cookie");
  assert.equal((await complete({link:"short"},auth)).status,400);
  assert.equal(upstreamCalls,before);
  const done=await complete({link},auth);
  assert.equal(done.status,200);
  assert.deepEqual(await done.json(),{ok:true,linked:true});
  assert.deepEqual(ssoLinkCompleteBody,{link});
  // Core 拒绝(令牌过期/不属于当前账号):401 并清本地会话。
  ssoLinkOutcome="rejected";
  const rejected=await complete({link},auth);
  assert.equal(rejected.status,401);
  assert.ok((rejected.headers.get("Set-Cookie")||"").startsWith(SESSION_COOKIE+"=;"),"clears the session cookie");
  // Core 未确认 linked:不给模糊成功,按不可用处理。
  ssoLinkOutcome="bad";
  assert.equal((await complete({link},auth)).status,503);
});
test("login SSO methods degrade to password-only when the admin public config is absent",async()=>{
  assert.deepEqual(await adminSsoMethods(),[{realmKey:"fixture-realm",connectionKey:"feishu-admin",name:"飞书",icon:"",displayOrder:1}]);
  ssoPublicConfig={methods:[{realmKey:"fixture-realm",connectionKey:"feishu-admin",name:"飞书",icon:"",displayOrder:1},{realmKey:"broken"}]};
  assert.equal((await adminSsoMethods()).length,1,"malformed entries are dropped");
  ssoPublicConfig={methods:"garbage"};
  assert.deepEqual(await adminSsoMethods(),[]);
  state="unavailable";
  assert.deepEqual(await adminSsoMethods(),[],"Core outage leaves the login page password-only");
  state="ready";
  const dictionary=JSON.parse(readFileSync(new URL("../src/lib/messages/zh-CN.json",import.meta.url),"utf8")) as Dictionary;
  assert.equal(renderToString(createElement(AdminSsoButtons,{methods:[],t:dictionary})),"");
  const html=renderToString(createElement(AdminSsoButtons,{methods:[{realmKey:"fixture-realm",connectionKey:"feishu-admin",name:"飞书",icon:"",displayOrder:1}],t:dictionary}));
  assert.match(html,/使用 飞书 继续/);
  assert.match(html,/role="separator"/);
});
test("service management accepts the canonical fifty-character key and rejects longer paths before forwarding",async()=>{
  permissions=["platform:service:write"];serviceWritePath="";
  const update=(key:string)=>fetch(url+"/api/services/"+key,{method:"PUT",headers:{...auth,Origin:process.env.MOSAIC_ADMIN_PUBLIC_URL!,"Content-Type":"application/json"},body:JSON.stringify({name:"Fixture",baseUrl:"http://fixture",expectedRevision:1,expectedServiceId:51})});
  assert.equal((await update("a".repeat(50))).status,200);assert.equal(serviceWritePath,"/api/system/services/"+"a".repeat(50));serviceWritePath="";
  assert.equal((await update("a".repeat(51))).status,404);assert.equal(serviceWritePath,"");
});
test("login sets a host-only HttpOnly session for the issued token lifetime without returning token JSON",async()=>{
  const startedAt = Math.floor(Date.now() / 1000);
  const r=await post("/api/session",{account:"fixture-account",password:"fixture-password",});
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,state:"ready"});
  const cookie=r.headers.get("set-cookie")!;assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Lax/);assert.match(cookie,/Path=\//);assert(!cookie.includes("Domain="));
  const maxAge = Number(/(?:^|; )Max-Age=(\d+)/.exec(cookie)?.[1]);
  assert.ok(maxAge >= tokenExpiresAt - Math.floor(Date.now() / 1000) - 1);
  assert.ok(maxAge <= tokenExpiresAt - startedAt);
});
test("HTTPS configuration produces a Secure cookie",async()=>{
  process.env.MOSAIC_ADMIN_PUBLIC_URL="https://admin.example.test";
  const r=await post("/api/session",{account:"fixture-account",password:"fixture-password",});
  assert.match(r.headers.get("set-cookie")!,/; Secure/);
});
test("the caller cannot choose upstream authorization or another profile ID",async()=>{
  const r=await fetch(url+"/api/me?id=99",{headers:{...auth,Authorization:"Bearer attacker"}});
  assert.equal(r.status,200);const user=await r.json();assert.equal(user.id,"42");assert.equal(lastAuthorization,"Bearer "+token);
  for(const field of ["password","salt","accessToken","refreshToken"])assert(!Object.hasOwn(user,field));
});
test("cross-origin writes are rejected before contacting Core",async()=>{
  const r=await post("/api/session",{account:"fixture-account",password:"fixture-password"},{Origin:"https://evil.example"});
  assert.equal(r.status,403);assert.equal(loginCalls,0);
});
test("login validation returns a localized error key without leaking upstream data",async()=>{
  const r=await post("/api/session",{account:"fixture-account",password:"wrong",});
  assert.equal(r.status,400);assert.deepEqual(await r.json(),{error:"invalidLogin"});
});
test("expiry clears the session, but an upstream fault preserves it and returns 503",async()=>{
  state="expired";let r=await fetch(url+"/api/me",{headers:auth});assert.equal(r.status,401);assert.match(r.headers.get("set-cookie")!,/Max-Age=0/);
  state="unavailable";r=await fetch(url+"/api/me",{headers:auth});assert.equal(r.status,503);assert.equal(r.headers.get("set-cookie"),null);assert.deepEqual(await r.json(),{error:"unavailable"});
});
test("article reads use current permissions and an explicit query whitelist",async()=>{
  let r=await fetch(url+"/api/articles?keyword=demo&target=https://evil.example",{headers:auth});assert.equal(r.status,200);assert.equal((await r.json()).items[0].title,"From Core");assert(!lastQuery.includes("target"));
  permissions=[];r=await fetch(url+"/api/articles",{headers:auth});assert.equal(r.status,403);assert.equal(articleCalls,1);
});
test("setup succeeds once and an installed instance refuses a second attempt",async()=>{
  initialized=false;const payload={account:"fixture-admin",password:"fixture-password",siteName:"Fixture"};
  assert.equal((await post("/api/setup",payload)).status,200);assert.equal((await post("/api/setup",payload)).status,409);
});
test("setup omits empty optional fields and preserves the chosen password",async()=>{
  initialized=false;
  const password="  chosen-password  ";
  const result=await post("/api/setup",{account:"installer",password,siteName:" My site ",email:"  ",fullName:""});
  assert.equal(result.status,200);
  assert.deepEqual(setupPayload,{account:"installer",password,siteName:"My site"});
});
test("anonymous entry-page language preferences remain constrained and same-origin",async()=>{
  state="unavailable";
  const response=await post("/api/preferences",{locale:"en-US"});
  assert.equal(response.status,200);
  assert.match(response.headers.get("set-cookie")!,/mosaic_admin_locale=en-US; Path=\/; HttpOnly; SameSite=Lax/);
  assert.equal((await post("/api/preferences",{locale:"arbitrary"})).status,400);
  assert.equal((await post("/api/preferences",{locale:"zh-CN"},{Origin:"https://evil.example"})).status,403);
});
test("database failures are unavailable rather than an invitation to install",async()=>{
  state="database-down";const r=await fetch(url+"/api/setup/status");assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:"unavailable"});
});
test("self profile writes require only a session and cannot select another actor or privileges",async()=>{
  permissions=[];ownProfile={};
  const put=(body:unknown,origin="http://localhost:8090")=>fetch(url+"/api/me",{method:"PUT",headers:{...auth,Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)});
  let response=await put({fullName:" My name ",email:"",phoneNum:""});assert.equal(response.status,200);assert.equal((await response.json()).fullName,"My name");
  for(const payload of [{fullName:"Attack",id:"99"},{type:0},{roleIds:["1"]},{credentialVersion:42}])assert.equal((await put(payload)).status,400);
  assert.equal((await put({fullName:"Cross-site"},"https://evil.example")).status,403);
  assert.equal(ownProfile.fullName,"My name");
});
test("own password change preserves whitespace, maps bad credentials and clears the browser session only on success",async()=>{
  const wrong=await post("/api/me/password",{currentPassword:"wrong",newPassword:"next-password"},auth);assert.equal(wrong.status,400);assert.equal((await wrong.json()).error,"wrongPassword");assert.equal(wrong.headers.get("set-cookie"),null);
  const good=await post("/api/me/password",{currentPassword:" old-password ",newPassword:" next-password "},auth);assert.equal(good.status,200);assert.deepEqual(personalPassword,{password:" old-password ",newPassword:" next-password "});assert.match(good.headers.get("set-cookie")!,/Max-Age=0/);
  assert.equal((await post("/api/me/password",{currentPassword:"old",newPassword:"short"},auth)).status,400);
});
test("locale preferences are constrained and logout expires the session",async()=>{
  const locale=await post("/api/preferences",{locale:"en-US"},auth);assert.equal(locale.status,200);assert.match(locale.headers.get("set-cookie")!,/mosaic_admin_locale=en-US/);
  assert.equal((await post("/api/preferences",{locale:"arbitrary"},auth)).status,400);
  const beforeLogout=upstreamCalls;
  const logout=await fetch(url+"/api/session",{method:"DELETE",headers:{Origin:"http://localhost:8090",...auth}});assert.equal(logout.status,200);assert.match(logout.headers.get("set-cookie")!,/Max-Age=0/);
  assert.equal(upstreamCalls,beforeLogout+1,"logout informs Core before clearing the Cookie");
  assert.equal((await logout.json()).revocation,"confirmed");
  assert.equal((await fetch(url+"/api/me",{headers:auth})).status,401,"replayed Cookie is rejected after confirmed revocation");
  const crossSite=await fetch(url+"/api/session",{method:"DELETE",headers:{Origin:"https://evil.example",...auth}});assert.equal(crossSite.status,403);assert.equal(crossSite.headers.get("set-cookie"),null);
});

test("logout failure clears only local identity and explicitly leaves server revocation unconfirmed",async()=>{
  state="unavailable";
  for (const [path,method] of [["session","DELETE"],["session/logout-all","POST"]]) {
    const response=await fetch(url+"/api/"+path,{method,headers:{Origin:"http://localhost:8090","Content-Type":"application/json",...auth},...(method==="POST"?{body:"{}"}:{})});
    assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:"revocationUnconfirmed",localSignedOut:true});assert.match(response.headers.get("set-cookie")!,/Max-Age=0/);
  }
});
test("recovery login and dedicated BFF paths never return JWTs or admit a restricted session to content",async()=>{
  sessionPurpose="password-change";
  const login=await post("/api/session",{account:"fixture-account",password:"fixture-password"});
  assert.equal(login.status,200);assert.deepEqual(await login.json(),{ok:true,state:"recovery"});
  assert.equal((await(await fetch(url+"/api/session",{headers:auth})).json()).purpose,"password-change");
  const protectedResponse=await fetch(url+"/api/articles",{headers:auth});assert.equal(protectedResponse.status,403);assert.equal((await protectedResponse.json()).error,"recoveryRequired");assert.equal(protectedResponse.headers.get("set-cookie"),null);
  assert.equal((await post("/api/session/recovery",{newPassword:"different-password",id:"another-user"},auth)).status,400);
  assert.equal((await post("/api/session/recovery",{newPassword:"字".repeat(30)},auth)).status,400);
  const changed=await post("/api/session/recovery",{newPassword:"different-password"},auth);
  assert.equal(changed.status,200);assert.deepEqual(await changed.json(),{ok:true,passwordChanged:true});assert.match(changed.headers.get("set-cookie")!,/HttpOnly/);
});
test("a committed password change followed by failed session creation instructs a new login",async()=>{
  recoveryRequiresLogin=true;sessionPurpose="password-change";
  const response=await post("/api/session/recovery",{newPassword:"different-password"},auth);
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{passwordChanged:true,requiresLogin:true});assert.match(response.headers.get("set-cookie")!,/Max-Age=0/);
});
test("all-device logout and refresh are exact self-service routes with Origin and field allowlists",async()=>{
  for(const path of ["session/logout-all","session/refresh","session/recovery"]) {
    assert.equal((await post("/api/"+path,{}, {...auth,Origin:"https://evil.example"})).status,403);
    assert.equal((await post("/api/"+path,{id:"another-user"},auth)).status,400);
  }
  const refreshed=await post("/api/session/refresh",{},auth);assert.equal(refreshed.status,200);assert.deepEqual(await refreshed.json(),{ok:true});assert.match(refreshed.headers.get("set-cookie")!,/HttpOnly/);
  const logout=await post("/api/session/logout-all",{},auth);assert.equal(logout.status,200);assert.deepEqual(await logout.json(),{ok:true,revocation:"confirmed"});
});
test("i18n BFF normalizes real Core shapes and checks write permission",async()=>{
  permissions=["platform:i18n:read"];
  const ns=await fetch(url+"/api/i18n/namespaces",{headers:auth});assert.deepEqual((await ns.json()).namespaces,[{namespace:"portal",keyCount:1,contentRevision:1,locales:["zh-CN","ja-JP"]}]);
  const entries=await fetch(url+"/api/i18n/entries?namespace=portal",{headers:auth});assert.equal((await entries.json()).items[0].key,"search");
  const missing=await fetch(url+"/api/i18n/missing?namespace=portal&locale=en-US",{headers:auth});assert.equal((await missing.json()).total,1);
  const write=await post("/api/i18n/entries",{namespace:"portal",key:"search",translations:{"zh-CN":"test"}},auth);assert.equal(write.status,403);
});

test("auth management preserves the Core super-admin boundary and explicit route whitelist",async()=>{
  permissions=["platform:auth:read","platform:auth:write"];
  assert.equal((await fetch(url+"/api/auth/control/summary",{headers:auth})).status,403);
  assert.equal((await post("/api/auth/control/connections",{connectionKey:"feishu-admin",driverKey:"feishu-web",entryDomain:"admin"},auth)).status,403);
  adminType=0;const summary=await fetch(url+"/api/auth/control/summary",{headers:auth});assert.equal(summary.status,200);const data=await summary.json();assert.equal(data.identityDomains[0].identityDomainId,"1");assert.equal(data.realms[0].publicConfig,null);
  // 管理域分区由 Core 行级 entryDomain 决定,BFF 原样透传给分区界面。
  assert.equal(data.realms[1].realmKey,"admin-fixture");assert.equal(data.realms[1].entryDomain,"admin");assert.equal(data.realms[1].realmId,"2");
  assert.equal(data.connections[0].connectionKey,"feishu-admin");assert.equal(data.connections[0].entryDomain,"admin");assert.equal(data.connections[0].connectionId,"9");
  assert.equal((await fetch(url+"/api/auth/control/credentials",{headers:auth})).status,404);
  assert.equal((await post("/api/auth/onboarding/sources",{}, {...auth,Origin:"https://evil.example"})).status,403);
  // 管理域 Connection 创建沿用白名单代理:跨站拒绝,同源请求体(含 runtimeSecret)原样转发。
  assert.equal((await post("/api/auth/control/connections",{connectionKey:"feishu-admin",driverKey:"feishu-web",entryDomain:"admin",runtimeSecret:{appSecret:"fixture-secret-value"}},{...auth,Origin:"https://evil.example"})).status,403);
  assert.equal(adminConnectionCreate,undefined);
  const created=await post("/api/auth/control/connections",{connectionKey:"feishu-admin",driverKey:"feishu-web",displayName:"飞书管理域",entryDomain:"admin",runtimeSecret:{appSecret:"fixture-secret-value"}},auth);
  assert.equal(created.status,200);
  assert.deepEqual(adminConnectionCreate,{connectionKey:"feishu-admin",driverKey:"feishu-web",displayName:"飞书管理域",entryDomain:"admin",runtimeSecret:{appSecret:"fixture-secret-value"}});
});

test("service reads and writes enforce separate permissions",async()=>{
 permissions=["platform:service:read"];
 const list=await fetch(url+"/api/services",{headers:auth});assert.equal(list.status,200);assert.equal((await list.json())[0].builtin,true);
 assert.equal((await post("/api/services",{key:"audit"},auth)).status,403);
 permissions=[];assert.equal((await fetch(url+"/api/services/status",{headers:auth})).status,403);
 assert.equal((await fetch(url+"/api/health")).status,200);
});

test("embedded admin proxy confines identity, strips cookies and rejects path traversal",async()=>{
 const make=(scope:string,parts:string[],token=delegation)=>adminPlaneProxy(new Request("http://localhost:8090/admin/"+scope+"/"+parts.join("/"),{headers:{Authorization:"Bearer "+token,Cookie:"mosaic_admin_session=never-forward",Origin:"null"}}),scope,parts);
 const response=await make("audit-demo",["api","records"]);assert.equal(response.status,200);assert.equal(response.headers.get("set-cookie"),null);assert.equal(gatewayCookie,"");assert.equal(gatewayAuthorization,"Bearer "+delegation);assert.equal(response.headers.get("access-control-allow-origin"),"null");
 assert.match(response.headers.get("content-security-policy")!,/sandbox/);assert(!response.headers.get("content-security-policy")!.includes("allow-same-origin"));
 embedTrust="first-party";assert.match((await make("audit-demo",["api","records"])).headers.get("content-security-policy")!,/allow-same-origin/);embedTrust="third-party";
 assert.equal((await make("another-scope",["api","records"])).status,403);
 assert.equal((await make("audit-demo",["api","records"],token)).status,403);
 assert.equal((await make("audit-demo",["..","api"])).status,400);
 const asset=await adminPlaneProxy(new Request("http://localhost:8090/admin/audit-demo/assets/app.js"),"audit-demo",["assets","app.js"]);assert.equal(asset.status,200);assert.equal(gatewayAuthorization,"");assert.equal(gatewayCookie,"");
 const sdkAsset=await adminPlaneProxy(new Request("http://localhost:8090/admin/audit-demo/admin-embed.js"),"audit-demo",["admin-embed.js"]);assert.equal(sdkAsset.status,200);assert.equal(gatewayAuthorization,"");
});

test("ESMApp assets pinned by an approved fragment reject changed bytes and redirects", async () => {
  const entry = "export const revision = 1;";
  const digest = createHash("sha256").update(entry).digest("hex");
  const parts = ["_esmapp", "assets", `entry-${digest}.js`];
  const endpoint = "http://localhost:8090/admin/audit-demo/" + parts.join("/");
  const requestAsset = (query = "") => adminPlaneProxy(new Request(endpoint + query), "audit-demo", parts);
  const published = await requestAsset();
  assert.equal(published.status, 200);
  assert.equal(await published.text(), entry);
  const changed = await requestAsset("?mode=changed");
  assert.equal(changed.status, 502);
  assert.equal(changed.headers.get("cache-control"), "no-store");
  const redirect = await requestAsset("?mode=redirect");
  assert.equal(redirect.status, 502);
  assert.equal(redirect.headers.get("location"), null);
});

test("operator creation uses the canonical account policy and preserves exact passwords", async()=>{
  permissions=["platform:user:write"];
  assert.equal((await post("/api/users",{account:"bad",password:"fixture-password"},auth)).status,400);
  const result=await post("/api/users",{account:"new_operator",password:"  exact-password  ",email:"",phoneNum:""},auth);
  assert.equal(result.status,200);assert.equal(userWrite.password,"  exact-password  ");assert.equal(Object.hasOwn(userWrite,"email"),false);
});
test("profile-only saves omit role writes and malformed role sets cannot pass BFF",async()=>{
  permissions=["platform:user:write"];
  const put=body=>fetch(url+"/api/users/51",{method:"PUT",headers:{...auth,Origin:"http://localhost:8090","Content-Type":"application/json"},body:JSON.stringify(body)});
  assert.equal((await put({fullName:"Renamed"})).status,200);assert.equal(Object.hasOwn(userWrite,"roleIds"),false);
  assert.equal((await put({roleIds:[1]})).status,400);
  assert.equal((await put({roleIds:[]})).status,200);assert.deepEqual(userWrite.roleIds,[]);
});
test("password reset requires write authority, forbids self and returns uncached temporary credentials",async()=>{
  permissions=["platform:user:read"];
  assert.equal((await post("/api/users/51/reset-password",{},auth)).status,403);
  permissions=["platform:user:write"];
  assert.equal((await post("/api/users/42/reset-password",{},auth)).status,403);
  const response=await post("/api/users/51/reset-password",{},auth);assert.equal(response.status,200);assert.equal((await response.json()).temporaryPassword,"fixture-temporary-value");assert.match(response.headers.get("cache-control"),/no-store/);
});

test("article list forwards its category filter alongside language and status",async()=>{
  permissions=["platform:content:read"];
  const result=await fetch(url+"/api/articles?categoryCode=technical-notes&language=en-US&status=draft",{headers:auth});
  assert.equal(result.status,200);const query=new URL(lastQuery,"http://fixture").searchParams;assert.equal(query.get("categoryCode"),"technical-notes");assert.equal(query.get("language"),"en-US");assert.equal(query.get("status"),"draft");
});

test("registered media content requires read permission, preserves owner rejection and never exposes a cacheable private response",async()=>{
  assert.equal((await fetch(url+"/api/media/51/content")).status,401);
  permissions=[];assert.equal((await fetch(url+"/api/media/51/content",{headers:auth})).status,403);
  permissions=["platform:file:read"];
  const response=await fetch(url+"/api/media/51/content",{headers:auth});assert.equal(response.status,200);assert.deepEqual(new Uint8Array(await response.arrayBuffer()),new Uint8Array([137,80,78,71,0,255,128]));assert.match(response.headers.get("cache-control"),/private.*no-store/);assert.equal(response.headers.get("set-cookie"),null);assert.equal(lastAuthorization,"Bearer "+token);
  assert.equal((await fetch(url+"/api/media/52/content",{headers:auth})).status,403);
  const document=await fetch(url+"/api/media/53/content",{headers:auth});assert.match(document.headers.get("content-disposition"),/^attachment/);assert.equal(document.headers.get("content-type"),"application/octet-stream");
});
test("media upload does not become public when visibility is omitted",async()=>{
  permissions=["platform:file:write"];
  const body=new FormData();body.set("file",new Blob([new Uint8Array([137,80,78,71])],{type:"image/png"}),"fixture.png");
  body.set("purpose", "media"); body.set("uploadId", crypto.randomUUID());
  const response=await fetch(url+"/api/media/upload",{method:"POST",headers:{...auth,Origin:"http://localhost:8090"},body});assert.equal(response.status,200);assert.match(mediaUploadBody,/name="accessType"\r\n\r\nprivate/);
});

test("media adapters preserve the complete storage key and reject incompatible list shapes",async()=>{
  permissions=["platform:file:read"];
  const response=await fetch(url+"/api/media",{headers:auth});assert.equal(response.status,200);const page=await response.json();assert.equal(page.items[0].fileKey,"e2e/admin-media/fixture.png");assert.equal(page.items[0].fileName,"Original.png");
  assert.equal((await fetch(url+"/api/media?keyword=malformed",{headers:auth})).status,503);
});
test("public proxy keys preserve UTF-8, percent signs and slashes through a single encoding boundary",async()=>{
  const key="legacy/中文/%2F/Case.png", response=await publicFile(key);
  assert.equal(response.status,200);assert.equal(mediaProxyPath,"/api/proxy/file/"+encodeURIComponent(key));
  await assert.rejects(publicFile(".."), {status:400});
});
test("private thumbnail reads constrain the variant and preserve the authenticated byte path",async()=>{
  permissions=["platform:file:read"];
  const response=await fetch(url+"/api/media/51/content?variant=thumbnail",{headers:auth});assert.equal(response.status,200);assert.equal(mediaContentPath,"/api/files/51/content?variant=thumbnail");
  assert.equal((await fetch(url+"/api/media/51/content?variant=other",{headers:auth})).status,400);
});


test("GitHub App handoff rejects requests without an Admin session before contacting Core", async () => {
  const before = upstreamCalls;
  const response = await fetch(url + "/api/deploy/onboarding/github-manifest/" + "a".repeat(43));
  assert.equal(response.status, 401);
  assert.equal(upstreamCalls, before);
});

test("application operations and diagnostics reach the actual BFF dispatcher with read permission and origin checks", async () => {
  const route = "/api/service-applications/related-app/", coreRoute = "/api/system/service-applications/related-app/";
  operationCalls = 0;
  for (const perms of [["platform:content:read"], ["platform:service:write"]]) {
    permissions = perms;
    assert.equal((await fetch(url + route + "operations", { headers: auth })).status, 403);
    assert.equal((await post(route + "diagnose", {}, auth)).status, 403);
  }
  assert.equal(operationCalls, 0);
  permissions = ["platform:service:read"];
  const read = await fetch(url + route + "operations", { headers: auth });
  assert.equal(read.status, 200);
  assert.equal(read.headers.get("cache-control"), "no-store");
  assert.deepEqual(await read.json(), { appId: "related-app", route: coreRoute + "operations" });
  const diagnostic = await post(route + "diagnose", {}, auth);
  assert.equal(diagnostic.status, 200);
  assert.deepEqual(await diagnostic.json(), { appId: "related-app", route: coreRoute + "diagnose" });
  assert.equal((await post(route + "diagnose", {}, { ...auth, Origin: "http://wrong.example" })).status, 403);
  assert.equal((await post(route + "diagnose", { url: "http://unregistered.invalid" }, auth)).status, 400);
  assert.equal((await fetch(url + route + "operations/extra", { headers: auth })).status, 404);
  assert.equal(operationCalls, 2);
});

test("preview links use the runtime public origin and actual article language instead of a build-time client constant", async()=>{
  const original=process.env.MOSAIC_PORTAL_PUBLIC_URL;
  try {
    process.env.MOSAIC_PORTAL_PUBLIC_URL="http://preview-one.test:9800";
    const options={method:"POST",headers:{Origin:process.env.MOSAIC_ADMIN_PUBLIC_URL!,Cookie:SESSION_COOKIE+"="+token,"Content-Type":"application/json"},body:JSON.stringify({articleId:"9",versionId:11})};
    const first=await fetch(url+"/api/preview-link",options);assert.equal(first.status,200);const data=await first.json();
    assert.equal(new URL(data.url).origin,"http://preview-one.test:9800");assert.equal(new URL(data.url).pathname,"/en-US/preview/9");assert(new URL(data.url).searchParams.get("token"));assert.equal(data.token,undefined);
    process.env.MOSAIC_PORTAL_PUBLIC_URL="https://preview-two.test";const second=await(await fetch(url+"/api/preview-link",options)).json();assert.equal(new URL(second.url).origin,"https://preview-two.test");
    assert.equal((await fetch(url+"/api/preview-token",options)).status,404);
  } finally { if(original===undefined)delete process.env.MOSAIC_PORTAL_PUBLIC_URL;else process.env.MOSAIC_PORTAL_PUBLIC_URL=original; }
});
