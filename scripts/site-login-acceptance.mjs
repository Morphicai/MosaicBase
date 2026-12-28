import assert from 'node:assert/strict';
import { fork, spawn, execFileSync } from 'node:child_process';
import { createServer, request } from 'node:http';
import { createServer as tls } from 'node:https';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url);
const { createPortal } = require('../packages/portal/dist/server.js');
const { MosaicServerSdk, verifyGatewayContext } = require('../packages/server-sdk/dist/index.js');
const home = resolve(import.meta.dirname, '..');
const root = mkdtempSync(join(tmpdir(), 'mosaic-site-login-'));
const verifyCheckout = process.env.MOSAIC_SITE_LOGIN_CHECKOUT === 'true';
const servers = [];
async function serve(server) {
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}
let core, defaultSite, browser, log = '', token, port, secret, sdk, failures = [];
const clean = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const random = () => randomBytes(24).toString('hex');
try {
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=portal.alpha.test',
    '-keyout',join(root,'key'),'-out',join(root,'cert')], {stdio:'ignore'});
  let pauseCallback = false, paused, holdRestore;
  const restorePath = '/api/auth/session/restore';
  const restoreHeader = 'x-mosaic-site-restore';
  const edge = await serve(tls({ key: readFileSync(join(root,'key')), cert:readFileSync(join(root,'cert')) }, (req,res) => {
    if (pauseCallback && req.url.startsWith('/auth/site/callback?')) {
      paused = req.url;
      res.writeHead(200,{'content-type':'text/plain'}).end('Paused');
      return;
    }
    const proxy = request({ host:'127.0.0.1', port, path:req.url, method:req.method,
      headers:{ ...req.headers, 'x-forwarded-proto':'https' } }, reply => {
        const forward = () => {
          res.writeHead(reply.statusCode, reply.headers);
          reply.pipe(res);
        };
        if (holdRestore && req.url === restorePath && req.headers[restoreHeader] && reply.statusCode === 204) {
          const held = holdRestore;
          holdRestore = undefined;
          held(forward);
        } else forward();
      });
    proxy.on('error', () => res.writeHead(502).end());
    req.pipe(proxy);
  }));
  const primary = 'https://portal.alpha.test:' + edge;
  const support = 'https://support.beta.test:' + edge;
  const other = 'https://support.alpha.test:' + edge;
  const routingSecret = random();
  core = fork(resolve(home,'examples/shell-consumer/scripts/isolated-core.cjs'), [], {
    cwd: resolve(home,'packages/core'), env: { ...clean, MOSAIC_PORTAL_PUBLIC_URL:primary, MOSAIC_PORTAL_ROUTING_SECRET:routingSecret, MOSAIC_ACCEPTANCE_PHASE:'menu' },
    stdio: ['ignore','pipe','pipe','ipc'],
  });
  for (const stream of [core.stdout,core.stderr]) stream.on('data',chunk => { log=(log+chunk).slice(-24000); });
  const corePort = await new Promise((ok,fail)=>{
    const timeout = setTimeout(()=>fail(Error('Core startup')), 60000);
    core.on('message',m=>{ if(m.type==='ready'){clearTimeout(timeout);ok(m.port);} if(m.type==='failure'){clearTimeout(timeout);fail(Error('fixture failed'));} });
  });
  const api = 'http://127.0.0.1:'+corePort+'/api';
  async function call(path, body) {
    const response=await fetch(api+'/'+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(token && {authorization:token})},
      body:body && JSON.stringify(body)});
    const result=await response.json();
    if(!response.ok||result.code!==200)throw Error(path+' '+response.status+' '+(result.message||result.msg));
    return result.data;
  }
  const password=random()+'Ab5!';
  await call('setup/initialize',{account:'admin',password,siteName:'Portal acceptance'});
  const login=await call('login',{account:'admin',password});
  token=login.accessToken.startsWith('Bearer ')?login.accessToken:'Bearer '+login.accessToken;
  const connection=await call('auth/control/connections',{connectionKey:'site-password',driverKey:'local-password',
    publicConfig:{version:1,loginIdentifiers:['username'],registrationEnabled:true,password:{minimumLength:8,maximumLength:128},recoveryEnabled:false,requireVerifiedIdentifier:false}});
  await call('auth/control/realms/default-client/connections',{connectionId:String(connection.connectionId),enabled:true,isDefault:true});
  const ticketPort = await serve(createServer(async(req,res)=>{
    try {
      if(req.url==='/api/health') return res.end('OK');
      assert(!req.headers.cookie?.includes('__Host-mosaic-'));
      const ctx=verifyGatewayContext({context:req.headers['x-mosaic-gateway-context'],signature:req.headers['x-mosaic-gateway-signature']},
        secret,{audience:'tickets'});
      if(ctx?.plane==='page') {
        const asset = /^\/tickets\/test-auth\/(remoteEntry\.js|__federation_expose_sdk\.[a-f0-9]+\.js)$/.exec(req.url);
        if (asset) return res.writeHead(200, {'content-type':'application/javascript'}).end(
          readFileSync(resolve(home,'packages/auth-sdk/dist/mf/browser',asset[1])));
        if (req.url.split('?')[0] === '/tickets/secure') return res.writeHead(200, {'content-type':'text/html'}).end(`<script>
          fetch('/api/auth/session').then(r=>r.json()).then(({data})=>{
            if (data.authenticated) document.title='Authenticated';
            else location.assign('/auth/site/login?'+new URLSearchParams({returnTo:location.pathname+location.search+location.hash}));
          });
        </script>`);
        return res.end('Ticket '+req.url);
      }
      if(ctx?.site) {
        const user=await sdk.getSiteSession(ctx.site,req.method,req.url);
        assert(user && user.realmKey==='default-client');
        assert.equal(await sdk.getSiteSession(ctx.site,req.method,req.url),null);
        if(req.url.endsWith('/999'))return res.writeHead(403).end();
        return res.end('ok');
      }
      res.writeHead(401).end();
    } catch(error) { failures.push(error.message); res.writeHead(500).end(); }
  }));
  const baseUrl='http://127.0.0.1:'+ticketPort;
  await call('system/services',{key:'tickets',name:'Tickets',baseUrl,entryType:'zone',pathPattern:'/tickets/*',scope:'tickets',enabled:true,
    trustLevel:'first-party',grants:['auth:introspect'],gatewayTargets:{page:{serviceKey:'tickets',basePath:'/tickets'},publicApi:{serviceKey:'tickets',basePath:'/public'}}});
  secret=await new Promise(resolve=>{
    const id=randomUUID(); core.on('message',m=>{ if(m.id===id)resolve(m.data.secret); });
    core.send({id,action:'service-identity',serviceKey:'tickets'});
  });
  sdk=new MosaicServerSdk({serviceKey:'tickets',baseUrl:api,serviceIdentitySecret:secret});
  const dm='system/portal-domains/';
  const mount={kind:'page',path:'/',zoneKey:'tickets'};
  const identity={applicationKey:'client-app',realmKey:'default-client',api:{scope:'tickets',zoneKey:'tickets',appKey:'desk',allow:['GET /v1/:id','POST /v1/:id']}};
  for(const origin of [support,other]){
    await call(dm+'publish',{expectedVersion:0,configuration:{origin,defaultApp:mount}});
    await call(dm+'identity',{origin,expectedVersion:1,identity});
  }
  const isolated='https://separate.beta.test:'+edge;
  const domain=await call('auth/control/identity-domains',{domainKey:'separate-users',name:'Separate'});
  await call('auth/control/realms',{realmKey:'separate',applicationKey:'client-app',identityDomainId:String(domain.identityDomainId),name:'Separate'});
  await call(dm+'publish',{expectedVersion:0,configuration:{origin:isolated,defaultApp:mount}});
  await call(dm+'identity',{origin:isolated,expectedVersion:1,identity:{...identity,realmKey:'separate'}});
  const siteDirectory=resolve(home,'packages/default-site');
  const siteRequire=createRequire(join(siteDirectory,'package.json'));
  const siteSocket=createServer().listen(0,'127.0.0.1');
  await once(siteSocket,'listening');
  const sitePort=siteSocket.address().port;
  await new Promise(resolve=>siteSocket.close(resolve));
  const siteUrl='http://127.0.0.1:'+sitePort;
  const serviceKey='mosaic-default-site';
  const services=await call('system/services');
  if (!services.some(row=>row.key===serviceKey)) {
    await call('system/services',{key:serviceKey,name:'Default Site',baseUrl:siteUrl,healthPath:'/api/health',
      entryType:'none',grants:['shell-config:read'],enabled:true});
  }
  const siteSecret=await new Promise(resolve=>{
    const id=randomUUID();
    function reply(m) {
      if(m.id===id) { core.off('message',reply);resolve(m.data.secret); }
    }
    core.on('message',reply);
    core.send({id,action:'service-identity',serviceKey});
  });
  defaultSite=spawn(process.execPath,[siteRequire.resolve('next/dist/bin/next'),'start','-H','127.0.0.1','-p',String(sitePort)],{
    cwd:siteDirectory,env:{...clean,NODE_ENV:'production',MOSAIC_API_URL:api,MOSAIC_SERVICE_KEY:serviceKey,MOSAIC_APP_ID:serviceKey,
      MOSAIC_SERVICE_IDENTITY_SECRET:siteSecret,NEXT_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','pipe'],
  });
  for (const stream of [defaultSite.stdout,defaultSite.stderr]) stream.on('data',chunk=>{log=(log+chunk).slice(-24000);});
  let ready=false;
  for (let i=0;i<80 && defaultSite.exitCode===null;i++) {
    ready=await fetch(siteUrl+'/api/health',{signal:AbortSignal.timeout(1000)}).then(r=>r.ok,()=>false);
    if(ready) break;
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  assert(ready,'Build Default Site before running its browser acceptance');
  port=await serve(createPortal({apiBaseUrl:api,siteUrl,publicUrl:primary,multiDomain:true,routingSecret,trustProxy:true,
    // The optional fixture publishes its checkout zone after the initial login.
    ...(verifyCheckout && {zoneTtlMs: 1000})}));
  browser=await chromium.launch({channel:'msedge',args:['--host-resolver-rules=MAP *.test 127.0.0.1','--no-proxy-server','--test-third-party-cookie-phaseout']});
  const context=await browser.newContext({ignoreHTTPSErrors:true});
  const page=await context.newPage();
  page.on('response',res=>{
    const path=new URL(res.url()).pathname;
    if (res.request().isNavigationRequest() || path.startsWith('/api/')) {
      console.log(res.request().method(),path.replace(/[\w-]{24,}/g,'*'),res.status());
    }
  });
  await page.goto(support+'/secure');
  await page.waitForURL(primary+'/auth?**');
  const resume=new URL(page.url()).searchParams.get('redirect');
  assert.match(resume,/^\/api\/site-oidc\/interaction\/[\w-]+$/);
  // Create a primary-only session like one established before the center was deployed.
  await page.goto(primary+'/tickets/42');
  const registered=await page.evaluate(async password=>{
    const res=await fetch('/api/auth/realms/default-client/connections/site-password/register',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({username:'site_visitor',password})});
    return [res.status,(await res.json()).code];
  },password);
  assert.deepEqual(registered,[200,200]);
  const start=(site,path)=>site+'/auth/site/login?'+new URLSearchParams({returnTo:path});
  const get=(tab,path,method='GET')=>tab.evaluate(async ({path,method})=> (await fetch(path,{method})).status,{path,method});
  const session=tab=>tab.evaluate(async()=> (await (await fetch('/api/auth/session')).json()).data?.authenticated);
  assert(await session(page));
  await context.clearCookies({name:'__Host-mosaic-center'});
  assert.equal((await page.goto(primary+resume)).status(),401);
  assert(await session(page));
  await page.goto(start(support,'/secure'));
  await page.waitForURL(primary+'/auth?**');
  const form=page.locator('.site-auth-page form');
  await form.locator('input[autocomplete="username"]').fill('site_visitor');
  await form.locator('input[type="password"]').fill(password);
  assert.equal(await page.locator('.site-auth-footer a').getAttribute('href'),'/');
  await form.locator('button[type="submit"]').click();
  await page.waitForURL(support+'/secure');
  await page.waitForFunction(()=>document.title==='Authenticated');
  assert.equal(page.url(),support+'/secure');
  if (verifyCheckout) {
    const { verifyMappedCheckout } = await import('../packages/order-service/scripts/verify-mapped-checkout.mjs');
    await verifyMappedCheckout({ primary, origin: 'https://business.beta.test:' + edge, context, call, core, root, clean, api });
  }
  assert.equal(await get(page,'/api/auth/session/logout','POST'),200);
  await page.goto(support+'/secure?page=3#anchor');
  await page.waitForFunction(()=>document.title==='Authenticated');
  assert.equal(page.url(),support+'/secure?page=3#anchor');
  const first=await page.goto(start(support,'/42?page=2#notes'));
  assert.equal(first.status(),200);
  assert.equal(page.url(),support+'/42?page=2#notes');
  assert(await session(page));
  const center=await context.newPage();
  await center.goto(primary+'/tickets/42');
  assert.equal(await get(center,'/api/auth/session/refresh','POST'),200);
  assert(await session(page));
  assert.equal(await get(page,'/api/tickets/v1/42'),200);
  assert.equal(await get(page,'/api/tickets/v1/42','POST'),200);
  assert.equal(await get(page,'/api/tickets/v1/999'),403);
  assert.equal(await get(page,'/api/tickets/other'),404);
  const boundary=await context.newPage();
  await boundary.goto(start(isolated,'/81'));
  assert.equal(new URL(boundary.url()).origin,primary);
  assert.equal(new URL(boundary.url()).searchParams.get('realm'),'separate');
  await boundary.goto(isolated+'/81');
  assert.equal(await session(boundary),false);
  assert.equal(await get(boundary,'/api/tickets/v1/81'),401);
  await boundary.close();
  const second=await context.newPage();
  await second.goto(other+'/99?page=2#notes');
  assert.equal(await session(second),false);
  const installAuth = async (tab, origin) => {
    await tab.addScriptTag({url:origin+'/test-auth/remoteEntry.js'});
    await tab.evaluate(async () => {
      const {createSdk} = (await window.mosaic_auth_browser.get('./sdk'))();
      const request = (path, method) => fetch('/api'+path,{method,credentials:'same-origin'}).then(r=>r.json());
      window.fixtureAuth = createSdk({options:{realmKey:'default-client'},signal:new AbortController().signal,
        http:{get:path=>request(path,'GET'),post:path=>request(path,'POST')}});
    });
  };
  await installAuth(second,other);
  let navigations = 0;
  second.on('framenavigated', frame => { if (frame === second.mainFrame()) navigations++; });
  let restoredFlow;
  second.on('request', req => {
    if (new URL(req.url()).pathname === restorePath && req.headers()[restoreHeader]) restoredFlow = req.headers()[restoreHeader];
  });
  assert.equal(await second.evaluate(async()=>!!(await window.fixtureAuth.restoreSession()).data?.user),true);
  assert.equal(second.url(),other+'/99?page=2#notes');
  assert.equal(navigations,0);
  assert.equal(await get(second,'/api/tickets/v1/99'),200);
  assert(restoredFlow);
  const restore = (tab, flow) => tab.evaluate(async ({path,header,flow})=>{
    const response=await fetch(path,{method:'POST',headers:flow ? {[header]:flow} : {}});
    return {status:response.status,...(response.status===200 ? await response.json() : {})};
  },{path:restorePath,header:restoreHeader,flow});
  const approve = (tab, center, flow) => tab.evaluate(async ({center,header,flow})=>{
    try {
      return (await fetch(center+'/api/site-oidc/restore',{method:'POST',credentials:'include',headers:{[header]:flow}})).status;
    } catch { return 0; }
  },{center,header:restoreHeader,flow});
  await context.clearCookies({name:'__Host-mosaic-site-restored'});
  assert.equal((await restore(second,restoredFlow)).status,403);
  const raceFlow=(await restore(second)).data.flow;
  assert.equal(await approve(second,primary,raceFlow),204);
  const pause = new Promise(resolve => { holdRestore=resolve; });
  const finish = restore(second,raceFlow);
  const forward = await Promise.race([pause,finish.then(({status})=>{throw Error('Restore response was not captured: '+status);})]);
  assert.equal(await get(second,'/api/auth/session/logout','POST'),200);
  forward();
  assert.equal((await finish).status,204);
  assert.equal(await session(second),false);
  assert.equal(await get(second,'/api/tickets/v1/99'),401);
  assert.equal(await second.evaluate(async()=>!!(await window.fixtureAuth.restoreSession()).data?.user),false);
  assert.equal(navigations,0);
  assert.equal((await restore(second)).status,204);
  // A different registrable domain cannot authorize the background transfer.
  const crossContext=await browser.newContext({ignoreHTTPSErrors:true});
  try {
    await crossContext.addCookies((await context.cookies(primary)).filter(c=>c.name==='__Host-mosaic-center'));
    const crossTab=await crossContext.newPage();
    await crossTab.goto(support+'/89');
    const crossFlow=(await restore(crossTab)).data.flow;
    assert.equal(await approve(crossTab,primary,crossFlow),0);
    assert.equal(await session(crossTab),false);
    await crossTab.goto(start(support,'/89'));
    assert.equal(await get(crossTab,'/api/tickets/v1/89'),200);
  } finally { await crossContext.close(); }
  // A delayed exchange for the previous buyer cannot become a fallback after
  // a deliberate login replaces that buyer and its new center session ends.
  const switchContext=await browser.newContext({ignoreHTTPSErrors:true});
  try {
    await switchContext.addCookies((await context.cookies(primary)).filter(c=>c.name==='__Host-mosaic-center'));
    const pendingTab=await switchContext.newPage();
    await pendingTab.goto(other+'/81');
    const oldFlow=(await restore(pendingTab)).data.flow;
    assert.equal(await approve(pendingTab,primary,oldFlow),204);
    const held=new Promise(resolve=>{holdRestore=resolve;});
    const pendingResponse=restore(pendingTab,oldFlow);
    const deliver=await Promise.race([held,pendingResponse.then(()=>{throw Error('Account-switch response was not held');})]);
    const loginTab=await switchContext.newPage();
    await loginTab.goto(primary+'/tickets/81');
    assert.equal(await loginTab.evaluate(async password => {
      const response=await fetch('/api/auth/realms/default-client/connections/site-password/register',{
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'another_visitor',password}),
      });
      return (await response.json()).code;
    },password),200);
    const accountTab=await switchContext.newPage();
    await accountTab.goto(other+'/81');
    await installAuth(accountTab,other);
    const returned=accountTab.waitForURL(other+'/81?page=2#notes');
    await accountTab.evaluate(()=>window.fixtureAuth.signInAtSite('/81?page=2&utm_source=test#notes'));
    await returned;
    deliver();
    assert.equal((await pendingResponse).status,204);
    assert.equal(await get(accountTab,'/api/tickets/v1/81'),200);
    assert.equal(await get(loginTab,'/api/auth/session/logout','POST'),200);
    assert.equal(await session(accountTab),false);
    assert.equal(await get(accountTab,'/api/tickets/v1/81'),401);
    assert.equal(await session(center),true);
  } finally { await switchContext.close(); }
  await Promise.all([page.goto(start(support,'/43')),second.goto(start(other,'/99'))]);
  assert.equal(page.url().split('#')[0],support+'/43');
  assert.equal(second.url().split('#')[0],other+'/99');
  assert.equal(await get(page,'/api/auth/session/refresh','POST'),200);
  assert.equal(await get(page,'/api/auth/session/logout','POST'),200);
  assert.equal(await session(page),false);
  assert(await session(second));
  await page.goto(start(support,'/44'));
  assert(await session(page));
  const intercepted=await context.newPage();
  pauseCallback=true;
  await intercepted.goto(start(support,'/88'));
  pauseCallback=false;
  assert(paused);
  await call(dm+'disable',{origin:support,expectedVersion:2});
  assert.equal(await get(page,'/api/auth/session'),404);
  await call(dm+'rollback',{origin:support,expectedVersion:3,version:2});
  assert.equal(await get(page,'/api/auth/session'),404);
  await call(dm+'identity',{origin:support,expectedVersion:4,identity});
  assert.equal(await session(page),false);
  assert.equal((await intercepted.goto(support+paused)).status(),403);
  await intercepted.close();
  await page.goto(start(support,'/45'));
  await context.clearCookies({name:'__Host-mosaic-site',domain:'support.alpha.test'});
  const revokedFlow=(await restore(second)).data.flow;
  assert.equal(await approve(second,primary,revokedFlow),204);
  assert.equal(await get(page,'/api/auth/session/logout-all','POST'),200);
  assert.equal((await restore(second,revokedFlow)).status,403);
  assert.equal(await session(page),false);
  assert.equal(await session(second),false);
  assert.equal(await session(center),false);
  assert.deepEqual(failures,[]);
  console.log('PASS real Auth browser MF, same-site restore, protected API, late logout, replay, cross-site OIDC and revocation');
} catch(error){
  console.error(log.split('\n').filter(s=>/Error|Exception|failed/i.test(s) && !/authorization|cookie|token|password|state|secret/i.test(s)).map(s=>s.slice(0,135)).slice(-4));
  throw new Error(String(error.message).split('\n')[0].split('?')[0]);
} finally {
  await browser?.close();
  defaultSite?.kill();
  core?.kill();
  for(const server of servers) {server.closeAllConnections();server.close();}
  rmSync(root,{recursive:true,force:true});
}
