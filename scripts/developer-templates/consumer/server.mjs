import { createServer } from 'node:http';
import next from 'next';
import { verifyGatewayContext } from '@mosaic-base/server-sdk';
import { appId, serviceSecret } from './runtime.mjs';
const secret=serviceSecret();
const port=Number(process.env.PORT||8187),hostname=process.env.__MOSAIC_PREFIX___LISTEN_HOST||'127.0.0.1';
const app=next({dev:false,dir:import.meta.dirname,hostname,port});await app.prepare();const handle=app.getRequestHandler();
createServer((req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');
  const path=new URL(req.url,'http://local').pathname;
  if(req.method==='GET'&&['/health','/metrics-lite','/.well-known/optimus-manifest'].includes(path)){
    const value=path==='/health'?{status:'ok'}:path==='/metrics-lite'?{uptime:process.uptime()}:{manifestVersion:1,name:appId,entryType:'zone',pathPrefix:'/__MOSAIC_SCOPE__',healthPath:'/health',metricsPath:'/metrics-lite',permissions:{}};
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify(value));
  }
  const context=verifyGatewayContext({context:req.headers['x-optimus-gateway-context'],signature:req.headers['x-optimus-gateway-signature']},secret,{audience:appId});
  if(!context||!['page','publicApi'].includes(context.plane)){res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify({error:'Use this application registered Gateway entry.'}));}
  return handle(req,res);
}).listen(port,hostname,()=>console.log(JSON.stringify({status:'ready',port,appId})));
