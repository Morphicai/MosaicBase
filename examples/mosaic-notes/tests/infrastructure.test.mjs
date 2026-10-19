import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('private installation rejects browser and Gateway requests while direct private installation remains idempotent', async () => {
  const root=resolve(import.meta.dirname,'..');
  const descriptor=existsSync(join(root,'mosaic-app.json'))?JSON.parse(readFileSync(join(root,'mosaic-app.json'),'utf8')):{envPrefix:'MOSAIC_NOTES'};
  const directory=mkdtempSync(join(tmpdir(),'mosaic-install-boundary-'));
  const env=Object.fromEntries(['PATH','HOME','TMPDIR','LANG'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
  const child=fork(join(root,'server.mjs'),[],{cwd:root,execArgv:[],env:{...env,NODE_ENV:'production',PORT:'0',
    [descriptor.envPrefix+'_API_URL']:'http://127.0.0.1:9/api',
    [descriptor.envPrefix+'_IDENTITY_SECRET']:'owned-infrastructure-test-identity',
    [descriptor.envPrefix+'_DATABASE_PATH']:join(directory,'application.sqlite'),
  },stdio:['ignore','ignore','ignore','ipc']});
  try{
    const port=await new Promise((yes,no)=>{
      const timer=setTimeout(()=>no(Error('Owned application did not start')),10000);
      child.once('message',message=>{clearTimeout(timer);yes(message.port);});
      child.once('exit',code=>{clearTimeout(timer);no(Error('Owned application exited: '+code));});
    });
    const endpoint='http://127.0.0.1:'+port+'/.well-known/optimus-install';
    for(const headers of [{Origin:'https://browser.example'},{'X-Optimus-Gateway-Context':'gateway-fixture'},{'X-Optimus-Gateway-Signature':'signature-fixture'}])
      assert.equal((await fetch(endpoint,{method:'POST',headers})).status,403,'Installation is private infrastructure, not a public Gateway operation');
    for(let attempt=0;attempt<2;attempt++){
      const response=await fetch(endpoint,{method:'POST'});assert.equal(response.status,200);assert.equal((await response.json()).schemaVersion,2);
    }
  }finally{
    if(child.exitCode===null)await new Promise(yes=>{
      const timer=setTimeout(()=>child.kill('SIGKILL'),5000);
      child.once('exit',()=>{clearTimeout(timer);yes();});child.kill('SIGTERM');
    });
    rmSync(directory,{recursive:true,force:true});
  }
});
