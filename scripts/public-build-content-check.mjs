#!/usr/bin/env node
// Reusable Agent acceptance of the owned local CMS. Login is performed separately
// through the real UI; this script never invents an administrator session.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {ActorSession} from '../packages/optimus-cli/src/core/actor-session.mjs';
import {Redactor} from '../packages/optimus-cli/src/core/output.mjs';

const origin=process.env.ADMIN_PUBLIC_URL, state=process.env.CMS_ADMIN_BROWSER_STATE;
if(!origin||!state||!['localhost','127.0.0.1'].includes(new URL(origin).hostname))throw Error('Owned localhost ADMIN_PUBLIC_URL and private CMS_ADMIN_BROWSER_STATE required');
const apiOrigin=process.env.CMS_API_ORIGIN||origin;
if(!['localhost','127.0.0.1'].includes(new URL(apiOrigin).hostname))throw Error('Owned localhost CMS_API_ORIGIN required');
const savedState=JSON.parse(readFileSync(state,'utf8'));
const cookie=savedState.cookies.find(c=>c.name==='morphix-admin');
assert.ok(cookie?.value,'A real browser administrator session is required');
const target={name:'public-build-t05',origin:apiOrigin,stateDirectory:'.dev/public-build/t05-cli'};
const actor=new ActorSession(target,'cms-editor',new Redactor());
await actor.run(async session=>session.setBearer(cookie.value),{load:false});
function call(method,path,body,as='cms-editor') {
  const args=['packages/optimus-cli/bin/optimus.mjs','api','call',method,path,'--as',as,'--json',...(body?['--body-env','CMS_ACCEPTANCE_BODY']:[])];
  const response=spawnSync(process.execPath,args,{encoding:'utf8',timeout:30000,env:{...process.env,OPTIMUS_CLI_ORIGIN:apiOrigin,OPTIMUS_CLI_TARGET:target.name,OPTIMUS_CLI_STATE_DIR:target.stateDirectory,...(body?{CMS_ACCEPTANCE_BODY:JSON.stringify(body)}:{})}});
  assert.equal(response.status,0,'CLI transport process failed');const result=JSON.parse(response.stdout);assert.equal(result.transportOk,true);return result;
}
const code='t05-'+Date.now(), slug=code+'-article';
const browser=await chromium.launch({channel:'chrome',headless:true});
const checks=[];
try {
  const context=await browser.newContext({storageState:state,viewport:{width:1440,height:1100}}), page=await context.newPage();
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/categories');await page.getByRole('heading',{name:'分类',exact:true}).waitFor();
  await page.getByLabel('分类名称',{exact:true}).fill('发布验收分类');await page.getByLabel('分类标识',{exact:true}).fill(code);
  let pending=page.waitForResponse(r=>r.url().endsWith('/console-api/core/category')&&r.request().method()==='POST');await page.getByRole('button',{name:'创建分类',exact:true}).click();
  const categoryResponse=await pending;assert.equal(categoryResponse.status(),201);const category=(await categoryResponse.json()).data;
  checks.push('browser-category-create');
  await page.goto(origin+'/media');await page.getByRole('heading',{name:'媒体',exact:true}).waitFor();
  await page.getByLabel('上传可见性').selectOption('public');
  const bytes=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=600;c.height=360;const x=c.getContext('2d');x.fillStyle='#e9e7da';x.fillRect(0,0,600,360);x.fillStyle='#326549';x.font='bold 48px sans-serif';x.fillText('Morphix',185,195);return Array.from(Uint8Array.from(atob(c.toDataURL('image/png').split(',')[1]),a=>a.charCodeAt(0)));}));
  pending=page.waitForResponse(r=>r.url().endsWith('/console-api/core/files/upload'));await page.getByLabel('上传图片',{exact:true}).setInputFiles({name:'morphix-acceptance.png',mimeType:'image/png',buffer:bytes});
  const uploadResponse=await pending;assert.equal(uploadResponse.status(),200);const media=(await uploadResponse.json()).data[0];assert.equal(media.accessType,'public');
  await page.getByAltText(`媒体 #${media.id}`).waitFor();await page.screenshot({path:'.dev/public-build/t05-media.png',fullPage:true});
  const publicUrl='/api/proxy/file/'+encodeURIComponent(media.fileKey)+'?provider=minio';
  const read=await fetch(apiOrigin+publicUrl);assert.equal(read.status,200);assert.equal(createHash('sha256').update(Buffer.from(await read.arrayBuffer())).digest('hex'),createHash('sha256').update(bytes).digest('hex'));checks.push('public-minio-image-checksum');
  const form=new FormData();form.set('file',new Blob([bytes],{type:'image/png'}),'private.png');form.set('business','article-content');
  const privateResponse=await fetch(apiOrigin+'/api/files/upload',{method:'POST',headers:{Authorization:'Bearer '+cookie.value},body:form});assert.equal(privateResponse.status,200);const privateMedia=(await privateResponse.json()).data[0];assert.equal(privateMedia.accessType,'private');
  assert.equal((await fetch(apiOrigin+'/api/proxy/file/'+encodeURIComponent(privateMedia.fileKey)+'?provider=minio')).status,403);
  assert.equal((await fetch(apiOrigin+'/api/proxy/file/production%2Fpublic%2Fbackup%2Fnot-registered.png?provider=minio')).status,403);
  const owner=await fetch(apiOrigin+`/api/files/${privateMedia.id}/content`,{headers:{Authorization:'Bearer '+cookie.value}});assert.equal(owner.status,200);assert.match(owner.headers.get('cache-control'),/no-store/);checks.push('private-owner-read-anonymous-denial');
  if(process.env.CMS_COMPOSE_PROJECT){
    const command=`Promise.all(${JSON.stringify([media.fileKey,privateMedia.fileKey])}.map(key=>fetch('http://minio:9000/'+(process.env.MINIO_BUCKET_NAME||'uploads')+'/'+key).then(r=>r.status))).then(statuses=>{if(statuses.some(s=>s!==403))process.exit(1);console.log(JSON.stringify({anonymousBucketRead:statuses}))})`;
    const direct=spawnSync('docker',['compose','-f','docker-compose.cms.yml','-p',process.env.CMS_COMPOSE_PROJECT,'exec','-T','api','node','-e',command],{encoding:'utf8',timeout:30000});assert.equal(direct.status,0,'MinIO bucket must reject unsigned reads');console.log(direct.stdout.trim());checks.push('private-minio-bucket');
  }
  await page.goto(origin+'/content/new');await page.getByRole('textbox',{name:'文章正文',exact:true}).waitFor();
  await page.getByLabel('标题',{exact:true}).fill('发布闭环验收');await page.getByLabel('URL 标识',{exact:true}).fill(slug);await page.getByLabel('分类',{exact:true}).selectOption(String(category.id));await page.getByLabel('摘要',{exact:true}).fill('验证草稿与公开版本隔离');
  await page.getByRole('textbox',{name:'文章正文',exact:true}).fill('Published first paragraph');
  await page.getByRole('button',{name:'插入图片'}).click();await page.getByLabel('图片描述（替代文本）').fill('Morphix graphic');await page.getByRole('group',{name:`媒体 #${media.id}`,exact:true}).getByRole('button',{name:'使用图片'}).click();
  pending=page.waitForResponse(r=>r.url().endsWith('/console-api/core/article')&&r.request().method()==='POST');await page.getByRole('button',{name:'保存草稿',exact:true}).click();const createResponse=await pending;assert.equal(createResponse.status(),201);const article=(await createResponse.json()).data;
  await page.waitForURL(origin+`/content/${article.id}`);await page.getByRole('textbox',{name:'文章正文',exact:true}).waitFor();
  assert.equal(call('GET',`/api/public/articles/${article.id}`,undefined,'anonymous').httpStatus,404);
  pending=page.waitForResponse(r=>r.url().endsWith(`/article/${article.id}/publish`));await page.getByRole('button',{name:'发布文章',exact:true}).click();assert.equal((await pending).status(),201);
  assert.match(call('GET',`/api/public/articles/${article.id}`,undefined,'anonymous').data.content,/Published\s+first\s+paragraph/);assert.match(call('GET',`/api/public/articles/${article.id}`,undefined,'anonymous').data.content,/alt="Morphix graphic"/);
  await page.getByRole('textbox',{name:'文章正文',exact:true}).fill('Private second paragraph');await page.getByLabel('URL 标识',{exact:true}).fill(slug+'-v2');
  await page.route('**/console-api/core/article/'+article.id,route=>route.request().method()==='PUT'?route.fulfill({status:503,json:{code:503,msg:'验收模拟服务不可用'}}):route.continue());
  await page.getByRole('button',{name:'保存草稿',exact:true}).click();await page.getByRole('alert').filter({hasText:'验收模拟服务不可用'}).waitFor();assert.equal(await page.getByLabel('URL 标识',{exact:true}).inputValue(),slug+'-v2');assert.match(await page.getByRole('textbox',{name:'文章正文',exact:true}).innerText(),/Private\s+second\s+paragraph/);
  await page.unroute('**/console-api/core/article/'+article.id);pending=page.waitForResponse(r=>r.url().endsWith('/article/'+article.id)&&r.request().method()==='PUT');await page.getByRole('button',{name:'保存草稿',exact:true}).click();assert.equal((await pending).status(),200);checks.push('save-failure-preserves-editor');
  const old=call('GET',`/api/public/articles/${article.id}`,undefined,'anonymous').data;assert.equal(old.slug,slug);assert.match(old.content,/Published\s+first\s+paragraph/);assert.doesNotMatch(old.content,/Private\s+second\s+paragraph/);
  const previewPromise=context.waitForEvent('page');await page.getByRole('link',{name:'预览保存版本'}).click();const preview=await previewPromise;await preview.getByRole('article').waitFor();assert.match(await preview.getByRole('article').innerText(),/Private\s+second\s+paragraph/);await preview.close();
  assert.equal(call('GET',`/api/article/${article.id}`,undefined,'anonymous').httpStatus,401);
  assert.equal(call('DELETE',`/api/files/${media.id}`).httpStatus,409);
  for(const width of [360,768,1440]){await page.setViewportSize({width,height:1100});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:`.dev/public-build/t05-editor-${width}.png`,fullPage:true});}
  pending=page.waitForResponse(r=>r.url().endsWith(`/article/${article.id}/publish`));await page.getByRole('button',{name:'发布文章',exact:true}).click();assert.equal((await pending).status(),201);
  assert.equal(call('GET','/api/public/articles/slug/'+slug,undefined,'anonymous').httpStatus,404);assert.match(call('GET','/api/public/articles/slug/'+slug+'-v2',undefined,'anonymous').data.content,/Private\s+second\s+paragraph/);
  page.once('dialog',d=>d.accept());pending=page.waitForResponse(r=>r.url().endsWith(`/article/${article.id}/archive`));await page.getByRole('button',{name:'撤下文章',exact:true}).click();assert.equal((await pending).status(),201);assert.equal(call('GET',`/api/public/articles/${article.id}`,undefined,'anonymous').httpStatus,404);checks.push('browser-cli-draft-publish-preview-republish-withdraw');
  assert.deepEqual(errors,[],'Browser must have no unhandled application errors');
  const report={date:new Date().toISOString(),categoryId:category.id,articleId:article.id,mediaId:media.id,privateMediaId:privateMedia.id,checks,widths:[360,768,1440],pageErrors:errors};writeFileSync('.dev/public-build/t05-acceptance.json',JSON.stringify(report,null,2),{mode:0o600});console.log(JSON.stringify(report));
}finally{await browser.close();}
