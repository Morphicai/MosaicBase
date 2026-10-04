#!/usr/bin/env node
// Real upload/read/delete acceptance against an owned local instance.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {chromium} from 'playwright';
const origin=process.env.CMS_API_ORIGIN || process.env.ADMIN_PUBLIC_URL;
const state=process.env.CMS_ADMIN_BROWSER_STATE;
if(!origin || !state || !['localhost','127.0.0.1'].includes(new URL(origin).hostname)) throw Error('Owned localhost origin and private CMS_ADMIN_BROWSER_STATE required');
const cookie=JSON.parse(readFileSync(state,'utf8')).cookies.find(c=>c.name==='morphix-admin');
assert.ok(cookie?.value,'A real administrator browser session is required');
const browser=await chromium.launch({channel:'chrome',headless:true});
let bytes;
try{const p=await browser.newPage();bytes=Buffer.from(await p.evaluate(()=>{const c=document.createElement('canvas');c.width=400;c.height=240;const x=c.getContext('2d');x.fillStyle='#326549';x.fillRect(0,0,400,240);return Array.from(Uint8Array.from(atob(c.toDataURL('image/png').split(',')[1]),a=>a.charCodeAt(0)));}));}finally{await browser.close();}
const headers={Authorization:'Bearer '+cookie.value};
const keys=[];
for(const accessType of ['public','private']){
 const body=new FormData();body.set('file',new Blob([bytes],{type:'image/png'}),'thumbnail.png');body.set('business','article-content');body.set('accessType',accessType);body.set('needThumbnail','true');
 const upload=await fetch(origin+'/api/files/upload',{method:'POST',headers,body});assert.equal(upload.status,200);const file=(await upload.json()).data[0];assert.ok(file.thumbnail_url);
 const parts=file.fileKey.split('/'),name=parts.pop();const key=parts.join('/')+'/thumbnails/thumb_'+name;
 const read=await fetch(origin+'/api/proxy/file/'+encodeURIComponent(key)+'?provider=minio');assert.equal(read.status,accessType==='public'?200:403);if(accessType==='public')assert.match(read.headers.get('content-type'),/image\/jpeg/);
 const removed=await fetch(origin+'/api/files/'+file.id,{method:'DELETE',headers});assert.equal(removed.status,200);
 assert.equal((await fetch(origin+'/api/proxy/file/'+encodeURIComponent(key)+'?provider=minio')).status,403);keys.push(key);
}
const check=`const Minio=require('minio');const c=new Minio.Client({endPoint:process.env.MINIO_ENDPOINT,port:Number(process.env.MINIO_PORT),useSSL:false,accessKey:process.env.MINIO_ACCESS_KEY,secretKey:process.env.MINIO_SECRET_KEY});Promise.all(${JSON.stringify(keys)}.map(key=>c.statObject(process.env.MINIO_THUMBNAIL_BUCKET||'thumbnails',key).then(()=>false).catch(e=>['NotFound','NoSuchKey','NoSuchObject'].includes(e.code)))).then(result=>{if(result.some(v=>!v))process.exit(1);console.log(JSON.stringify({thumbnailObjectsDeleted:result}))}).catch(()=>process.exit(1))`;
let storageDeletion = 'not-checked';
if(process.env.CMS_COMPOSE_PROJECT) {
const verified=spawnSync('docker',['compose','-f','docker-compose.cms.yml','-p',process.env.CMS_COMPOSE_PROJECT,'exec','-T','api','node','-e',check],{encoding:'utf8',timeout:30000});assert.equal(verified.status,0,'Deleted thumbnails must not leave storage objects');storageDeletion=JSON.parse(verified.stdout);
}
const report={publicThumbnailRead:200,privateThumbnailDenied:403,deletedProxyDenied:403,storageDeletion};writeFileSync('.dev/public-build/t05-thumbnail-check.json',JSON.stringify(report),{mode:0o600});console.log(JSON.stringify(report));
