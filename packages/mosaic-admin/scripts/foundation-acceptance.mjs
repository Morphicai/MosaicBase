import { fork, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve(import.meta.dirname, '../../..');
const requireApi = createRequire(join(root, 'packages/optimus-api/package.json'));
const requireAdmin = createRequire(join(root, 'packages/mosaic-admin/package.json'));
const { chromium } = requireAdmin('@playwright/test');
const generatedFiles=['mosaic-admin','optimus-next'].flatMap(pkg=>['next-env.d.ts','tsconfig.json'].map(name=>{const path=join(root,'packages',pkg,name);return [path,readFileSync(path)];}));
const artifacts = mkdtempSync(join(tmpdir(), 'mosaic-foundations-'));
const outputFolder='.next/foundation-'+crypto.randomUUID();
const api = fork(join(root, 'packages/optimus-api/scripts/mosaic-admin-browser-fixture.cjs'), [], { cwd: join(root, 'packages/optimus-api'), env: { ...process.env, MOSAIC_FOUNDATION_ACCEPTANCE: 'true' }, stdio: ['ignore','pipe','pipe','ipc'] });
let readyResolve, readyReject;
const ready = new Promise((yes,no) => { readyResolve=yes; readyReject=no; });
const requests = new Map();
api.on('message', message => {
  if(message.type==='ready') readyResolve(message.port);
  else if(message.type==='failure') readyReject(new Error(message.error));
  else if(requests.has(message.id)) { const [yes,no]=requests.get(message.id);requests.delete(message.id);message.ok?yes(message.data):no(new Error(message.error)); }
});
api.stdout.on('data',()=>{}); api.stderr.on('data',()=>{});
api.on('exit',code=>{if(code)readyReject(new Error(`Acceptance API exited (${code})`));});
const command = action => new Promise((yes,no)=>{const id=crypto.randomUUID();requests.set(id,[yes,no]);api.send({id,...action});});
const freePort=()=>new Promise(yes=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>yes(p));});});
let admin, portal, browser;
const checks=[];
async function check(name, fn) { await fn();checks.push(name);console.log('PASS '+name); }
try {
  const apiPort = await ready;
  const adminPort = await freePort();
  const origin = `http://127.0.0.1:${adminPort}`;
  // Separate output folder prevents dev/build corruption of the user's running server.
  admin = spawn(process.execPath,[requireAdmin.resolve('next/dist/bin/next'),'dev','-p',String(adminPort),'-H','127.0.0.1'],{cwd:join(root,'packages/mosaic-admin'),env:{...process.env,MOSAIC_API_URL:`http://127.0.0.1:${apiPort}/api`,MOSAIC_ADMIN_PUBLIC_URL:origin,MOSAIC_ADMIN_OUTPUT_DIR:outputFolder},stdio:['ignore','pipe','pipe']});
  admin.stdout.on('data',()=>{});admin.stderr.on('data',()=>{});
  for(let i=0;i<120;i++){try{const r=await fetch(origin+'/setup',{signal:AbortSignal.timeout(2000)});if(r.ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});const page=await context.newPage();page.setDefaultTimeout(30000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const password= requireApi('ts-node') ? requireApi('./src/shared/testing/credentials.ts').TEST_ADMIN_PASSWORD : '';
  await page.goto(origin+'/setup');
  await page.locator('input[name="account"]').fill('admin');await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button',{name:'创建站点',exact:true}).click();
  await page.waitForURL('**/login');
  await page.locator('input[name="account"]').fill('admin');await page.locator('input[name="password"]').fill(password);await page.locator('input[name="verifyCode"]').fill('1111');
  await page.getByRole('button',{name:'登录',exact:true}).click();await page.waitForURL(origin+'/');
  if(process.env.MOSAIC_ACCEPTANCE_PHASE!=='auth') {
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
  await row.getByRole('button',{name:'删除',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'删除',exact:true}).click();await page.getByText('没有匹配的词条',{exact:true}).waitFor();
  await page.getByRole('button',{name:'导入',exact:true}).click();await page.getByLabel('选择文件',{exact:true}).setInputFiles(file);await page.getByRole('button',{name:'开始导入',exact:true}).click();
  await check('export, clear and import restores all translations',async()=>{await page.getByText('日本語の検索',{exact:true}).waitFor();});
  const publicApi=`http://127.0.0.1:${apiPort}/api/i18n/portal`;
  await check('anonymous API returns requested language',async()=>{assert.equal((await (await fetch(publicApi+'?locale=en-US')).json()).data.messages['blog.searchPlaceholder'],'Search from the admin');});
  const { I18nSDK, BaseHttpService }=createRequire(join(root,'packages/client-sdk/package.json'))('./dist/index.js');
  await check('actual SDK reads anonymous API',async()=>{const sdk=new I18nSDK(new BaseHttpService({baseURL:`http://127.0.0.1:${apiPort}/api`}));assert.equal(await sdk.t('portal','blog.searchPlaceholder','ja-JP'),'日本語の検索');});
  } else {
    await page.evaluate(async()=>{const r=await fetch('/api/i18n/entries',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({namespace:'portal',key:'blog.searchPlaceholder',translations:{'zh-CN':'后台维护的搜索提示','en-US':'Search from the admin','ja-JP':'日本語の検索'},remark:'acceptance context'})});if(!r.ok)throw new Error('i18n fixture creation rejected');});
  }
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
  await check('actual AuthSDK registers and signs in through the published method',async()=>{const signup=await authClient.register({connectionKey,username:'acceptance_visitor',password});assert.equal(signup.error,null);const login=await authClient.signInWithPassword({connectionKey,identifier:{kind:'username',value:'acceptance_visitor'},password});assert.equal(login.error,null);assert(login.data.user);});
  await page.getByRole('tab',{name:'认证来源',exact:true}).click();await authRow.getByRole('button',{name:'暂停',exact:true}).click();await page.getByRole('dialog').getByRole('combobox',{name:'会话处理',exact:true}).click();await page.getByRole('option',{name:'吊销已有会话',exact:true}).click();await page.getByRole('button',{name:'确认',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await check('revoking a source denies existing client sessions and new sign in',async()=>{const response=await clientContext.request.get(`http://127.0.0.1:${apiPort}/api/auth/session`);const body=await response.json();assert(response.status()===401||body.data?.authenticated===false);authClient.reloadConfig?.();const login=await authClient.signInWithPassword({connectionKey,identifier:{kind:'username',value:'acceptance_visitor'},password});assert(login.error);});
  await authRow.getByRole('button',{name:'启用',exact:true}).click();await page.getByRole('button',{name:'确认',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await authRow.getByRole('button',{name:'归档',exact:true}).click();await page.getByRole('button',{name:'确认',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.getByRole('tab',{name:'高级设置',exact:true}).click();const archived=page.locator('div.rounded-md').filter({hasText:'Mosaic local acceptance'});await archived.getByRole('button',{name:'恢复为暂停',exact:true}).click();await page.getByRole('button',{name:'确认',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await check('archive restore remains paused and does not reopen login automatically',async()=>{await page.getByRole('tab',{name:'认证来源',exact:true}).click();await authRow.getByRole('button',{name:'启用',exact:true}).waitFor();});
  await page.screenshot({path:join(artifacts,'auth-sources.png'),fullPage:true});await clientContext.close();
  if(process.env.MOSAIC_ACCEPTANCE_PHASE!=='auth') {
  const portalPort=await freePort();const portalOrigin=`http://127.0.0.1:${portalPort}`;
  portal=spawn(process.execPath,[requireAdmin.resolve('next/dist/bin/next'),'dev','-p',String(portalPort),'-H','127.0.0.1'],{cwd:join(root,'packages/optimus-next'),env:{...process.env,OPTIMUS_API_URL:`http://127.0.0.1:${apiPort}/api`,OPTIMUS_GATEWAY_URL:`http://127.0.0.1:${apiPort}/api`,MOSAIC_PORTAL_OUTPUT_DIR:outputFolder},stdio:['ignore','pipe','pipe']});
  portal.stdout.on('data',()=>{});portal.stderr.on('data',()=>{});
  for(let i=0;i<120;i++){try{const r=await fetch(portalOrigin+'/zh-CN',{signal:AbortSignal.timeout(2000)});if(r.ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
  const visitor=await browser.newContext();const vp=await visitor.newPage();vp.setDefaultTimeout(60000);
  await check('anonymous C frontend uses the managed English search copy',async()=>{await vp.goto(portalOrigin+'/en-US/blog');await vp.getByPlaceholder('Search from the admin',{exact:true}).waitFor();});
  await check('SDK docs show live Chinese copy',async()=>{await vp.goto(portalOrigin+'/docs/sdk/i18n');assert.equal(await vp.getByTestId('sdk-i18n-value').innerText(),'后台维护的搜索提示');});
  await vp.screenshot({path:join(artifacts,'sdk-docs.png'),fullPage:true});await visitor.close();
  }
  await page.setViewportSize({width:360,height:780});await page.screenshot({path:join(artifacts,'i18n-mobile.png'),fullPage:true});
  await check('mobile workspace has no horizontal page overflow',async()=>{assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));});
  await command({action:'prepare'});await command({action:'permissions',perms:['platform:i18n:read']});
  const editor=await browser.newContext();const ep=await editor.newPage();await ep.goto(origin+'/login');await ep.locator('input[name="account"]').fill('mosaic-editor');await ep.locator('input[name="password"]').fill(password);await ep.locator('input[name="verifyCode"]').fill('1111');await ep.getByRole('button',{name:'登录',exact:true}).click();await ep.waitForURL(origin+'/');await ep.goto(origin+'/i18n?namespace=portal');
  await check('read-only UI and server writes are both denied',async()=>{await ep.getByText('只读',{exact:true}).waitFor();assert.equal(await ep.getByRole('button',{name:'新建词条',exact:true}).count(),0);const status=await ep.evaluate(async()=> (await fetch('/api/i18n/entries',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({namespace:'portal',key:'forbidden',translations:{'zh-CN':'denied'}})})).status);assert.equal(status,403);});
  await ep.goto(origin+'/auth-providers');await check('normal admin cannot open the authentication control plane',async()=>{await ep.getByRole('heading',{name:JSON.parse(readFileSync(join(root,'packages/mosaic-admin/src/lib/messages/zh-CN.json'),'utf8')).forbidden,exact:true}).waitFor();});
  assert.deepEqual(errors,[]);writeFileSync(join(artifacts,'result.json'),JSON.stringify({checks,artifacts},null,2));console.log('Artifacts: '+artifacts);
} catch(error) {
  const page=browser?.contexts()[0]?.pages()[0];if(page){console.error('Visible errors: '+JSON.stringify(await page.getByRole('alert').allTextContents()));await page.screenshot({path:join(artifacts,'failure.png'),fullPage:true});console.error('Failure screenshot: '+artifacts);}
  throw error;
} finally {
  await browser?.close();admin?.kill('SIGTERM');portal?.kill('SIGTERM');for(const [path,content] of generatedFiles)writeFileSync(path,content);if(api.connected)await command({action:'stop'});else api.kill('SIGTERM');
}
