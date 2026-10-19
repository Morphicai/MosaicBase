import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const root=resolve(import.meta.dirname,'..'),requireApi=createRequire(join(root,'packages/optimus-api/package.json'));
requireApi('reflect-metadata');
const {createConnection}=requireApi('typeorm');
const load=name=>requireApi('./dist/src/'+name+'.js');
const {ServiceRegistryEntity}=load('system/service-ops/service-registry.entity');
const {ServiceRegistryService}=load('system/service-ops/service-registry.service');
const {FederationService}=load('system/federation/federation.service');
const federation=load('system/federation/federation.entity');
const directory=join(root,'packages/optimus-api/dist/src/migrations');
const migrations=readdirSync(directory).filter(name=>/^\d{13}-.+\.js$/.test(name)).sort().flatMap(name=>Object.values(requireApi(join(directory,name))));
const migration=migrations.find(value=>value.name==='ApplicationOperations1792800000000');
assert(migration,'Build current Core first');
process.umask(0o077);
const artifacts=realpathSync(mkdtempSync(join(tmpdir(),'mosaic-application-ops-'))),password=randomBytes(24).toString('hex');
const safe=Object.fromEntries(['HOME','TMPDIR','LANG'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
safe.PATH=[dirname(process.execPath),'/Users/pengzai/.volta/bin',process.env.PATH].filter(Boolean).join(':');
const container='mosaic-application-ops-'+randomUUID().slice(0,8);
const docker=args=>execFileSync('docker',args,{env:{...safe,MYSQL_ROOT_PASSWORD:password},encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const checks=[],connections=[];
async function check(name,action){await action();checks.push(name);console.log('PASS '+name);}
try{
    docker(['run','-d','--name',container,'-e','MYSQL_ROOT_PASSWORD','-e','MYSQL_DATABASE=application_ops','-p','127.0.0.1::3306','mysql:8.4']);
    const port=Number(docker(['port',container,'3306/tcp']).split(':').at(-1));
    const open=()=>createConnection({name:randomUUID(),type:'mysql',host:'127.0.0.1',port,username:'root',password,database:'application_ops',entities:[ServiceRegistryEntity,federation.FederationModuleEntity,federation.FederationApplicationEntity,federation.FederationRevisionState],migrations,synchronize:false,logging:false});
    let first;
    for(let i=0;i<90;i++){try{first=await open();break;}catch{await new Promise(resolve=>setTimeout(resolve,1000));}}
    assert(first,'Disposable MySQL failed to start');connections.push(first);await first.runMigrations({transaction:'each'});
    const second=await open();connections.push(second);
    const services=connections.map(connection=>new ServiceRegistryService(connection.getRepository(ServiceRegistryEntity),{emit:async()=>undefined}));
    const entry={name:'Original',baseUrl:'http://fixture.test',enabled:true};
    const created=await services[0].upsert('ops-owner',entry,'fixture',{expectedRevision:0});
    const baseline={expectedServiceId:created.id,expectedRevision:created.configurationRevision};
    await check('MySQL current migration creates separate management columns without rewriting runtime JSON',async()=>{
        const row=await first.getRepository(ServiceRegistryEntity).findOneOrFail({key:created.key});
        assert.equal(row.configurationRevision,1);
        const runner=first.createQueryRunner();assert((await runner.getTable('op_sys_federation_application')).columns.some(column=>column.name==='entry_service_keys'));await runner.release();
    });
    let current;
    await check('independent MySQL pools allow only one writer from a captured identity and configuration revision',async()=>{
        const results=await Promise.allSettled(services.map((service,index)=>service.upsert(created.key,{...entry,name:'Editor '+index},'fixture',baseline)));
        assert.equal(results.filter(value=>value.status==='fulfilled').length,1);
        assert.equal(results.find(value=>value.status==='rejected').reason.getStatus(),409);
        current=results.find(value=>value.status==='fulfilled').value;
    });
    await check('observation timestamps do not change the configuration baseline and a no-op save preserves its revision',async()=>{
        const observed=new Date();await first.getRepository(ServiceRegistryEntity).update({key:created.key},{manifestFetchedAt:observed,installStatus:'installed'});
        const config=await services[0].getByKey(created.key);
        const unchanged=await services[1].upsert(created.key,config,'fixture',{expectedServiceId:current.id,expectedRevision:current.configurationRevision});
        assert.equal(unchanged.configurationRevision,current.configurationRevision);
        assert.equal((await first.getRepository(ServiceRegistryEntity).findOneOrFail({key:created.key})).installStatus,'installed');
    });
    await check('deletion and same-key recreation cannot make a stale editor valid again',async()=>{
        const snapshot={expectedServiceId:current.id,expectedRevision:current.configurationRevision};
        await services[0].remove(current.key,'fixture',snapshot);
        const replacement=await services[1].upsert(created.key,entry,'fixture',{expectedRevision:0});assert.notEqual(replacement.id,current.id);
        await assert.rejects(services[0].upsert(created.key,{...entry,name:'Stale'},'fixture',snapshot),error=>error.getStatus()===409);
    });
    const mf=new FederationService(first);
    await check('explicit entry relations persist independently and never enter browser or Node bootstrap',async()=>{
        await services[0].upsert('ops-admin',entry,'fixture',{expectedRevision:0});
        for(const target of ['browser','node'])await mf.saveModule(target,{name:target,target,entry:'https://mf.example/manifest.json',expose:'./sdk',enabled:true},true);
        const saved=await mf.saveApplication('ops-app',{name:'Application',ownerServiceKey:created.key,entryServiceKeys:['ops-admin','ops-admin'],enabled:true,browser:{shell:'browser',bindings:{}},node:{shell:'node',bindings:{}},expectedRevision:0});
        assert.deepEqual(saved.entryServiceKeys,['ops-admin','ops-owner']);
        const restarted=new FederationService(second);assert.deepEqual((await restarted.getApplication('ops-app')).entryServiceKeys,saved.entryServiceKeys);
        const runtime=await mf.nodeBootstrap('ops-app',created.key);assert(!JSON.stringify(runtime).includes('entryServiceKeys'));assert(!JSON.stringify(runtime).includes('ops-admin'));
    });
    await check('migration rollback and reapply preserve selected runtime modules and account-independent business configuration',async()=>{
        const before=(await first.getRepository(federation.FederationApplicationEntity).findOneOrFail('ops-app')).config;
        const runner=first.createQueryRunner();await new migration().down(runner);await new migration().up(runner);await runner.release();
        const row=await first.getRepository(federation.FederationApplicationEntity).findOneOrFail('ops-app');assert.deepEqual(row.config,before);assert.equal(row.entryServiceKeys,null);
    });
    writeFileSync(join(artifacts,'result.json'),JSON.stringify({passed:true,checks,database:'disposable MySQL 8.4',existingDataAccessed:false},null,2));
    console.log('Artifacts: '+artifacts);
}catch(error){console.error('Application operations backend acceptance failed: '+String(error.message).replaceAll(password,'[REDACTED]'));process.exitCode=1;}
finally{for(const connection of connections)if(connection.isConnected)await connection.close();try{docker(['rm','-fv',container]);}catch{}}
