import { provisionDefaultSite } from '../../../scripts/lib/default-site-fixture.mjs';
import { fork, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { runUsersAcceptance } from './users-acceptance.mjs';
import { runIndependentAppAcceptance } from './independent-app-acceptance.mjs';
import { runContentAcceptance } from './content-acceptance.mjs';
import { runMediaAcceptance } from './media-acceptance.mjs';
import { runSiteAcceptance } from './site-acceptance.mjs';
import { runSiteMenuAcceptance } from './site-menu-acceptance.mjs';
import { runI18nAcceptance } from './i18n-acceptance.mjs';
import { runAuthManagementAcceptance } from './auth-acceptance.mjs';
import { runServiceGovernanceAcceptance } from './service-governance-acceptance.mjs';
import { runBootstrapDefaultsAcceptance } from './bootstrap-defaults-acceptance.mjs';
import { runDeploymentAcceptance } from './deployment-acceptance.mjs';
import { exerciseEmbedBootstrapRecovery, exerciseEmbedRefreshRecovery } from './embed-recovery-acceptance.mjs';
const root = resolve(import.meta.dirname, '../../..');
const requireApi = createRequire(join(root, 'packages/core/package.json'));
const requireAdmin = createRequire(join(root, 'packages/mosaic-admin/package.json'));
const { chromium, expect } = requireAdmin('@playwright/test');
const generatedFiles=['mosaic-admin','default-site'].flatMap(pkg=>['next-env.d.ts','tsconfig.json'].map(name=>{const path=join(root,'packages',pkg,name);return [path,existsSync(path)?readFileSync(path):null];}));
const artifacts = mkdtempSync(join(tmpdir(), 'mosaic-foundations-'));
const outputFolder='.next/foundation-'+crypto.randomUUID();
const previewSecret=randomBytes(32).toString('hex');
const api = fork(join(root, 'packages/core/scripts/mosaic-admin-browser-fixture.cjs'), [], { cwd: join(root, 'packages/core'), env: { ...process.env, MOSAIC_PREVIEW_SECRET:previewSecret, MOSAIC_FOUNDATION_ACCEPTANCE: 'true',...(['media','site'].includes(process.env.MOSAIC_ACCEPTANCE_PHASE)?{MOSAIC_FOUNDATION_STORAGE:'local'}:{}) }, stdio: ['ignore','pipe','pipe','ipc'] });
let readyResolve, readyReject;
const ready = new Promise((yes,no) => { readyResolve=yes; readyReject=no; });
const requests = new Map();
api.on('message', message => {
  if(message.type==='ready') readyResolve(message.port);
  else if(message.type==='failure') readyReject(new Error(message.error));
  else if(requests.has(message.id)) { const [yes,no]=requests.get(message.id);requests.delete(message.id);message.ok?yes(message.data):no(new Error(message.error)); }
});
api.stdout.on('data',()=>{}); api.stderr.on('data',()=>{});
api.on('exit',(code,signal)=>{readyReject(new Error(`Acceptance API exited (${code ?? signal})`));});
const command = action => new Promise((yes,no)=>{const id=crypto.randomUUID();const timer=setTimeout(()=>{requests.delete(id);no(new Error('Fixture command timed out: '+action.action));},10000);requests.set(id,[value=>{clearTimeout(timer);yes(value);},error=>{clearTimeout(timer);no(error);}]);api.send({id,...action},error=>{if(error){clearTimeout(timer);requests.delete(id);no(error);}});});
const freePort=()=>new Promise(yes=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>yes(p));});});
let admin, portal, sample, browser, siteFixture, editorPrepared=false;
const checks=[];
async function check(name, fn) { await fn();checks.push(name);console.log('PASS '+name); }
async function chooseLanguage(page,language){await page.getByRole('combobox',{name:/Interface language|界面语言/}).click();const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/preferences')&&r.request().method()==='POST'),page.getByRole('option',{name:language==='en-US'?'English':'简体中文',exact:true}).click()]);assert.equal(response.status(),200);await page.waitForFunction(locale=>document.documentElement.lang===locale,language);await page.locator('[role="listbox"]').waitFor({state:'hidden'});}

async function startSiteFixture(portalOrigin, apiPort, context) {
  const cookie = (await context.cookies()).find(item => item.name === 'mosaic_admin_session');
  const raw = decodeURIComponent(cookie.value), token = raw.startsWith('Bearer ') ? raw : 'Bearer ' + raw;
  const apiUrl = `http://127.0.0.1:${apiPort}/api`;
  const getIdentity = serviceKey => command({ action: 'service-identity', serviceKey });
  if (['app', 'menu'].includes(process.env.MOSAIC_ACCEPTANCE_PHASE)) {
    const serviceKey = 'mosaic-default-site';
    const response = await fetch(apiUrl + '/system/services', {
      method: 'POST', headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: serviceKey, name: 'Default application', baseUrl: portalOrigin,
        healthPath: '/api/health', entryType: 'none', grants: ['shell-config:read'], enabled: true }),
    });
    assert.equal((await response.json()).code, 200, 'Register the site fixture with the global MF registry');
    const identity = await getIdentity(serviceKey);
    siteFixture = { environment: { MOSAIC_API_URL: apiUrl, MOSAIC_APP_ID: serviceKey,
      MOSAIC_SERVICE_KEY: serviceKey, MOSAIC_SERVICE_IDENTITY_SECRET: identity.secret }, close: () => {} };
  } else {
    siteFixture = await provisionDefaultSite({ apiUrl, token, origin: portalOrigin, getIdentity });
  }
  portal = spawn(process.execPath, [join(root, 'packages/portal/dist/main.js'), '--dev'], {
    cwd: root, env: { ...process.env, ...siteFixture.environment, PORT: new URL(portalOrigin).port, MOSAIC_LISTEN_HOST: '127.0.0.1', MOSAIC_SITE_OUTPUT_DIR: outputFolder }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  portal.stdout.on('data',data=>writeFileSync(join(artifacts,'site-runtime.log'),data,{flag:'a',mode:0o600}));
  portal.stderr.on('data',data=>writeFileSync(join(artifacts,'site-runtime.log'),data,{flag:'a',mode:0o600}));
  for (let i=0;i<120;i++) {
    if (portal.exitCode !== null) throw new Error('Reference Portal exited; build Portal and selected MF artifacts first');
    try { if((await fetch(portalOrigin+'/api/health',{signal:AbortSignal.timeout(2000)})).ok)return; } catch {}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  throw new Error('Reference Portal startup timed out');
}

try {
  const apiPort = await ready;
  let contentPortalOrigin;
  if(['content','media','site','i18n','app','menu'].includes(process.env.MOSAIC_ACCEPTANCE_PHASE)) {
    const port=await freePort(); contentPortalOrigin=`http://127.0.0.1:${port}`;
  }
  const adminPort = await freePort();
  const origin = `http://127.0.0.1:${adminPort}`;
  // Separate output folder prevents dev/build corruption of the user's running server.
  const adminEnv={...process.env,MOSAIC_API_URL:`http://127.0.0.1:${apiPort}/api`,MOSAIC_ADMIN_PUBLIC_URL:origin,MOSAIC_ADMIN_OUTPUT_DIR:outputFolder,MOSAIC_PREVIEW_SECRET:previewSecret,...(contentPortalOrigin?{MOSAIC_PORTAL_PUBLIC_URL:contentPortalOrigin}:{})};
  const production=process.env.MOSAIC_ACCEPTANCE_PRODUCTION==='true';
  if(production) {
    const build=spawn(process.execPath,[requireAdmin.resolve('next/dist/bin/next'),'build'],{cwd:join(root,'packages/mosaic-admin'),env:adminEnv,stdio:['ignore','pipe','pipe']});
    let output='';build.stdout.on('data',data=>output+=data);build.stderr.on('data',data=>output+=data);
    const code=await new Promise((resolve,reject)=>{build.on('error',reject);build.on('exit',resolve);});
    writeFileSync(join(artifacts,'admin-build.log'),output);
    assert.equal(code,0,'Production admin build failed; see '+artifacts+'/admin-build.log');
    console.log('PASS production admin build');
  }
  admin = spawn(process.execPath,[requireAdmin.resolve('next/dist/bin/next'),production?'start':'dev','-p',String(adminPort),'-H','127.0.0.1'],{cwd:join(root,'packages/mosaic-admin'),env:adminEnv,stdio:['ignore','pipe','pipe']});
  admin.stdout.on('data',data=>writeFileSync(join(artifacts,'admin-runtime.log'),data,{flag:'a',mode:0o600}));admin.stderr.on('data',data=>writeFileSync(join(artifacts,'admin-runtime.log'),data,{flag:'a',mode:0o600}));
  for(let i=0;i<120;i++){try{const r=await fetch(origin+'/setup',{signal:AbortSignal.timeout(2000)});if(r.ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
  browser=await chromium.launch({headless:true,...(['deploy','bootstrap-defaults','services','menu','app'].includes(process.env.MOSAIC_ACCEPTANCE_PHASE)?{channel:'msedge'}:{})});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});const page=await context.newPage();page.setDefaultTimeout(60000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',message=>{if(message.type()==='error')console.error('Browser error: '+message.text());if(/hydrated|Hydration failed/.test(message.text()))errors.push(message.text());});
  const password=requireApi(process.env.MOSAIC_ACCEPTANCE_COMPILED==='true'?'./dist/src/shared/testing/credentials.js':'./src/shared/testing/credentials.ts').TEST_ADMIN_PASSWORD;
  await page.goto(origin+'/setup');
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='ui') await page.locator('input[name="siteName"]').fill('Seed acceptance site');
  await page.locator('input[name="account"]').fill('admin');await page.locator('input[name="password"]').fill(password);await page.locator('input[name="confirmPassword"]').fill(password);
  await page.getByRole('button',{name:'创建站点',exact:true}).click();
  await page.waitForURL('**/login');
  await page.locator('input[name="account"]').fill('admin');await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button',{name:'登录',exact:true}).click();await page.waitForURL(origin+'/');
  if(contentPortalOrigin) await startSiteFixture(contentPortalOrigin,apiPort,context);
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='menu') {
    await runSiteMenuAcceptance({ page, browser, origin, portalOrigin: contentPortalOrigin, chooseLanguage, check });
    assert.deepEqual(errors, []);
    writeFileSync(join(artifacts,'result.json'),JSON.stringify({checks,artifacts},null,2));
    console.log('Artifacts: '+artifacts);
  } else if(process.env.MOSAIC_ACCEPTANCE_PHASE==='app') {
    await runIndependentAppAcceptance({page,browser,origin,portalOrigin:contentPortalOrigin,apiPort,root,artifacts,password,check,chooseLanguage,command});
    assert.deepEqual(errors, []);
    writeFileSync(join(artifacts,'result.json'),JSON.stringify({checks,artifacts},null,2));
    console.log('Artifacts: '+artifacts);
  } else if(process.env.MOSAIC_ACCEPTANCE_PHASE==='deploy') {
    await runDeploymentAcceptance({ page, browser, origin, apiPort, password, command, check, artifacts });
    assert.deepEqual(errors,[]);
    writeFileSync(join(artifacts,'result.json'),JSON.stringify({checks,artifacts},null,2));
    console.log('Artifacts: '+artifacts);
  } else if(process.env.MOSAIC_ACCEPTANCE_PHASE==='bootstrap-defaults') {
    await runBootstrapDefaultsAcceptance({ page, browser, origin, artifacts, check, chooseLanguage, command, password });
    assert.deepEqual(errors,[]);
    console.log('Artifacts: '+artifacts);
  } else if(process.env.MOSAIC_ACCEPTANCE_PHASE==='ui-baseline') {
    await page.goto(origin+'/users');await page.getByRole('button',{name:'新建账号',exact:true}).waitFor();
    await page.screenshot({path:join(artifacts,'users-before.png'),fullPage:true});
    console.log('Baseline header height: '+await page.locator('th').first().evaluate(el=>el.getBoundingClientRect().height));
    console.log('Artifacts: '+artifacts);process.exitCode=0;
  } else {
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='ui') {
    await check('current admin identity is available',async()=>assert.equal((await page.request.get(origin+'/api/me')).status(),200));
    await check('Setup creates English administrator and role labels',async()=>{
      assert.equal((await (await page.request.get(origin+'/api/me')).json()).fullName,'System administrator');
      assert.deepEqual((await (await page.request.get(origin+'/api/roles')).json()).items.sort((a,b)=>Number(a.id)-Number(b.id)).map(role=>role.name),['Administrator','Content editor','Read-only reviewer','Operations','Developer','Product manager','Growth marketer']);
    });
    await check('new-site English defaults keep independent Chinese copy',async()=>{
      const {config:site}=await (await page.request.get(origin+'/api/site')).json();
      assert.equal(site.defaultLanguage,'en-US');assert.deepEqual(site.enabledLanguages,['en-US','zh-CN']);
      assert.equal(site.copy['en-US'].name,'Seed acceptance site');assert.equal(site.copy['zh-CN'].name,'Mosaic Base');
      const publicSite=(await (await fetch(`http://127.0.0.1:${apiPort}/api/public/site`)).json()).data;
      assert.equal(publicSite.language,'en-US');assert.equal(publicSite.name,'Seed acceptance site');
    });
    await check('welcome-article API serves Chinese and English bodies separately',async()=>{
      for(const [language,phrase] of [['zh-CN','主要能力'],['en-US','Key Features']]){
        const article=(await (await fetch(`http://127.0.0.1:${apiPort}/api/public/articles/slug/welcome-to-morphix?language=${language}`)).json()).data;
        assert.equal(article.language,language);assert(article.content.includes(phrase));
      }
    });
    await chooseLanguage(page,'en-US');
    await check('deferred business apps are absent from the directory and English menu',async()=>{
      const tree=await (await page.request.get(origin+'/api/embed/entries')).json();
      const services=await (await page.request.get(origin+'/api/services')).json();
      for(const key of ['partner-service','marketing-service','order-service']){
        assert(!JSON.stringify(tree).includes(key));assert(!JSON.stringify(services).includes(key));
        assert.equal(await page.locator(`a[href="/embed/${key}"]`).count(),0);
        assert.equal((await page.request.post(origin+'/api/embed/'+key+'/session',{headers:{Origin:origin}})).status(),404);
        const scope=key.replace('-service','');
        assert.equal((await fetch(`http://127.0.0.1:${apiPort}/admin/${scope}/`)).status,404);
        assert.equal((await fetch(`http://127.0.0.1:${apiPort}/api/${scope}/health`)).status,404);
      }
    });
    await check('old business embed pages expose no iframe',async()=>{
      for(const key of ['partner-service','marketing-service','order-service']){
        await page.goto(origin+'/embed/'+key);
        await page.getByRole('heading',{name:JSON.parse(readFileSync(join(root,'packages/mosaic-admin/src/lib/messages/en-US.json'),'utf8')).forbidden,exact:true}).waitFor();
        assert.equal(await page.locator('iframe').count(),0);
      }
    });
    const screens=[['users','Operator accounts'],['roles','Roles'],['client-users','Client users'],['categories','Categories'],['media','Media library'],['site','Site settings'],['articles','Articles'],['auth-providers','Authentication'],['services','Services'],['i18n','Translations']];
    for(const [route,label] of screens){
      await page.goto(origin+'/'+route);await page.getByRole('main').getByText(label,{exact:true}).first().waitFor();
      await check('English '+route+' labels and standard controls',async()=>{
        assert.equal(await page.locator('select:not([aria-hidden="true"]):visible').count(),0);
        assert.equal(await page.locator('input[type=checkbox]:not([aria-hidden="true"]):visible').count(),0);
        for(const h of await page.locator('th').all())assert((await h.evaluate(el=>el.getBoundingClientRect().height))>=39);
      });
      await page.screenshot({path:join(artifacts,route+'-en.png'),fullPage:true});
    }
    await page.goto(origin+'/users');
    await check('language select supports keyboard and Escape restores focus',async()=>{const selector=page.getByRole('combobox',{name:'Interface language',exact:true});await selector.focus();await page.keyboard.press('ArrowDown');await page.getByRole('listbox').waitFor();await page.keyboard.press('Escape');assert(await selector.evaluate(el=>el===document.activeElement));});
    await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:'Disabled',exact:true}).click();await page.getByRole('button',{name:'Search',exact:true}).click();
    await check('account filter preserves status query',async()=>{await page.waitForURL('**/users?status=0&page=1');await page.getByText('No matching records',{exact:true}).waitFor();});
    await page.goto(origin+'/users');await page.getByRole('button',{name:'New account',exact:true}).click();
    await check('new account dialog uses English and cancels without writes',async()=>{await page.getByRole('dialog').getByText('Set an initial password. The account owner should change it after signing in.',{exact:true}).waitFor();await page.getByRole('dialog').getByRole('textbox',{name:'Account',exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();});
    await page.goto(origin+'/roles');await page.locator('tbody tr').first().getByRole('button').last().click();
    await check('role deletion uses AlertDialog and cancellation restores focus',async()=>{await page.getByRole('alertdialog').waitFor();await page.getByRole('alertdialog').getByRole('button',{name:'Cancel',exact:true}).click();await page.getByRole('alertdialog').waitFor({state:'hidden'});assert(await page.evaluate(()=>document.activeElement?.tagName==='BUTTON'));});
    await page.goto(origin+'/site');await page.getByRole('tab',{name:'Language',exact:true}).click();
    await check('site tabs and language checkboxes use shadcn',async()=>{await page.getByRole('checkbox').first().waitFor();});
    await page.goto(origin+'/articles/editor/new');await page.getByLabel('Title',{exact:true}).fill('Draft preserved through language switch');
    await chooseLanguage(page,'zh-CN');await check('language switch keeps unsaved article data',async()=>{await page.getByLabel('标题',{exact:true}).waitFor();assert.equal(await page.getByLabel('标题',{exact:true}).inputValue(),'Draft preserved through language switch');});
    await check('deferred business apps stay absent after switching to Chinese',async()=>{
      for(const key of ['partner-service','marketing-service','order-service'])assert.equal(await page.locator(`a[href="/embed/${key}"]`).count(),0);
    });
    for(const route of ['users','roles','site','media']){await page.goto(origin+'/'+route);await page.screenshot({path:join(artifacts,route+'-zh.png'),fullPage:true});}
    await page.goto(origin+'/users');await page.getByLabel('切换主题',{exact:true}).click();await page.screenshot({path:join(artifacts,'users-dark-zh.png'),fullPage:true});
    await page.setViewportSize({width:360,height:780});await page.screenshot({path:join(artifacts,'users-mobile-zh.png'),fullPage:true});
    await check('mobile account page fits without horizontal overflow',async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)));
  }
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='media') { await runMediaAcceptance({page,browser,origin,portalOrigin:contentPortalOrigin,apiPort,root,artifacts,password,check,chooseLanguage,command}); editorPrepared=true; }
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='site') { await runSiteAcceptance({page,browser,origin,portalOrigin:contentPortalOrigin,apiPort,root,artifacts,password,check,chooseLanguage,command}); editorPrepared=true; }
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='i18n') { await runI18nAcceptance({page,browser,origin,portalOrigin:contentPortalOrigin,apiPort,root,artifacts,password,check,chooseLanguage,command}); editorPrepared=true; }
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='content') { await runContentAcceptance({page,browser,origin,portalOrigin:contentPortalOrigin,apiPort,root,artifacts,password,check,chooseLanguage,command}); editorPrepared=true; }
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='users') await runUsersAcceptance({page,browser,origin,apiPort,root,artifacts,password,check,chooseLanguage});
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='account') {
    await page.getByRole('button',{name:'账号菜单',exact:true}).click();await page.getByRole('menuitem',{name:'个人中心',exact:true}).click();
    await check('account menu opens a real personal workspace',async()=>{await page.locator('#own-name').waitFor();});
    await chooseLanguage(page,'en-US');
    await page.getByLabel('Name',{exact:true}).fill('Workspace owner');await page.getByRole('button',{name:'Save profile',exact:true}).click();
    await check('owner profile writes read back through the current-actor endpoint',async()=>{await page.getByRole('status').getByText('Profile saved.',{exact:true}).waitFor();const user=await page.evaluate(async()=>await(await fetch('/api/me')).json());assert.equal(user.fullName,'Workspace owner');assert(!Object.hasOwn(user,'credentialVersion'));});
    await page.getByLabel('Name',{exact:true}).fill('Unsaved owner draft');await page.route('**/api/me',route=>route.request().method()==='PUT'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'unavailable'})}):route.continue(),{times:1});await page.getByRole('button',{name:'Save profile',exact:true}).click();
    await check('failed profile writes keep input and do not alter persisted data',async()=>{await page.getByText('Could not save your profile. Check the details or try again.',{exact:true}).waitFor();assert.equal(await page.getByLabel('Name',{exact:true}).inputValue(),'Unsaved owner draft');const user=await page.evaluate(async()=>await(await fetch('/api/me')).json());assert.equal(user.fullName,'Workspace owner');});
    await page.reload();await page.getByRole('button',{name:'Account menu',exact:true}).click();await page.getByRole('menuitem',{name:'Help',exact:true}).click();
    await check('help is a real section and states the session and recovery boundaries',async()=>{await page.locator('#help').getByText('Sign-in and sign-out',{exact:true}).waitFor();await page.locator('#help').getByText('If you cannot sign in',{exact:true}).waitFor();});
    await page.screenshot({path:join(artifacts,'personal-en.png'),fullPage:true});
    await page.setViewportSize({width:360,height:780});await chooseLanguage(page,'zh-CN');
    await check('personal workspace remains bilingual and fits a narrow viewport',async()=>{await page.getByRole('heading',{name:'个人与帮助',exact:true}).waitFor();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));});await page.screenshot({path:join(artifacts,'personal-zh-mobile.png'),fullPage:true});
    await command({action:'prepare'});editorPrepared=true;await command({action:'permissions',perms:['platform:i18n:read']});
    const memberContext=await browser.newContext();const memberPage=await memberContext.newPage();await memberPage.goto(origin+'/login');await memberPage.locator('[name=account]').fill('mosaic-editor');await memberPage.locator('[name=password]').fill(password);await memberPage.getByRole('button',{name:'登录',exact:true}).click();await memberPage.waitForURL(origin+'/');await memberPage.goto(origin+'/personal');await chooseLanguage(memberPage,'en-US');
    await memberPage.getByLabel('Name',{exact:true}).fill('Account-only member');await memberPage.getByRole('button',{name:'Save profile',exact:true}).click();
    await check('member needs no user-management permission for self-service',async()=>{await memberPage.getByRole('status').getByText('Profile saved.',{exact:true}).waitFor();assert.equal(await memberPage.getByRole('navigation').getByRole('link',{name:'Operator accounts',exact:true}).count(),0);for(const extra of [{id:'1'},{type:0},{roleIds:['1']}])assert.equal(await memberPage.evaluate(async body=>(await fetch('/api/me',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).status,{fullName:'Attack',...extra}),400);});
    const originalCookie=(await memberContext.cookies()).find(c=>c.name==='mosaic_admin_session');const memberToken=decodeURIComponent(originalCookie.value);
    await memberPage.getByLabel('Current password',{exact:true}).fill('wrong-password');await memberPage.getByLabel('New password',{exact:true}).fill('updated-member-password');await memberPage.getByLabel('Confirm password',{exact:true}).fill('updated-member-password');await memberPage.getByRole('button',{name:'Change password and sign in',exact:true}).click();
    await check('wrong current password is localized and keeps the current session',async()=>{await memberPage.getByText('The current password is incorrect.',{exact:true}).waitFor();assert.equal((await memberPage.request.get(origin+'/api/me')).status(),200);assert.equal(await memberPage.getByLabel('Current password',{exact:true}).inputValue(),'');});
    await memberPage.getByLabel('Current password',{exact:true}).fill(password);await memberPage.getByLabel('New password',{exact:true}).fill('updated-member-password');await memberPage.getByLabel('Confirm password',{exact:true}).fill('updated-member-password');await memberPage.getByRole('button',{name:'Change password and sign in',exact:true}).click();await memberPage.waitForURL(origin+'/login');
    await check('successful self password change clears the browser and rejects the old identity',async()=>{assert.equal((await memberPage.request.get(origin+'/api/me')).status(),401);const direct=await fetch(`http://127.0.0.1:${apiPort}/api/user/me`,{headers:{Authorization:'Bearer '+memberToken}});assert.equal(direct.status,401);const identity=await(await fetch(`http://127.0.0.1:${apiPort}/api/auth/introspect`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:memberToken,type:'admin'})})).json();assert.equal(identity.data.active,false);});
    await memberPage.locator('[name=account]').fill('mosaic-editor');await memberPage.locator('[name=password]').fill('updated-member-password');await memberPage.getByRole('button',{name:'Sign in',exact:true}).click();await memberPage.waitForURL(origin+'/');await memberPage.goto(origin+'/personal');
    await check('new credentials sign in and preserve profile after the change',async()=>{assert.equal(await memberPage.getByLabel('Name',{exact:true}).inputValue(),'Account-only member');await memberPage.getByLabel('Name',{exact:true}).focus();await memberPage.keyboard.press('Tab');assert.equal(await memberPage.locator(':focus').getAttribute('id'),'own-email');});
    await memberContext.close();
  }
  if(!process.env.MOSAIC_ACCEPTANCE_PHASE||process.env.MOSAIC_ACCEPTANCE_PHASE==='all') {
  const seedList = await page.request.get(origin + '/api/i18n/entries?namespace=portal');
  const seededSearch = (await seedList.json()).items.find(item => item.key === 'blog.searchPlaceholder');
  if (seededSearch) assert.equal((await page.request.delete(origin + '/api/i18n/entries/' + seededSearch.id, {
    headers: { Origin: origin }, data: { expectedRevision: seededSearch.rowRevision },
  })).status(), 200);
  await page.goto(origin+'/i18n');
  await check('namespace list renders without response shape errors',async()=>{await page.getByRole('heading',{name:'多语言词条'}).waitFor();});
  await page.getByRole('button',{name:'新建命名空间',exact:true}).click();
  await page.getByRole('dialog').getByLabel('命名空间',{exact:true}).fill('portal');await page.getByLabel('词条键',{exact:true}).fill('blog.searchPlaceholder');
  await page.getByLabel('zh-CN',{exact:true}).fill('后台维护的搜索提示');await page.getByLabel('en-US',{exact:true}).fill('Search from the admin');
  await page.getByLabel('备注',{exact:true}).fill('acceptance context');await page.getByRole('button',{name:'保存',exact:true}).click();
  const row=page.getByTestId('i18n-row-blog.searchPlaceholder');await row.waitFor();
  await check('create reads back both translations and remark',async()=>{assert.match(await row.innerText(),/后台维护的搜索提示/);assert.match(await row.innerText(),/Search from the admin/);});
  await row.getByRole('button',{name:'编辑',exact:true}).click();await page.getByLabel('添加语言',{exact:true}).fill('ja-JP');await page.getByRole('button',{name:'添加语言',exact:true}).click();await page.getByLabel('ja-JP',{exact:true}).fill('日本語の検索');await page.getByRole('button',{name:'保存',exact:true}).click();
  await check('new language survives refresh',async()=>{await page.reload();await page.getByText('日本語の検索',{exact:true}).waitFor();});
  await row.getByRole('button',{name:'编辑',exact:true}).click();
  await check('keyboard focus stays inside the edit dialog and Escape closes it',async()=>{await page.keyboard.press('Tab');assert(await page.evaluate(()=>!!document.activeElement?.closest('[role=dialog]')));await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});});
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出',exact:true}).click()]);const file=join(artifacts,'portal.json');await download.saveAs(file);
  const exported=JSON.parse(readFileSync(file,'utf8'));assert.equal(exported.entries['blog.searchPlaceholder'].remark,'acceptance context');
  await row.getByRole('button',{name:'删除',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'删除',exact:true}).click();await row.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'导入',exact:true}).click();await page.getByLabel('选择文件',{exact:true}).setInputFiles(file);await page.getByRole('button',{name:'开始导入',exact:true}).click();
  await check('export, clear and import restores all translations',async()=>{await page.getByText('日本語の検索',{exact:true}).waitFor();});
  const publicApi=`http://127.0.0.1:${apiPort}/api/i18n/portal`;
  await check('anonymous API returns requested language',async()=>{assert.equal((await (await fetch(publicApi+'?locale=en-US')).json()).data.messages['blog.searchPlaceholder'],'Search from the admin');});
  const { I18nSDK, BaseHttpService }=createRequire(join(root,'packages/client-sdk/package.json'))('./dist/index.js');
  await check('actual SDK reads anonymous API',async()=>{const sdk=new I18nSDK(new BaseHttpService({baseURL:`http://127.0.0.1:${apiPort}/api`}));assert.equal(await sdk.t('portal','blog.searchPlaceholder','ja-JP'),'日本語の検索');});
  } else if(process.env.MOSAIC_ACCEPTANCE_PHASE!=='i18n') {
    const seedList = await page.request.get(origin + '/api/i18n/entries?namespace=portal');
    const seededSearch = (await seedList.json()).items.find(item => item.key === 'blog.searchPlaceholder');
    assert.equal((await page.request.put(origin + '/api/i18n/entries/' + seededSearch.id, {
      headers: { Origin: origin }, data: { expectedRevision: seededSearch.rowRevision,
        translations: { 'zh-CN': '后台维护的搜索提示', 'en-US': 'Search from the admin', 'ja-JP': '日本語の検索' },
        remark: 'acceptance context' },
    })).status(), 200);
  }
  if(!process.env.MOSAIC_ACCEPTANCE_PHASE||['all','auth'].includes(process.env.MOSAIC_ACCEPTANCE_PHASE)) {
  await page.goto(origin+'/auth-providers');
  await check('auth workspace reads sources, projects and advanced data',async()=>{await page.getByRole('heading',{name:'认证管理',exact:true}).waitFor();});
  await page.getByRole('button',{name:'接入来源',exact:true}).click();await page.getByRole('dialog').getByRole('combobox',{name:'供应商',exact:true}).click();await page.getByRole('option',{name:'平台内置认证',exact:true}).click();
  await page.getByLabel('来源名称',{exact:true}).fill('Mosaic local acceptance');await page.getByLabel('开放注册',{exact:true}).check();await page.getByRole('button',{name:'保存来源',exact:true}).click();
  const authRow=page.locator('tr').filter({hasText:'Mosaic local acceptance'});await authRow.waitFor();
  const connectionKey=(await authRow.getAttribute('data-testid')).replace('auth-source-','');
  await authRow.getByRole('button',{name:'检查',exact:true}).click();await page.getByRole('status').waitFor();
  await check('local source configuration saves and checks through actual Core',async()=>{assert.match(await authRow.innerText(),/启用/);});
  await page.getByRole('tab',{name:'高级设置',exact:true}).click();await page.getByRole('button',{name:'新建目录',exact:true}).click();await page.getByLabel('目录名称',{exact:true}).fill('Acceptance directory');await page.getByRole('dialog').getByRole('button',{name:'保存',exact:true}).click();await page.getByText('Acceptance directory',{exact:true}).waitFor();
  await page.getByRole('tab',{name:'项目登录',exact:true}).click();await page.getByRole('button',{name:'新建项目入口',exact:true}).click();await page.getByLabel('项目名称',{exact:true}).fill('Mosaic acceptance project');await page.getByRole('dialog').getByRole('combobox',{name:'用户目录',exact:true}).click();await page.getByRole('option',{name:'Acceptance directory',exact:true}).click();await page.getByRole('button',{name:'保存项目',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  const realmKey=await page.locator('code').filter({hasText:'project-'}).innerText();
  const methodRow=page.locator('tr').filter({hasText:'Mosaic local acceptance'});await methodRow.getByRole('button',{name:'发布设置',exact:true}).click();await page.getByLabel('前台按钮名称',{exact:true}).fill('Acceptance sign in');await page.getByRole('dialog').getByRole('button',{name:'发布',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await check('project publication changes anonymous public config',async()=>{const config=(await(await fetch(`http://127.0.0.1:${apiPort}/api/auth/realms/${realmKey}/public-config`)).json()).data;assert(config.methods.some(m=>m.connectionKey===connectionKey&&m.name==='Acceptance sign in'),JSON.stringify(config.methods.map(m=>({connectionKey:m.connectionKey,name:m.name,displayName:m.displayName}))));});
  const {createAuthClient}=createRequire(join(root,'packages/auth-sdk/package.json'))('./dist/index.js');
  const clientContext=await browser.newContext();
  const authClient=createAuthClient({realmKey,transport:{async request(input){const response=await clientContext.request.fetch(`http://127.0.0.1:${apiPort}/api${input.path}`,{method:input.method,data:input.body});const body=await response.json();return response.ok()&&body.code===200?{data:body.data,error:null}:{data:null,error:{code:String(body.code||response.status()),message:body.msg||body.message||'Auth rejected',status:response.status(),retryable:false}};}}});
  let acceptanceClientId;
  await check('actual AuthSDK registers and signs in through the published method',async()=>{const signup=await authClient.register({connectionKey,username:'acceptance_visitor',password});assert.equal(signup.error,null);const login=await authClient.signInWithPassword({connectionKey,identifier:{kind:'username',value:'acceptance_visitor'},password});assert.equal(login.error,null);assert(login.data.user);acceptanceClientId=login.data.user.userId;assert(acceptanceClientId);});
  await check('a custom project session cannot access the demo application profile resource',async()=>{assert.equal((await clientContext.request.get(`http://127.0.0.1:${apiPort}/api/client-user/profile`)).status(),403);});
  await page.getByRole('tab',{name:'认证来源',exact:true}).click();await authRow.getByRole('button',{name:'暂停',exact:true}).click();await page.getByRole('dialog').getByRole('combobox',{name:'会话处理',exact:true}).click();await page.getByRole('option',{name:'吊销已有会话',exact:true}).click();await page.getByRole('button',{name:'确认',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await check('revoking a source denies existing client sessions and new sign in',async()=>{const response=await clientContext.request.get(`http://127.0.0.1:${apiPort}/api/auth/session`);const body=await response.json();assert(response.status()===401||body.data?.authenticated===false);await authClient.getConfig();const login=await authClient.signInWithPassword({connectionKey,identifier:{kind:'username',value:'acceptance_visitor'},password});assert(login.error);});
  await authRow.getByRole('button',{name:'启用',exact:true}).click();await page.getByRole('button',{name:'确认',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await authRow.getByRole('button',{name:'归档',exact:true}).click();await page.getByRole('button',{name:'确认',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.getByRole('tab',{name:'高级设置',exact:true}).click();const archived=page.locator('div.rounded-md').filter({hasText:'Mosaic local acceptance'});await archived.getByRole('button',{name:'恢复为暂停',exact:true}).click();await page.getByRole('button',{name:'确认',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await check('archive restore remains paused and does not reopen login automatically',async()=>{await page.getByRole('tab',{name:'认证来源',exact:true}).click();await authRow.getByRole('button',{name:'启用',exact:true}).waitFor();});
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='auth')await runAuthManagementAcceptance({page,browser,origin,apiPort,root,realmKey,connectionKey,clientUserId:acceptanceClientId,artifacts,password,check,chooseLanguage,command});
  await page.screenshot({path:join(artifacts,'auth-sources.png'),fullPage:true});await clientContext.close();
  }
  if(!process.env.MOSAIC_ACCEPTANCE_PHASE||['all','ui'].includes(process.env.MOSAIC_ACCEPTANCE_PHASE)) {
  const portalPort=await freePort();const portalOrigin=`http://127.0.0.1:${portalPort}`;
  await startSiteFixture(portalOrigin,apiPort,context);
  portal.stdout.on('data',()=>{});portal.stderr.on('data',()=>{});
  for(let i=0;i<120;i++){try{const r=await fetch(portalOrigin+'/zh-CN',{signal:AbortSignal.timeout(2000)});if(r.ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
  const visitor=await browser.newContext();const vp=await visitor.newPage();vp.setDefaultTimeout(60000);
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='ui'){
    await check('new Portal redirects to English as its configured default',async()=>{await vp.goto(portalOrigin+'/');assert.equal(new URL(vp.url()).pathname,'/en-US');});
    for(const [language,title,phrase] of [['zh-CN','欢迎使用 Mosaic Base','主要能力'],['en-US','Welcome to Mosaic Base','Key Features']]){
      await check('Portal renders the '+language+' welcome article in its own language',async()=>{
        await vp.goto(portalOrigin+'/'+language+'/blog/welcome-to-morphix');await vp.getByRole('heading',{name:title,exact:true}).waitFor();
        assert((await vp.locator('article').first().innerText()).includes(phrase));
        await vp.screenshot({path:join(artifacts,'welcome-'+language+'.png'),fullPage:true});
      });
    }
  }
  await check('anonymous C frontend uses the managed English search copy',async()=>{await vp.goto(portalOrigin+'/en-US/blog');await vp.getByPlaceholder('Search from the admin',{exact:true}).waitFor();});
  await check('SDK docs show live Chinese copy',async()=>{await vp.goto(portalOrigin+'/docs/sdk/i18n');await expect(vp.getByTestId('sdk-i18n-value')).toHaveText('后台维护的搜索提示');});
  await vp.screenshot({path:join(artifacts,'sdk-docs.png'),fullPage:true});await visitor.close();
  }
  if(['services','embed'].includes(process.env.MOSAIC_ACCEPTANCE_PHASE)) {
    const credentials=await command({action:'service-identity',serviceKey:'audit-demo'});
    sample=fork(join(root,'examples/mosaic-service/server.mjs'),[],{cwd:root,env:{...process.env,MOSAIC_EXAMPLE_SERVICE_KEY:'audit-demo',MOSAIC_EXAMPLE_FAIL_INSTALL:'true',MOSAIC_EXAMPLE_API_URL:`http://127.0.0.1:${apiPort}/api`,MOSAIC_EXAMPLE_IDENTITY_SECRET:credentials.secret},stdio:['ignore','pipe','pipe','ipc']});sample.stdout.on('data',()=>{});sample.stderr.on('data',()=>{});
    const samplePort=await new Promise(resolve=>sample.on('message',m=>{if(m.type==='ready')resolve(m.port);}));
    const sampleCommand=payload=>new Promise(resolve=>{const id=crypto.randomUUID();const handler=m=>{if(m.id===id){sample.off('message',handler);resolve(m);}};sample.on('message',handler);sample.send({id,...payload});});
    await page.goto(origin+'/services');await page.getByRole('main').getByRole('heading',{name:'服务管理',exact:true}).waitFor();
    const builtin=page.getByTestId('service-row-mosaic-admin');await check('new admin is a protected built-in service',async()=>{assert.equal(await builtin.getByRole('button',{name:'更多操作',exact:true}).count(),0);});
    assert.equal((await page.request.post(origin+'/api/services/discover',{headers:{Origin:origin},data:{key:'audit-demo',baseUrl:`http://127.0.0.1:${samplePort}`}})).status(),200);await page.reload();
    const service=page.getByTestId('service-row-audit-demo');
    const serviceAction=async name=>{await service.getByRole('button',{name:'更多操作',exact:true}).click();await page.getByRole('menuitem',{name,exact:true}).click();};
    const openServiceDetails=()=>service.locator('#service-detail-trigger-audit-demo').click();
    const serviceDetails=page.locator('[data-slot="sheet-content"]');
    const actionDialog=page.locator('[role="dialog"]:not([data-slot="sheet-content"])');
    const closeServiceDetails=async()=>{await page.keyboard.press('Escape');await serviceDetails.waitFor({state:'hidden'});};
    await service.waitFor();await check('discovery records a real installation failure',async()=>{await service.getByText('安装失败',{exact:true}).waitFor();});
    await sampleCommand({action:'install-ready'});await serviceAction('重试安装');await page.getByRole('button',{name:'确认',exact:true}).click();await actionDialog.waitFor({state:'hidden'});await check('installation retry recovers through the actual service endpoint',async()=>{await service.getByText('已安装',{exact:true}).waitFor();});
    await openServiceDetails();const manifest=page.getByTestId('service-manifest-audit-demo');await manifest.getByText('有声明',{exact:true}).waitFor();await manifest.getByRole('button',{name:'批准',exact:true}).click();await page.getByRole('button',{name:'确认',exact:true}).click();await actionDialog.waitFor({state:'hidden'});
    await check('manifest review does not adopt self-declared trust',async()=>{const rows=await page.evaluate(async()=>await(await fetch('/api/services')).json());assert.equal(rows.find(r=>r.key==='audit-demo').trustLevel,'third-party');});
    await closeServiceDetails();await serviceAction('编辑');await page.locator('#service-scope').fill('audit-demo');await page.getByLabel('服务授权（每行一项）',{exact:true}).fill('auth:introspect');await page.locator('#service-targets').fill(JSON.stringify({admin:{serviceKey:'audit-demo',basePath:''},internal:{serviceKey:'audit-demo',basePath:''},publicApi:{serviceKey:'audit-demo',basePath:'/api'}}));await page.getByRole('button',{name:'保存服务',exact:true}).click();await actionDialog.waitFor({state:'hidden'});
    await command({action:'probe'});await page.getByRole('button',{name:'刷新',exact:true}).click();await openServiceDetails();await check('registered service probes through the actual Gateway',async()=>{await page.getByTestId('service-status-audit-demo').waitFor();const statuses=await page.evaluate(async()=>await(await fetch('/api/services/status')).json());assert.equal(statuses.find(s=>s.key==='audit-demo').ok,true);});
    if(process.env.MOSAIC_ACCEPTANCE_PHASE==='services') {
    await closeServiceDetails();
    await runServiceGovernanceAcceptance({page,browser,origin,apiPort,root,samplePort,artifacts,password,check,chooseLanguage,command});
    await sampleCommand({action:'change-manifest',title:'Approved title',permission:'audit-demo:records:write'});await command({action:'fetch-manifest',key:'audit-demo'});await page.reload();await openServiceDetails();await manifest.getByRole('button',{name:'批准',exact:true}).click();await page.getByRole('button',{name:'确认',exact:true}).click();await actionDialog.waitFor({state:'hidden'});await check('approval applies a subsequent declaration change',async()=>{const rows=await page.evaluate(async()=>await(await fetch('/api/services')).json());assert.equal(rows.find(r=>r.key==='audit-demo').permCode,'audit-demo:records:write');});
    await sampleCommand({action:'change-manifest',title:'Reviewed title',permission:'audit-demo:records:read'});await command({action:'fetch-manifest',key:'audit-demo'});await page.reload();await openServiceDetails();await manifest.getByRole('button',{name:'拒绝',exact:true}).click();await page.getByRole('button',{name:'确认',exact:true}).click();await actionDialog.waitFor({state:'hidden'});await check('rejecting pending declaration preserves the effective entry permission',async()=>{const rows=await page.evaluate(async()=>await(await fetch('/api/services')).json());assert.equal(rows.find(r=>r.key==='audit-demo').permCode,'audit-demo:records:write');});
    await closeServiceDetails();await serviceAction('停用接入');await page.getByRole('button',{name:'确认',exact:true}).click();await actionDialog.waitFor({state:'hidden'});await check('disabling registration takes the Gateway route offline',async()=>{assert.equal((await fetch(`http://127.0.0.1:${apiPort}/admin/audit-demo/`)).status,404);});
    await serviceAction('下线');await page.getByRole('button',{name:'确认',exact:true}).click();await actionDialog.waitFor({state:'hidden'});await check('removal reads back without the directory entry',async()=>{await service.waitFor({state:'hidden'});});
    } else {
      await page.evaluate(async baseUrl=>{
        for(const [key,parentKey] of [['audit-group',null],['audit-subgroup','audit-group']]) {
          const r=await fetch('/api/services',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key,name:key,menuTitle:key,entryType:'none',baseUrl,parentKey,enabled:true})});
          if(!r.ok)throw new Error('group registration failed');
        }
        const rows=await(await fetch('/api/services')).json();const row=rows.find(r=>r.key==='audit-demo');
        const r=await fetch('/api/services/audit-demo',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({...row,expectedServiceId:row.id,expectedRevision:row.configurationRevision,parentKey:'audit-subgroup'})});const assertThirdLayer=r.status;
        if(assertThirdLayer!==400)throw new Error('three-layer directory was not rejected');
        const valid=await fetch('/api/services/audit-demo',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({...row,expectedServiceId:row.id,expectedRevision:row.configurationRevision,parentKey:'audit-group'})});if(!valid.ok)throw new Error('tree update failed');
      },`http://127.0.0.1:${samplePort}`);
      await page.clock.install();
      let issued=0;page.on('request',r=>{if(r.url().endsWith('/api/embed/audit-demo/session'))issued++;});
      await exerciseEmbedBootstrapRecovery({page,origin,labels:JSON.parse(readFileSync(join(root,'packages/mosaic-admin/src/lib/messages/zh-CN.json'),'utf8')),check});
      const frameLocator=page.frameLocator('iframe');await frameLocator.locator('#status').getByText('Connected',{exact:true}).waitFor();
      await check('dynamic menu loads a real isolated child and authenticated records',async()=>{await page.getByRole('navigation').getByRole('link',{name:'Mosaic demo service',exact:true}).waitFor();await frameLocator.getByText('Welcome to a composable service',{exact:true}).waitFor();});
      await check('nested directory groups retain the authorized application',async()=>{await page.getByRole('navigation').getByText('audit-group',{exact:true}).waitFor();});
      await check('a same-origin sibling cannot request the child identity',async()=>{const before=issued;await page.evaluate(()=>window.postMessage({type:'mosaic:refresh-token'},location.origin));await page.waitForTimeout(200);assert.equal(issued,before);});
      const standalone=await context.newPage();const standaloneResponse=await standalone.goto(origin+'/admin/audit-demo/');assert.equal(standaloneResponse.status(),200);assert.match(standaloneResponse.headers()['content-type'],/text\/html/);assert.equal(new URL(standaloneResponse.url()).pathname,'/admin/audit-demo/');
      await check('direct third-party HTML remains isolated by response CSP',async()=>{assert(await standalone.evaluate(()=>{try{document.cookie;return false;}catch{return true;}}));});await standalone.close();
      await frameLocator.getByLabel('Record title',{exact:true}).fill('Created through the embedded service');await frameLocator.getByRole('button',{name:'Add record',exact:true}).click();
      await check('embedded backend write reads back actual data',async()=>{await frameLocator.getByText('Created through the embedded service',{exact:true}).waitFor();});
      const childFrame=page.frames().find(f=>f!==page.mainFrame());const delegated=await childFrame.evaluate(()=>MosaicAdminEmbed.getContext().token);
      await check('delegation cannot access platform APIs, a wrong audience or scope',async()=>{assert.equal((await fetch(`http://127.0.0.1:${apiPort}/api/user/me`,{headers:{Authorization:'Bearer '+delegated}})).status,401);const r=await fetch(`http://127.0.0.1:${apiPort}/api/auth/introspect`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:delegated,type:'admin',audience:'another-service'})});assert.equal((await r.json()).data.active,false);assert.equal((await page.request.get(origin+'/admin/another-scope/api/records',{headers:{Authorization:'Bearer '+delegated}})).status(),403);});
      await check('opaque child cannot read parent DOM or cookies',async()=>{assert(await childFrame.evaluate(()=>{try{parent.document.body;return false;}catch{return true;}}));assert(await childFrame.evaluate(()=>{try{document.cookie;return false;}catch{return true;}}));});
      const expired=await command({action:'expired-embed-token',key:'audit-demo',scope:'audit-demo'});
      await check('expired or forged identities are rejected by the real proxy',async()=>{assert.equal((await page.request.get(origin+'/admin/audit-demo/api/records',{headers:{Authorization:'Bearer '+expired.token}})).status(),403);assert.equal((await page.request.get(origin+'/admin/audit-demo/api/records',{headers:{Authorization:'Bearer '+delegated.slice(0,-2)+'xx'}})).status(),403);});
      const labels=JSON.parse(readFileSync(join(root,'packages/mosaic-admin/src/lib/messages/zh-CN.json'),'utf8'));
      await page.getByLabel(labels.theme,{exact:true}).click();const dark=await page.evaluate(()=>document.documentElement.classList.contains('dark'));
      await check('host theme changes reach the child SDK',async()=>{await childFrame.waitForFunction(expected=>document.body.classList.contains('dark')===expected,dark);});
      await chooseLanguage(page,'en-US');
      await check('host interface language changes reach the child SDK',async()=>{await frameLocator.locator('#context').getByText(/en-US/).waitFor();});
      await check('identity refresh keeps backend access working',async()=>{await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/embed/audit-demo/session')&&r.status()===200),frameLocator.getByRole('button',{name:'Refresh identity',exact:true}).click()]);await frameLocator.locator('#status').getByText('Connected',{exact:true}).waitFor();});
      await exerciseEmbedRefreshRecovery({page,check,frameLocator});
      await check('host renews the identity before its 120-second expiry',async()=>{await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/embed/audit-demo/session')&&r.status()===200),page.clock.fastForward(106000)]);});
      await page.screenshot({path:join(artifacts,'embed.png'),fullPage:true});
      await command({action:'prepare'});editorPrepared=true;await command({action:'permissions',perms:['platform:i18n:read']});
      const deniedContext=await browser.newContext();const deniedPage=await deniedContext.newPage();await deniedPage.goto(origin+'/login');await deniedPage.locator('input[name="account"]').fill('mosaic-editor');await deniedPage.locator('input[name="password"]').fill(password);await deniedPage.getByRole('button',{name:'登录',exact:true}).click();await deniedPage.waitForURL(origin+'/');await deniedPage.goto(origin+'/embed/audit-demo');
      await check('direct embedded routes refuse users without entry permission',async()=>{await deniedPage.getByRole('heading',{name:labels.forbidden,exact:true}).waitFor();assert.equal(await deniedPage.evaluate(async()=> (await fetch('/api/embed/audit-demo/session',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status),403);});
      await command({action:'permissions',perms:['platform:i18n:read','audit-demo:records:read']});await deniedPage.goto(origin+'/embed/audit-demo');const readonlyFrame=deniedPage.frameLocator('iframe');await readonlyFrame.locator('#status').getByText('Connected',{exact:true}).waitFor();
      await check('entry-only user reads the child but cannot write business records',async()=>{await readonlyFrame.getByLabel('Record title',{exact:true}).fill('Denied write');await readonlyFrame.getByRole('button',{name:'Add record',exact:true}).click();await readonlyFrame.locator('#status').getByText('Access denied (403)',{exact:true}).waitFor();});
      await deniedContext.close();
      await page.evaluate(async()=>{const rows=await(await fetch('/api/services')).json();const row=rows.find(r=>r.key==='audit-demo');const r=await fetch('/api/services/audit-demo',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({...row,expectedServiceId:row.id,expectedRevision:row.configurationRevision,trustLevel:'first-party'})});if(!r.ok)throw new Error('trust update failed');});
      await page.goto(origin+'/embed/audit-demo');
      await check('trusted first-party navigation loads with its scoped HttpOnly cookie',async()=>{await page.frameLocator('iframe').locator('#status').getByText('Connected',{exact:true}).waitFor();const f=page.frames().find(f=>f!==page.mainFrame());assert(await f.evaluate(()=>parent.document.body!==null));});
      await page.goto(origin+'/services');
      await page.evaluate(async()=>{const rows=await(await fetch('/api/services')).json();const row=rows.find(r=>r.key==='audit-demo');const r=await fetch('/api/services/audit-demo',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({...row,expectedServiceId:row.id,expectedRevision:row.configurationRevision,enabled:false})});if(!r.ok)throw new Error('disable failed');});
      await check('disabled service revokes even unexpired delegated access',async()=>{assert.equal((await page.request.get(origin+'/admin/audit-demo/api/records',{headers:{Authorization:'Bearer '+delegated}})).status(),403);});
      const enLabels=JSON.parse(readFileSync(join(root,'packages/mosaic-admin/src/lib/messages/en-US.json'),'utf8'));await chooseLanguage(page,'zh-CN');
    }
    await page.screenshot({path:join(artifacts,'services.png'),fullPage:true});
  }
  await page.setViewportSize({width:360,height:780});await page.screenshot({path:join(artifacts,'i18n-mobile.png'),fullPage:true});
  await check('mobile workspace has no horizontal page overflow',async()=>{assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));});
  if(!editorPrepared){await command({action:'prepare'});editorPrepared=true;}await command({action:'permissions',perms:['platform:i18n:read']});
  const editor=await browser.newContext();const ep=await editor.newPage();await ep.goto(origin+'/login');await ep.locator('input[name="account"]').fill('mosaic-editor');await ep.locator('input[name="password"]').fill(process.env.MOSAIC_ACCEPTANCE_PHASE==='account'?'updated-member-password':password);await ep.getByRole('button',{name:'登录',exact:true}).click();await ep.waitForURL(origin+'/');await ep.goto(origin+'/i18n?namespace=portal');
  await check('read-only UI and server writes are both denied',async()=>{await ep.getByText('只读',{exact:true}).waitFor();assert.equal(await ep.getByRole('button',{name:'新建词条',exact:true}).count(),0);const status=await ep.evaluate(async()=> (await fetch('/api/i18n/entries',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({namespace:'portal',key:'forbidden',translations:{'zh-CN':'denied'}})})).status);assert.equal(status,403);});
  if(process.env.MOSAIC_ACCEPTANCE_PHASE==='services'){await command({action:'permissions',perms:['platform:i18n:read','platform:service:read']});await ep.goto(origin+'/services');await check('service read-only operators cannot register or modify services',async()=>{await ep.getByRole('main').getByRole('heading',{name:'服务管理',exact:true}).waitFor();assert.equal(await ep.getByRole('button',{name:'手动登记',exact:true}).count(),0);assert.equal(await ep.evaluate(async()=> (await fetch('/api/services',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:'denied',name:'denied',baseUrl:'http://invalid.example'})})).status),403);});}
  await ep.goto(origin+'/auth-providers');await check('normal admin cannot open the authentication control plane',async()=>{await ep.getByRole('heading',{name:JSON.parse(readFileSync(join(root,'packages/mosaic-admin/src/lib/messages/zh-CN.json'),'utf8')).forbidden,exact:true}).waitFor();});
  assert.deepEqual(errors,[]);writeFileSync(join(artifacts,'result.json'),JSON.stringify({checks,artifacts,outputFolder},null,2));console.log('Artifacts: '+artifacts);
  }
} catch(error) {
  if(error && typeof error.message==='string') error.message=error.message.replace(/token=[^\s&"<>]+/g,'token=[REDACTED]');
  if(error && typeof error.stack==='string') error.stack=error.stack.replace(/token=[^\s&"<>]+/g,'token=[REDACTED]');
  console.error('Acceptance failure: '+error.message);if(browser){const pages=browser.contexts()[0]?.pages()||[];for(const p of pages)for(const f of p.frames())if(f!==p.mainFrame())try{console.error('Child status: '+await f.locator('#status').innerText());console.error('Child location: '+JSON.stringify(await f.evaluate(()=>({referrer:document.referrer,href:location.href,base:document.baseURI,origin:window.origin}))));}catch{}}
  const page=browser?.contexts()[0]?.pages()[0];if(page){console.error('Visible errors: '+JSON.stringify(await page.getByRole('alert').allTextContents()));await page.screenshot({path:join(artifacts,'failure.png'),fullPage:true,mask:[page.locator('#temporary-password')]});console.error('Failure screenshot: '+artifacts);}
  throw error;
} finally {
  await siteFixture?.close();await browser?.close();admin?.kill('SIGTERM');portal?.kill('SIGTERM');sample?.kill('SIGTERM');for(const [path,content] of generatedFiles){if(content===null)rmSync(path,{force:true});else writeFileSync(path,content);}if(api.connected&&api.exitCode===null)try{await command({action:'stop'});}catch{api.kill('SIGTERM');}else api.kill('SIGTERM');
}
