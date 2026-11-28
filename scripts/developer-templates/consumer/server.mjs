import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import next from 'next';
import { resolve } from 'node:path';
import { createDiscoveryHandler } from '@mosaic-base/app-runtime/server';
import { verifyGatewayContext } from '@mosaic-base/server-sdk';
import { appId, serviceSecret } from './runtime.mjs';
const secret=serviceSecret();
const port=Number(process.env.PORT||8187),hostname=process.env.__MOSAIC_PREFIX___LISTEN_HOST||'127.0.0.1';
const app=next({dev:false,dir:import.meta.dirname,hostname,port});await app.prepare();const handle=app.getRequestHandler();
const discover=createDiscoveryHandler({root:resolve(import.meta.dirname,'dist/mosaic')});
createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');
  const path=new URL(req.url,'http://local').pathname;
  const discovery=await discover(path,req.method).catch(()=>({status:500}));
  if(discovery)return res.writeHead(discovery.status,discovery.headers||{}).end(discovery.body);
  if(req.method==='GET'&&['/health','/metrics-lite'].includes(path)){
    const value=path==='/health'?{status:'ok'}:{uptime:process.uptime()};
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify(value));
  }
  const context=verifyGatewayContext({context:req.headers['x-mosaic-gateway-context'],signature:req.headers['x-mosaic-gateway-signature']},secret,{audience:appId});
  if(!context||context.plane!=='page'){res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify({error:'Use this application registered Gateway entry.'}));}
  if(context.plane==='page'&&!path.includes('/_next/')){
    const nonce=randomBytes(16).toString('base64');
    const policy=["default-src 'self'",`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,"style-src 'self' 'unsafe-inline'","connect-src 'self'","img-src 'self' data: https:","font-src 'self'","object-src 'none'","base-uri 'self'","form-action 'self'","frame-ancestors 'self'"].join('; ');
    // Next reads the request policy to attach this nonce to its hydration scripts.
    // The response overrides the Gateway's API policy for this application page.
    req.headers['x-nonce']=nonce;req.headers['content-security-policy']=policy;
    res.setHeader('Content-Security-Policy',policy);
  }
  return handle(req,res);
}).listen(port,hostname,()=>console.log(JSON.stringify({status:'ready',port,appId})));
