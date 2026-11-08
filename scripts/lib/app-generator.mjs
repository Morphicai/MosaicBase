import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const applicationSourceFiles=['server.mjs','store.mjs','views.mjs','runtime.mjs','browser.mjs','sdk.mjs','contracts.d.ts','build.mjs','assets.mjs','tests','.gitignore'];
const readJson=path=>JSON.parse(readFileSync(path,'utf8'));
/** Local dependencies are relative; scoped overrides leave peer versions intact. */
export function kitInstallConfiguration(manifest, prefix) {
  const dependencies=Object.fromEntries(manifest.packages.map(pkg=>[pkg.name,'file:'+prefix+pkg.tarball]));
  const overrides={...manifest.buildOverrides};
  for(const pkg of manifest.packages) for(const name of Object.keys({...pkg.dependencies,...pkg.optionalDependencies}))
    if(dependencies[name])overrides[pkg.name+'>'+name]=dependencies[name];
  return {dependencies,overrides};
}
function workspaceAncestor(path){
  for(let current=resolve(path);;current=dirname(current)){
    if(existsSync(join(current,'pnpm-workspace.yaml')))return true;
    if(current===dirname(current))return false;
  }
}
function kitFile(kit,file){
  if(typeof file!=='string'||isAbsolute(file)||file.split(/[\\/]/).includes('..'))throw new Error('Invalid kit file path.');
  const path=resolve(kit,file),base=realpathSync(kit);
  if(!realpathSync(path).startsWith(base+sep)||!lstatSync(path).isFile()||lstatSync(path).isSymbolicLink())throw new Error('Kit inputs must be ordinary files inside the kit.');
  return path;
}
export function copyKitDependencies(kit,target){
  const manifest=readJson(kitFile(kit,'manifest.json'));
  if(manifest.format!==1||!manifest.buildPerformed||!Array.isArray(manifest.packages))throw new Error('Use a built Mosaic developer kit.');
  mkdirSync(target,{recursive:true});
  for(const pkg of manifest.packages){
    if(!/^@mosaic-base\/[a-z][a-z0-9-]*$/.test(pkg.name)||!pkg.tarball.startsWith('packages/'))throw new Error('Invalid kit package.');
    const input=kitFile(kit,pkg.tarball),bytes=readFileSync(input);
    if(createHash('sha256').update(bytes).digest('hex')!==pkg.sha256||'sha512-'+createHash('sha512').update(bytes).digest('base64')!==pkg.integrity)throw new Error('Kit integrity mismatch: '+pkg.name);
    const out=join(target,pkg.tarball);mkdirSync(dirname(out),{recursive:true});cpSync(input,out);
  }
  for(const file of ['manifest.json','LICENSE','README.md',...(manifest.thirdParty||[]).flatMap(pkg=>pkg.files)]){
    const input=kitFile(kit,file),out=join(target,file);mkdirSync(dirname(out),{recursive:true});cpSync(input,out);
  }
  return manifest;
}
export function prepareApplicationTarget({key,scope,out,workspaceRoot,kit}){
  if(typeof key!=='string'||!/^[a-z][a-z0-9-]{0,32}$/.test(key)||typeof scope!=='string'||!/^[a-z][a-z0-9-]{0,43}$/.test(scope))throw new Error('Use lowercase slugs: application key up to 33 characters, scope up to 44.');
  if(typeof out!=='string'||!out.trim())throw new Error('Choose a new explicit output directory.');
  const target=resolve(workspaceRoot||process.cwd(),out);
  if(workspaceRoot){
    const parts=relative(workspaceRoot,target).split(sep);
    if(parts.length!==2||parts[0]!=='packages'||!/^[a-z][a-z0-9-]*$/.test(parts[1]))throw new Error('Choose a new direct child of packages/ in this repository.');
  }else if(!kit||workspaceAncestor(dirname(target)))throw new Error('Generate outside a pnpm workspace with a built developer kit.');
  if(existsSync(target))throw new Error('Target already exists; no files were changed.');
  const temporary=join(dirname(target),'.'+basename(target)+'-'+randomUUID());mkdirSync(temporary,{recursive:true});
  return {target,temporary,prefix:'MOSAIC_'+scope.replaceAll('-','_').toUpperCase()};
}
export function createApplication({key,scope,out,templateRoot,workspaceRoot,kit}){
  const {target,temporary,prefix}=prepareApplicationTarget({key,scope,out,workspaceRoot,kit}),capability=scope+'.records';
  try{
    for(const file of applicationSourceFiles)cpSync(join(templateRoot,file),join(temporary,file),{recursive:true});
    let server=readFileSync(join(temporary,'server.mjs'),'utf8').replaceAll('MOSAIC_NOTES_',prefix+'_').replace('|| "mosaic-notes"','|| '+JSON.stringify(key)).replace('|| "notes"','|| '+JSON.stringify(scope)).replace('process.env.PORT || 8186','process.env.PORT || 0');
    let pkg=readJson(join(templateRoot,'package.json'));pkg.name='@mosaic-base/'+(workspaceRoot?basename(target):key);
    if(kit){
      const manifest=copyKitDependencies(kit,join(temporary,'vendor/mosaic')),versions=new Map(manifest.packages.map(pkg=>[pkg.name,pkg.version]));
      const installation=kitInstallConfiguration(manifest,'./vendor/mosaic/');
      pkg.dependencies=Object.fromEntries(Object.keys(pkg.dependencies).map(name=>{if(!versions.has(name))throw new Error('Missing kit dependency: '+name);return [name,installation.dependencies[name]];}));
      pkg.devDependencies={webpack:manifest.toolchain.webpack,typescript:manifest.toolchain.typescript,'@types/node':manifest.toolchain['@types/node']};pkg.packageManager='pnpm@'+manifest.toolchain.pnpm;
      pkg.pnpm={overrides:installation.overrides};
      pkg.scripts={build:'node sdk/build.mjs && node build.mjs',start:'node server.mjs',test:'node --test tests/*.test.mjs',typecheck:'tsc --noEmit --strict --skipLibCheck false --module NodeNext --moduleResolution NodeNext --target ES2022 --lib ES2022,DOM tests/consumer.ts','pack:sdk':'pnpm --dir sdk pack --pack-destination ../artifacts'};delete pkg.types;
      mkdirSync(join(temporary,'sdk/src'),{recursive:true});
      writeFileSync(join(temporary,'sdk/src/index.mjs'),readFileSync(join(temporary,'sdk.mjs'),'utf8').replaceAll('notes.personal',capability));
      const types=readFileSync(join(temporary,'contracts.d.ts'),'utf8').replaceAll('notes.personal',capability).replaceAll('PersonalNotesSdk','RecordsSdk').replaceAll('PersonalNote','RecordItem');
      writeFileSync(join(temporary,'sdk/src/index.d.ts'),types+"\nimport type { FactoryContext } from '@mosaic-base/shell';\nexport declare function createSdk(context: FactoryContext): RecordsSdk;\n");
      const sdk={name:'@mosaic-base/'+key+'-sdk',version:'0.1.0',private:true,type:'module',license:'MIT',main:'dist/index.mjs',types:'dist/index.d.ts',files:['dist'],exports:{'.':{types:'./dist/index.d.ts',import:'./dist/index.mjs'},'./package.json':'./package.json'},peerDependencies:{'@mosaic-base/shell':versions.get('@mosaic-base/shell')},scripts:{build:'node build.mjs'},mosaic:{capability,federationName:'mosaic_'+key.replaceAll('-','_')+'_records'}};
      writeFileSync(join(temporary,'sdk/package.json'),JSON.stringify(sdk,null,2)+'\n');cpSync(kitFile(kit,'LICENSE'),join(temporary,'sdk/LICENSE'));
      writeFileSync(join(temporary,'sdk/README.md'),`# ${sdk.name}\n\nIndependent business SDK for ${capability}. Build in this application, then pack and install the tarball in another project. Its declarations augment Shell; runtime consumers select its browser/Node MF through the application mapping. Configure the host capability scope explicitly.\n`);
      for(const [source,target]of [['app-build.mjs','build.mjs'],['sdk-build.mjs','sdk/build.mjs'],['assets.mjs','assets.mjs']])cpSync(kitFile(kit,'tools/records/'+source),join(temporary,target));
      rmSync(join(temporary,'sdk.mjs'));rmSync(join(temporary,'contracts.d.ts'));
      for(const file of ['browser.mjs','runtime.mjs','views.mjs']){
        const path=join(temporary,file);writeFileSync(path,readFileSync(path,'utf8').replaceAll('notes.personal',capability).replaceAll('/assets/notes.js','/assets/app.js'));
      }
      const consumer=join(temporary,'tests/consumer.ts');
      writeFileSync(consumer,readFileSync(consumer,'utf8').replaceAll('../contracts.d.ts','../sdk/dist/index.d.ts').replaceAll('notes.personal',capability));
      server=server.replace('import { readAsset }','import { readAsset, readNodeAsset }').replaceAll(':notes:',':records:').replace('        notes: {','        records: {').replace('name: "Mosaic Notes"','name: '+JSON.stringify(key)).replace('./data/notes.sqlite','./data/'+scope+'.sqlite').replace('sdk.load("notes", locale)','sdk.load('+JSON.stringify(scope)+', locale)');
      server=server.replace('        const managing =',`        if (req.method === "GET" && path.startsWith("/_mosaic/mf/node/")) {
            if (req.headers.origin || req.headers["x-optimus-gateway-context"] || req.headers["x-optimus-gateway-signature"]) return json(res, 404, {error:"Private artifact path."});
            const asset = await readNodeAsset(path); if (!asset) return json(res,404,{error:"Artifact not found."});
            res.writeHead(200,{"Content-Type":asset.type,"Cache-Control":"no-store"}); return res.end(asset.body);
        }
        const managing =`);
      writeFileSync(join(temporary,'.npmrc'),'registry=https://registry.npmjs.org/\nstrict-peer-dependencies=false\n');
      writeFileSync(join(temporary,'.dockerignore'),'node_modules\ndata\nartifacts\n.env*\n**/.env*\n.git\n*.log\n');
      const image=manifest.toolchain.containerNodeImage;
      if(typeof image!=='string'||!/^node:22\.\d+\.\d+-alpine$/.test(image))throw new Error('Kit must declare its validated Node22 container image.');
      writeFileSync(join(temporary,'Dockerfile'),`FROM ${image} AS build\nRUN npm install -g pnpm@${manifest.toolchain.pnpm}\nWORKDIR /app\nCOPY . .\nRUN pnpm install --frozen-lockfile --ignore-scripts && pnpm build && CI=true pnpm install --prod --frozen-lockfile --offline --ignore-scripts\nFROM ${image}\nWORKDIR /app\nRUN mkdir -p /data && chown node:node /data /app\nCOPY --from=build --chown=node:node /app ./\nENV NODE_ENV=production PORT=8186 ${prefix}_LISTEN_HOST=0.0.0.0 ${prefix}_DATABASE_PATH=/data/business.sqlite\nUSER node\nEXPOSE 8186\nHEALTHCHECK --interval=10s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8186/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"\nCMD ["node","server.mjs"]\n`);
      cpSync(kitFile(kit,'LICENSE'),join(temporary,'LICENSE'));
    }
    writeFileSync(join(temporary,'server.mjs'),server);writeFileSync(join(temporary,'package.json'),JSON.stringify(pkg,null,2)+'\n');
    const primary={key,name:key,baseUrl:'http://127.0.0.1:REPLACE_PORT',scope,entryType:'zone',pathPattern:'/'+scope+'/*',enabled:true,healthPath:'/health',trustLevel:'third-party',grants:['auth:introspect','shell-config:read'],gatewayTargets:{page:{serviceKey:key,basePath:''},publicApi:{serviceKey:key,basePath:'/public'},internal:{serviceKey:key,basePath:''}}};
    const admin={key:key+'-admin',name:key+' administration',baseUrl:'http://127.0.0.1:REPLACE_PORT/manage',scope:scope+'-admin',entryType:'embed',embedUrl:'http://127.0.0.1:REPLACE_PORT/manage/',menuTitle:key,permCode:key+':'+(kit?'records':'notes')+':read',enabled:true,healthPath:'/health',trustLevel:'third-party',grants:[],gatewayTargets:{admin:{serviceKey:key,basePath:'/manage'}}};
    writeFileSync(join(temporary,'registration.json'),JSON.stringify({primary,admin},null,2)+'\n');
    writeFileSync(join(temporary,'mosaic-app.json'),JSON.stringify({key,scope,envPrefix:prefix,...(kit?{capability,sdkPackage:'@mosaic-base/'+key+'-sdk',privateNodeAssets:'/_mosaic/mf/node/'}:{})},null,2)+'\n');
    writeFileSync(join(temporary,'README.md'),kit?`# ${key}\n\nStandalone business application generated from Mosaic Base. The included publication/private-record model is a starting example: implement your business spec, own tables and migrations.\n\nUse Node22 and pnpm${pkg.packageManager.split('@').at(-1)}. Run pnpm install, pnpm test, pnpm build, pnpm typecheck, then pnpm pack:sdk. Install the generated .tgz printed by pnpm from artifacts/ into another consumer and import its types; runtime uses the ${capability} MF. All platform packages resolve from vendor/mosaic and are local artifacts, not public npm releases.\n\nConfigure ${prefix}_API_URL, ${prefix}_SERVICE_KEY (${key}), ${prefix}_SCOPE (${scope}), ${prefix}_IDENTITY_SECRET_FILE (this service's dedicated secret), ${prefix}_DATABASE_PATH, ${prefix}_AUTH_REALM and PORT through your protected environment. No credentials were generated or registered.\n\nReview registration.json, replace its address placeholder with the actual private backend address and register both page and administration entries. Select browser/Node Shell, HTTP, Auth, site, translations and ${capability} modules for this application; browser manifests use /${scope}/mf/{shell,auth,content,records}/mf-manifest.json. Node manifests use the backend private /_mosaic/mf/node/{shell,auth,content,records}/mf-manifest.json path. Both targets export ./sdk for domain capabilities; Shell exports ./runtime and HTTP ./http. Bind the application owner to ${key} and explicitly grant shell-config:read and auth:introspect.\n\nRun docker build after generating pnpm-lock.yaml. Keep the raw service port private, mount /data and the dedicated identity file, and connect the backend on the platform's private network. Public pages/API and opaque administration go through their registered Gateway targets; they cannot fetch private Node assets. ${prefix}_LISTEN_HOST is set to 0.0.0.0 in the container.\n`:`# ${key}\n\nWorkspace business starting point. Install/build from the repository root, configure ${prefix}_API_URL, ${prefix}_IDENTITY_SECRET or its FILE variant, ${prefix}_DATABASE_PATH and PORT with your protected environment editor. Review registration.json before authorized registration. Source model and capability setup: [reference application](../../examples/mosaic-notes/README.md). The application owns its data and migrations.\n`);
    if(existsSync(target))throw new Error('Target appeared while preparing; no existing files were changed.');renameSync(temporary,target);
    return {path:target,key,scope,envPrefix:prefix,package:pkg.name,...(kit?{capability,sdkPackage:'@mosaic-base/'+key+'-sdk'}:{})};
  }catch(error){rmSync(temporary,{recursive:true,force:true});throw error;}
}
