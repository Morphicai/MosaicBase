const { fork, spawn } = require("node:child_process");
const { resolve } = require("node:path");
const { openSync, closeSync, mkdirSync, readFileSync, existsSync, readdirSync } = require("node:fs");
const { homedir, tmpdir } = require("node:os");
const projectRoot=resolve(__dirname,"../../..");
const adminDir=resolve(projectRoot,"packages/mosaic-admin");
const slot=JSON.parse(readFileSync(resolve(projectRoot,"config/port-allocation.json"),"utf8")).applications.find(v=>v.key==="mosaic-admin");
const baseURL="http://localhost:"+slot.reservedPort;
function chromePath(){
 if(process.env.MOSAIC_CHROME_PATH)return process.env.MOSAIC_CHROME_PATH;
 const cache=resolve(homedir(),"Library/Caches/ms-playwright");
 if(process.platform==="darwin"&&existsSync(cache))for(const dir of readdirSync(cache).filter(v=>/^chromium-\d+$/.test(v)).sort((a,b)=>Number(b.split("-")[1])-Number(a.split("-")[1]))){
  const candidate=resolve(cache,dir,"chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
  if(existsSync(candidate))return candidate;
 }
 return undefined;
}
async function startHarness(){
 const logDir=resolve(tmpdir(),"mosaic-admin-acceptance-logs");mkdirSync(logDir,{recursive:true});
 const coreLog=openSync(resolve(logDir,"core.log"),"w"), nextLog=openSync(resolve(logDir,"next.log"),"w");
 const child=fork(resolve(projectRoot,"packages/optimus-api/scripts/mosaic-admin-browser-fixture.cjs"),[],{cwd:resolve(projectRoot,"packages/optimus-api"),stdio:["ignore",coreLog,coreLog,"ipc"]});
 const ready=await new Promise((resolveReady,reject)=>{const timeout=setTimeout(()=>reject(Error("Core fixture startup timed out; inspect "+logDir)),60000);child.on("message",message=>{if(message.type==="ready"){clearTimeout(timeout);resolveReady(message);}if(message.type==="failure"){clearTimeout(timeout);reject(Error(message.error));}});child.once("exit",code=>{if(code)reject(Error("Core fixture exited "+code+"; inspect "+logDir));});});
 const coreURL="http://127.0.0.1:"+ready.port+"/api";
 let seq=0;const pending=new Map();
 child.on("message",message=>{const entry=pending.get(message.id);if(entry){pending.delete(message.id);clearTimeout(entry.timer);message.ok?entry.resolve(message.data):entry.reject(Error(message.error));}});
 const command=(action,extra={})=>new Promise((resolveCommand,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error("Fixture command timeout: "+action));},30000);pending.set(id,{resolve:resolveCommand,reject,timer});child.send({id,action,...extra});});
 const next=spawn(process.execPath,[require.resolve("next/dist/bin/next",{paths:[adminDir]}),"start","-p",String(slot.reservedPort)],{cwd:adminDir,env:{...process.env,NODE_ENV:"production",MOSAIC_API_URL:coreURL,MOSAIC_ADMIN_PUBLIC_URL:baseURL},stdio:["ignore",nextLog,nextLog]});
 try{
  let active=false;
  for(let i=0;i<60;i++){if(next.exitCode!==null)throw Error("Next exited; inspect "+logDir);try{const response=await fetch(baseURL+"/api/setup/status",{signal:AbortSignal.timeout(1500)});if(response.status===200){active=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}
  if(!active)throw Error("Next fixture startup timed out; inspect "+logDir);
  return {baseURL,coreURL,command,async close(){next.kill("SIGTERM");try{await command("stop");}catch{child.kill("SIGTERM");}closeSync(coreLog);closeSync(nextLog);}};
 }catch(error){next.kill("SIGTERM");child.kill("SIGTERM");closeSync(coreLog);closeSync(nextLog);throw error;}
}

module.exports={projectRoot,baseURL,chromePath,startHarness};
