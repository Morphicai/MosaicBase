import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyKitDependencies, kitInstallConfiguration, prepareApplicationTarget } from './app-generator.mjs';

export function createConsumer({key,scope,out,kit,sdk,businessScope}){
  if(typeof businessScope!=='string'||!/^[a-z][a-z0-9-]{0,43}$/.test(businessScope)||typeof sdk!=='string')throw new Error('Choose the business SDK tarball and registered business scope.');
  const packageFile=resolve(sdk),bytes=readFileSync(packageFile);
  if(bytes.length>64*1024*1024)throw new Error('Business SDK tarball exceeds 64MiB.');
  const published=JSON.parse(execFileSync('tar',['-xOf',packageFile,'package/package.json'],{encoding:'utf8',maxBuffer:1024*1024}));
  if(!/^@mosaic-base\/[a-z][a-z0-9-]*$/.test(published.name)||!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(published.version)||!/^([a-z][a-zA-Z0-9_.-]{0,99})$/.test(published.mosaic?.capability))throw new Error('Use a Mosaic business SDK with its actual name/version/capability declaration.');
  const {target,temporary,prefix}=prepareApplicationTarget({key,scope,out,kit});
  try{
    const manifest=copyKitDependencies(kit,join(temporary,'vendor/mosaic'));
    const source=join(kit,'templates/consumer');
    const replacements={'__MOSAIC_KEY__':key,'__MOSAIC_SCOPE__':scope,'__MOSAIC_PREFIX__':prefix,'__MOSAIC_CAPABILITY__':published.mosaic.capability,'__MOSAIC_SDK_PACKAGE__':published.name,'__MOSAIC_BUSINESS_SCOPE__':businessScope};
    function copy(directory,output){
      mkdirSync(output,{recursive:true});
      for(const item of readdirSync(directory,{withFileTypes:true})){
        const input=join(directory,item.name),file=join(output,item.name);
        if(item.isDirectory())copy(input,file);
        else if(item.isFile()){let text=readFileSync(input,'utf8');for(const [key,value]of Object.entries(replacements))text=text.replaceAll(key,value);writeFileSync(file,text);}
      }
    }
    copy(source,temporary);cpSync(packageFile,join(temporary,'vendor/business-sdk.tgz'));
    const installation=kitInstallConfiguration(manifest,'./vendor/mosaic/');
    if(manifest.packages.some(pkg=>pkg.name===published.name))throw new Error('Business SDK must have its own package name.');
    const dependencies=Object.fromEntries(['@mosaic-base/shell','@mosaic-base/server-sdk','@mosaic-base/auth-sdk'].map(name=>[name,installation.dependencies[name]]));
    Object.assign(dependencies,{[published.name]:'file:./vendor/business-sdk.tgz',next:manifest.toolchain.next,react:manifest.toolchain.react,'react-dom':manifest.toolchain['react-dom'],'@module-federation/enhanced':'2.9.2','@module-federation/node':'2.7.52'});
    const devDependencies=Object.fromEntries(['webpack','@types/node','@types/react','@types/react-dom'].map(name=>[name,manifest.toolchain[name]]));
    devDependencies.typescript=manifest.toolchain.consumerTypescript;
    const overrides=installation.overrides;
    writeFileSync(join(temporary,'package.json'),JSON.stringify({name:'@mosaic-base/'+key,private:true,version:'0.1.0',type:'module',license:'MIT',packageManager:'pnpm@'+manifest.toolchain.pnpm,scripts:{build:'next build --webpack',start:'node server.mjs',typecheck:'tsc --noEmit'},dependencies,devDependencies,pnpm:{overrides}},null,2)+'\n');
    writeFileSync(join(temporary,'next.config.mjs'),`export default {basePath:${JSON.stringify('/'+scope)},serverExternalPackages:['@mosaic-base/shell','@mosaic-base/server-sdk','@module-federation/enhanced','@module-federation/node']};\n`);
    writeFileSync(join(temporary,'tsconfig.json'),JSON.stringify({compilerOptions:{target:'ES2022',lib:['dom','dom.iterable','esnext'],allowJs:true,checkJs:false,skipLibCheck:false,strict:true,noEmit:true,esModuleInterop:true,module:'esnext',moduleResolution:'bundler',resolveJsonModule:true,isolatedModules:true,jsx:'react-jsx',plugins:[{name:'next'}]},include:['next-env.d.ts','**/*.ts','**/*.tsx','**/*.mts','.next/types/**/*.ts'],exclude:['node_modules']},null,2)+'\n');
    writeFileSync(join(temporary,'next-env.d.ts'),'/// <reference types="next" />\n/// <reference types="next/image-types/global" />\n');
    writeFileSync(join(temporary,'.npmrc'),'registry=https://registry.npmjs.org/\nstrict-peer-dependencies=false\n');
    writeFileSync(join(temporary,'.gitignore'),'node_modules/\n.next/\n.env*\n*.log\n');writeFileSync(join(temporary,'.dockerignore'),'node_modules\n.next\n.env*\n**/.env*\n.git\n*.log\n');
    const image=manifest.toolchain.containerNodeImage;if(!/^node:22\.\d+\.\d+-alpine$/.test(image||''))throw new Error('Use the declared Node22 container image.');
    writeFileSync(join(temporary,'Dockerfile'),`FROM ${image} AS build\nRUN npm install -g pnpm@${manifest.toolchain.pnpm}\nWORKDIR /app\nCOPY . .\nRUN pnpm install --frozen-lockfile --ignore-scripts && pnpm build && CI=true pnpm install --prod --frozen-lockfile --offline --ignore-scripts\nFROM ${image}\nWORKDIR /app\nCOPY --from=build --chown=node:node /app ./\nENV NODE_ENV=production PORT=8187 ${prefix}_LISTEN_HOST=0.0.0.0\nUSER node\nEXPOSE 8187\nHEALTHCHECK --interval=10s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8187/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"\nCMD ["node","server.mjs"]\n`);
    cpSync(join(kit,'LICENSE'),join(temporary,'LICENSE'));
    writeFileSync(join(temporary,'mosaic-app.json'),JSON.stringify({key,scope,envPrefix:prefix,capability:published.mosaic.capability,businessScope,sdkPackage:published.name,sdkSha256:createHash('sha256').update(bytes).digest('hex')},null,2)+'\n');
    writeFileSync(join(temporary,'registration.json'),JSON.stringify({primary:{key,name:key,baseUrl:'http://127.0.0.1:REPLACE_PORT',scope,entryType:'zone',pathPattern:'/'+scope+'/*',enabled:true,healthPath:'/health',trustLevel:'third-party',grants:['shell-config:read'],gatewayTargets:{page:{serviceKey:key,basePath:'/'+scope},publicApi:{serviceKey:key,basePath:'/'+scope}}}},null,2)+'\n');
    writeFileSync(join(temporary,'README.md'),`# ${key}\n\nIndependent Next consumer of ${published.name}. Imports provide declarations; SSR and browser obtain ${published.mosaic.capability} from the selected MF. No default local business SDK is created.\n\nRun pnpm install, pnpm typecheck and pnpm build, then configure ${prefix}_API_URL, ${prefix}_SERVICE_KEY (${key}), ${prefix}_IDENTITY_SECRET_FILE (dedicated service secret), ${prefix}_AUTH_REALM, ${prefix}_BUSINESS_SCOPE (${businessScope}) and PORT through your protected environment. Generate pnpm-lock.yaml before docker build. The Docker image preserves production dependencies, including Node external MF runtime modules.\n\nReview registration.json and replace its address placeholder with the private backend origin. Select browser/Node Shell, HTTP, Auth and ${published.mosaic.capability} mappings for application ${key}, owned by service ${key}; grant only shell-config:read. The business MF comes from the independently deployed business application. Keep the backend port private and let Gateway expose /${scope}; login is the main site /auth entry. A fresh server request creates its own Shell/SDK with that request's identity; browser identity invalidation clears private snapshots. Missing mappings/exports show an error, and replacements require full browser reload/Node restart.\n`);
    if(existsSync(target))throw new Error('Target appeared while preparing; existing files were not changed.');renameSync(temporary,target);
    return {path:target,key,scope,envPrefix:prefix,package:'@mosaic-base/'+key,sdkPackage:published.name,capability:published.mosaic.capability};
  }catch(error){rmSync(temporary,{recursive:true,force:true});throw error;}
}
