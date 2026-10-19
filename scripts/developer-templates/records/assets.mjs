import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve, sep } from 'node:path';
const require=createRequire(import.meta.url),root=import.meta.dirname;
const producers={shell:'@mosaic-base/shell',auth:'@mosaic-base/auth-sdk',content:'@mosaic-base/client-sdk'};
async function asset(base,name){
  let file;try{file=resolve(base,decodeURIComponent(name));}catch{return null;}
  if(!file.startsWith(base+sep)||!/(?:\.js|\.json|\.LICENSE\.txt)$/.test(file))return null;
  try{return {body:await readFile(file),type:file.endsWith('.json')?'application/json':file.endsWith('.txt')?'text/plain':'text/javascript'};}catch{return null;}
}
function producerRoot(name,target){return name==='records'?resolve(root,'sdk/dist/mf',target):resolve(dirname(require.resolve(producers[name]+'/package.json')),'dist/mf',target);}
export async function readAsset(path){
  if(path.startsWith('/assets/'))return asset(resolve(root,'dist/app'),path.slice(8));
  const match=/^\/mf\/(shell|auth|content|records)\/(.+)$/.exec(path);
  return match?asset(producerRoot(match[1],'browser'),match[2]):null;
}
/** The server rejects Gateway/Origin requests before this private-network distribution. */
export async function readNodeAsset(path){
  const match=/^\/_mosaic\/mf\/node\/(shell|auth|content|records)\/(.+)$/.exec(path);
  return match?asset(producerRoot(match[1],'node'),match[2]):null;
}
