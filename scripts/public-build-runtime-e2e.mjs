#!/usr/bin/env node
// Agent-driven acceptance of an owned, fresh local Docker instance. It uses
// the existing CLI for API calls and requires a real captcha challenge input.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { chromium } from 'playwright';
import { ActorSession } from '../packages/optimus-cli/src/core/actor-session.mjs';
import { Redactor } from '../packages/optimus-cli/src/core/output.mjs';

const origin = process.env.ADMIN_PUBLIC_URL;
const account = process.env.CMS_TEST_ADMIN_ACCOUNT;
const password = process.env.CMS_TEST_ADMIN_PASSWORD;
if (!origin || !account || !password) throw Error('ADMIN_PUBLIC_URL and CMS_TEST_ADMIN_* are required');
if (!['localhost','127.0.0.1'].includes(new URL(origin).hostname)) throw Error('This acceptance script only operates on an owned loopback instance');
const directory='.dev/public-build';
mkdirSync(directory,{recursive:true});
const env={...process.env,OPTIMUS_CLI_ORIGIN:origin,OPTIMUS_CLI_TARGET:'public-build-t02',OPTIMUS_CLI_STATE_DIR:directory+'/cli'};
function cli(args, body) {
  const result=spawnSync(process.execPath,['packages/optimus-cli/bin/optimus.mjs',...args,'--json'], {
    env:{...env,...(body ? {CMS_ACCEPTANCE_BODY:JSON.stringify(body)} : {})},encoding:'utf8',timeout:90000,
  });
  assert.equal(result.status,0,'CLI process failed');
  const value=JSON.parse(result.stdout);
  assert.equal(value.transportOk,true,'API transport failed');
  return value;
}
function call(method,path,body,actor='anonymous') {
  return cli(['api','call',method,path,'--as',actor,...(body ? ['--body-env','CMS_ACCEPTANCE_BODY'] : [])],body);
}
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
try {
  const status=call('GET','/api/setup/status');
  assert.equal(status.data.databaseStatus.connected,true);
  if (process.env.CMS_VERIFY_RESTART!=='true' && process.env.CMS_RESUME_ACCEPTANCE!=='true') {
    assert.equal(status.data.isInitialized,false,'Fresh-install acceptance refuses an installed instance');
    await page.goto(origin+'/#/setup');
    // Selectors confirmed from the running Setup DOM on 2026-10-04.
    await page.getByPlaceholder('请输入管理员账号').fill(account);
    await page.getByPlaceholder('请输入管理员密码').fill(password);
    await page.getByPlaceholder('请输入站点名称（可选）').fill('Runtime acceptance');
    const initialized=page.waitForResponse(r=>r.url().endsWith('/api/setup/initialize')&&r.request().method()==='POST');
    await page.getByRole('button',{name:'开始初始化'}).click();
    const response=await initialized;
    assert.equal(response.status(),201);
    assert.equal((await response.json()).code,200);
    assert.equal(call('GET','/api/setup/status').data.isInitialized,true);
    await page.screenshot({path:directory+'/setup-completed.png',fullPage:true});
    console.log(JSON.stringify({step:'fresh-setup',passed:true}));
  } else assert.equal(status.data.isInitialized,true,'Installation state must survive recreation');

  const replay=call('POST','/api/setup/initialize',{account:'anotheradmin',password});
  assert.equal(replay.httpStatus,409);
  console.log(JSON.stringify({step:'setup-replay-rejected',passed:true}));

  const captcha=call('GET','/api/captcha/img').data;
  await page.setContent('<img alt="captcha" src="'+captcha.img+'" style="width:400px;height:200px;background:white" />');
  await page.getByRole('img').screenshot({path:directory+'/captcha.png'});
  console.log('Captured real captcha at .dev/public-build/captcha.png; waiting for local challenge input.');
  const input=createInterface({input:process.stdin,output:process.stdout});
  const code=(await input.question('')).trim(); input.close();
  const login=cli(['auth','admin-login','--as','docker-admin','--account-env','CMS_TEST_ADMIN_ACCOUNT',
    '--password-env','CMS_TEST_ADMIN_PASSWORD','--captcha-id',captcha.id,'--verify-code',code]);
  assert.equal(login.businessCode,200,'Real production login must succeed');
  assert.ok(login.data.user);
  const identity=call('GET','/api/user/one/info',undefined,'docker-admin');
  assert.equal(identity.businessCode,200,'Administrator session must reach protected API');
  if(process.env.CMS_VERIFY_RESTART!=='true') {
    const existing=call('GET','/api/category/code/t02-persistence',undefined,'docker-admin');
    if(existing.businessCode!==200) {
      assert.equal(existing.httpStatus,404);
      const category=call('POST','/api/category',{name:'Persistence acceptance',code:'t02-persistence'},'docker-admin');
      assert.equal(category.businessCode,200);
    }
  }
  const persisted=call('GET','/api/category/code/t02-persistence',undefined,'docker-admin');
  assert.equal(persisted.businessCode,200);
  assert.equal(persisted.data.code,'t02-persistence');
  const session = new ActorSession({name:env.OPTIMUS_CLI_TARGET,origin,stateDirectory:env.OPTIMUS_CLI_STATE_DIR},'docker-admin',new Redactor());
  await session.run(async actor => {
    const headers = {Authorization:'Bearer '+actor.bearer};
    const receiptPath=directory+'/media-receipt.json';
    let receipt;
    if(process.env.CMS_VERIFY_RESTART==='true') receipt=JSON.parse(readFileSync(receiptPath,'utf8'));
    else {
      const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0l8AAAAASUVORK5CYII=','base64');
      const body=new FormData(); body.append('file',new Blob([bytes],{type:'image/png'}),'persistence.png');
      body.append('business','article-content');
      const response=await fetch(origin+'/api/files/upload',{method:'POST',headers,body});
      assert.equal(response.status,200,'Media upload must succeed');
      const result=await response.json(); assert.equal(result.code,200);
      receipt={fileKey:result.data[0].fileKey,checksum:createHash('sha256').update(bytes).digest('hex')};
      writeFileSync(receiptPath,JSON.stringify(receipt),{mode:0o600});
    }
    const media=await fetch(origin+'/api/files/secure/'+encodeURIComponent(receipt.fileKey)+'?inline=true',{headers});
    assert.equal(media.status,200,'Stored media must be accessible');
    const checksum=createHash('sha256').update(Buffer.from(await media.arrayBuffer())).digest('hex');
    assert.equal(checksum,receipt.checksum,'Stored media must match the uploaded file');
  });
  console.log(JSON.stringify({step:process.env.CMS_VERIFY_RESTART==='true'?'recreated-login-and-data':'production-login-and-data',passed:true}));
} finally { await browser.close(); }
