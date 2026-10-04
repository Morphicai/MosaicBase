#!/usr/bin/env node
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const origin=process.env.ADMIN_PUBLIC_URL;
const state=process.env.CMS_ADMIN_BROWSER_STATE;
if(!origin||!state)throw Error('ADMIN_PUBLIC_URL and CMS_ADMIN_BROWSER_STATE are required');
if(!['localhost','127.0.0.1'].includes(new URL(origin).hostname))throw Error('This check only operates on the owned local acceptance instance');
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const context=await browser.newContext({storageState:state,viewport:{width:1440,height:1100}});
  const page=await context.newPage();
  await page.goto(origin+'/');await page.getByRole('heading',{name:/你好/}).waitFor();
  const sessionResponse=await context.request.get(origin+'/console-api/session');
  assert.equal(sessionResponse.status(),200);
  const session=(await sessionResponse.json()).data;
  const cookie=(await context.cookies()).find(cookie=>cookie.name==='morphix-admin');
  assert.equal(cookie?.httpOnly,true);
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(key=>/token/i.test(key))),false);
  const ownResponse=await context.request.get(origin+'/console-api/core/user/me?id=another-user');
  assert.equal(ownResponse.status(),200);
  assert.equal(String((await ownResponse.json()).data.id),String(session.user.id));
  const userList=await context.request.get(origin+'/console-api/core/user/list');
  if(!session.codes.includes('*')&&!session.codes.some(code=>code==='platform:user:read'||code==='platform:user:*'))assert.equal(userList.status(),403);
  for(const [method,path] of [['POST','/console-api/core/category'],['DELETE','/console-api/session']]){
    const response=await context.request.fetch(origin+path,{method,headers:{Origin:'https://untrusted.example'},data:{name:'Must not create',code:'must-not-create'}});assert.equal(response.status(),403);
  }
  await page.goto(origin+'/content');await page.getByRole('heading',{name:'内容',exact:true}).waitFor();
  await page.getByRole('button',{name:'切换主题'}).focus();
  const themeBefore=await page.evaluate(()=>document.documentElement.classList.contains('dark'));
  await page.keyboard.press('Enter');
  await page.waitForFunction(before=>document.documentElement.classList.contains('dark')!==before,themeBefore);
  for(const width of [360,768,1440]){
    await page.setViewportSize({width,height:1100});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    if(width===360){await page.getByRole('button',{name:'切换导航'}).focus();await page.keyboard.press('Enter');assert.equal(await page.getByRole('navigation',{name:'后台导航'}).isVisible(),true);await page.keyboard.press('Enter');}
    await page.screenshot({path:'.dev/public-build/admin-'+width+'.png',fullPage:true});
  }
  await page.getByRole('button',{name:'退出登录'}).click();
  await page.getByRole('heading',{name:'进入你的工作空间'}).waitFor();
  assert.equal((await context.request.get(origin+'/console-api/session')).status(),401);
  const expired=await browser.newContext();await expired.addCookies([{name:'morphix-admin',value:'invalid-owned-test-session',url:origin,httpOnly:true,sameSite:'Lax'}]);
  const stalePage=await expired.newPage();await stalePage.goto(origin+'/');await stalePage.getByRole('heading',{name:'进入你的工作空间'}).waitFor();
  console.log(JSON.stringify({actualBrowserSession:true,httpOnly:true,selfOnly:true,forbiddenUserRead:userList.status(),crossSiteWritesRejected:true,logout:401,invalidSessionToLogin:true,widths:[360,768,1440]}));
}finally{await browser.close();}
