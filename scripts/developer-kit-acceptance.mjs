import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { buildDeveloperKit, kitRootPackages } from './lib/developer-kit.mjs';
import { kitInstallConfiguration } from './lib/app-generator.mjs';

const repository = resolve(import.meta.dirname, '..'), artifacts = realpathSync(mkdtempSync(join(tmpdir(), 'mosaic-kit-acceptance-')));
const environment = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const pnpm = existsSync(join(homedir(), '.volta/bin/pnpm')) ? join(homedir(), '.volta/bin/pnpm') : 'pnpm';
environment.PATH = [dirname(process.execPath), ...(isAbsolute(pnpm) ? [dirname(pnpm)] : []), environment.PATH || ''].join(delimiter);
const checks = [];
const check = (name, action) => { action(); checks.push(name); console.log('PASS ' + name); };
console.log('KIT_ARTIFACTS ' + artifacts);
try {
  const delivery = join(artifacts, 'kit');
  buildDeveloperKit({ out: delivery });
  const manifest = JSON.parse(readFileSync(join(delivery, 'manifest.json'), 'utf8'));
  check('actual kit builds SDKs and includes complete internal local tarballs and both MF targets', () => {
    assert.equal(manifest.buildPerformed, true);
    assert.deepEqual(manifest.roots, kitRootPackages);
    assert(kitRootPackages.every(name => manifest.packages.some(pkg => pkg.name === name)));
    for (const pkg of manifest.packages) {
      const bytes = readFileSync(join(delivery, pkg.tarball));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), pkg.sha256);
      assert.equal('sha512-' + createHash('sha512').update(bytes).digest('base64'), pkg.integrity);
      const entries = execFileSync('tar', ['-tzf', join(delivery, pkg.tarball)], { encoding: 'utf8' });
      assert(entries.includes('package/LICENSE')); assert(!entries.includes('node_modules/')); assert(!entries.includes('__tests__/'));
      if (['@mosaic-base/shell', '@mosaic-base/auth-sdk', '@mosaic-base/client-sdk'].includes(pkg.name)) for (const target of ['node', 'browser']) assert(entries.includes(`dist/mf/${target}/mf-manifest.json`));
    }
  });
  const consumer = join(artifacts, 'consumer'); cpSync(delivery, join(consumer, 'vendor/mosaic'), { recursive: true });
  const installation=kitInstallConfiguration(manifest,'./vendor/mosaic/');
  const dependencies = installation.dependencies;
  Object.assign(dependencies, {react:manifest.toolchain.react,'react-dom':manifest.toolchain['react-dom']});
  const devDependencies = Object.fromEntries(['typescript', 'webpack', '@types/node', '@types/react', '@types/react-dom'].map(name => [name,manifest.toolchain[name]]));
  const overrides = installation.overrides;
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({name:'mosaic-external-kit-check',private:true,type:'module',dependencies,devDependencies,pnpm:{overrides}},null,2)+'\n');
  const npmrc = join(consumer, '.npmrc');writeFileSync(npmrc, 'registry=https://registry.npmjs.org/\nstrict-peer-dependencies=false\n');
  const installerLog = execFileSync(pnpm, ['install', '--ignore-scripts'], {cwd:consumer,env:{...environment,CI:'true',NPM_CONFIG_USERCONFIG:npmrc},encoding:'utf8'});
  writeFileSync(join(artifacts,'install.log'),installerLog);
  assert(!installerLog.includes('unmet peer'), 'Resolve actual peer requirements before delivering this toolchain.');
  check('a real independent directory installs every internal dependency from copied tarballs and creates its own lock',()=>{
    assert(!consumer.startsWith(repository+'/'));assert(existsSync(join(consumer,'pnpm-lock.yaml')));
    for(const pkg of manifest.packages){
      const installed=realpathSync(join(consumer,'node_modules',pkg.name));
      assert(installed.startsWith(consumer+'/'));assert(!installed.startsWith(repository+'/'));
      assert.equal(JSON.parse(readFileSync(join(installed,'package.json'))).version,pkg.version);
    }
    const lock=readFileSync(join(consumer,'pnpm-lock.yaml'),'utf8');assert(!lock.includes('workspace:'));assert(!lock.includes(repository));assert(!lock.includes(artifacts));
  });
  writeFileSync(join(consumer,'smoke.ts'), `
import { startShell, createModuleLoader } from '@mosaic-base/shell/bootstrap';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
import type { Shell, FactoryContext } from '@mosaic-base/shell';
import type { I18nSDK, ArticleSDK } from '@mosaic-base/client-sdk';
import type { AuthClient } from '@mosaic-base/auth-sdk';
import type { AuthPanelProps } from '@mosaic-base/auth-ui';
import type { EmbedContext } from '@mosaic-base/admin-embed';
import { TextReferenceInput, ResolvedTextView } from '@mosaic-base/site-kit/reference-input';
import { MosaicServerSdk } from '@mosaic-base/server-sdk';
import { defineApp, defineSdk } from '@mosaic-base/app-runtime';
import { createDiscoveryHandler } from '@mosaic-base/app-runtime/server';
import { buildApplication } from '@mosaic-base/app-build';
export type Contracts = [Shell, FactoryContext, I18nSDK, ArticleSDK, AuthClient, AuthPanelProps, EmbedContext];
export const bootstrap = startShell;
export const browserLoader = createModuleLoader;
export const nodeLoader = createNodeModuleLoader;
export const serverSdk = MosaicServerSdk;
export const textInput = TextReferenceInput;
export const resolvedText = ResolvedTextView;
export const middleware = createDiscoveryHandler;
export const compile = buildApplication;
export const app = defineApp({ appKey: 'notes', name: 'Notes', entries: [] });
export const sdk = defineSdk({ list(ctx: { owner: string }) { return [ctx.owner]; } });
`);
  const types = execFileSync(pnpm,['exec','tsc','--noEmit','--strict','--skipLibCheck','false','--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext','--lib','ES2022,DOM','smoke.ts'],{cwd:consumer,env:{...environment,NPM_CONFIG_USERCONFIG:npmrc},encoding:'utf8'});
  writeFileSync(join(artifacts,'types.log'),types);
  check('the independent consumer compiles actual SDK, React and Node bootstrap declarations without skipping library checks',()=>{});
  const runtime = execFileSync(process.execPath, ['--input-type=module', '-e', `
import assert from 'node:assert/strict';
import { startShell } from '@mosaic-base/shell/bootstrap';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
import { MosaicServerSdk } from '@mosaic-base/server-sdk';
import { TextReferenceInput, ResolvedTextView } from '@mosaic-base/site-kit/reference-input';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
for (const entry of [startShell, createNodeModuleLoader, MosaicServerSdk, TextReferenceInput]) {
  assert.equal(typeof entry, 'function');
}
const html = renderToString(createElement(ResolvedTextView, { value: { text: '<登录>', locale: 'zh-CN' } }));
assert.equal(html, '<bdi lang="zh-CN">&lt;登录&gt;</bdi>');
`], { cwd: consumer, env: environment, encoding: 'utf8' });
  writeFileSync(join(artifacts,'runtime.log'),runtime);
  check('native Node resolves bootstrap glue and server SDK from the independent install',()=>{});
  const application=join(artifacts,'journal');
  const generate=[join(delivery,'create-app.mjs'),'--key','external-journal','--scope','journal','--out',application];
  execFileSync(process.execPath,generate,{env:environment,encoding:'utf8'});
  check('the distributed CLI generates an independent business application and separate SDK with no workspace references',()=>{
    const pkg=JSON.parse(readFileSync(join(application,'package.json'),'utf8'));
    assert.equal(pkg.name,'@mosaic-base/external-journal');assert(!JSON.stringify(pkg).includes('workspace:'));
    const sdk=JSON.parse(readFileSync(join(application,'sdk/package.json'),'utf8'));assert.equal(sdk.mosaic.capability,'app.external-journal.records');
    assert(existsSync(join(application,'Dockerfile')));assert(!existsSync(join(application,'.env')));
    assert.throws(()=>execFileSync(process.execPath,generate,{env:environment,stdio:'pipe'}));
    assert(existsSync(join(application,'app.mosaic.mjs')));
    for(const name of ['registration.json','mosaic-app.json'])assert(!existsSync(join(application,name)));
    const bad=[...generate];bad[bad.indexOf('external-journal')]='INVALID';assert.throws(()=>execFileSync(process.execPath,bad,{env:environment,stdio:'pipe'}));
  });
  const applicationNpmrc=join(application,'.npmrc'),appEnv={...environment,CI:'true',NPM_CONFIG_USERCONFIG:applicationNpmrc};
  const installed=execFileSync(pnpm,['install','--ignore-scripts'],{cwd:application,env:appEnv,encoding:'utf8'});writeFileSync(join(artifacts,'application-install.log'),installed);assert(!installed.includes('unmet peer'));
  for(const task of ['test','build','typecheck','pack:sdk']){
    const log=execFileSync(pnpm,['run',task],{cwd:application,env:appEnv,encoding:'utf8'});writeFileSync(join(artifacts,'application-'+task.replace(':','-')+'.log'),log);
  }
  check('the generated app independently installs, tests its own SQLite model, builds browser/Node MF and checks/produces SDK declarations',()=>{
    const sdk=JSON.parse(readFileSync(join(application,'sdk/package.json')));
    assert(!readFileSync(join(application,'pnpm-lock.yaml'),'utf8').includes('workspace:'));
    const output=join(application,'dist/mosaic');
    const declaration=JSON.parse(readFileSync(join(output,'.well-known/mosaic-manifest')));
    assert.equal(declaration.manifestVersion,2);
    assert.equal(declaration.entries.length,3);
    const release=JSON.parse(readFileSync(join(output,declaration.mfReleases[0])));
    for(const target of ['node','browser'])assert(release.targets[target].files['mf-manifest.json']);
    for(const name of Object.keys(JSON.parse(readFileSync(join(application,'package.json'))).dependencies))assert(realpathSync(join(application,'node_modules',name)).startsWith(application+'/'));
    assert.equal(typeof sdk.exports['.'].types,'string');
  });
  const sdkTarballs=readdirSync(join(application,'artifacts')).filter(name=>name.endsWith('.tgz'));assert.equal(sdkTarballs.length,1);
  const sdkTarball=join(application,'artifacts',sdkTarballs[0]);
  check('the business SDK tarball carries its factory, public types and license; remote assets are supplied by discovery',()=>{
    const files=execFileSync('tar',['-tzf',sdkTarball],{encoding:'utf8'});
    for(const path of ['package/dist/index.mjs','package/dist/index.d.ts','package/LICENSE'])assert(files.includes(path));
    assert(!files.includes('/dist/mf/'));
  });
  const second=join(artifacts,'reader');
  execFileSync(process.execPath,[join(delivery,'create-consumer.mjs'),'--key','external-reader','--scope','reader','--sdk',sdkTarball,'--business-scope','journal','--out',second],{env:environment,encoding:'utf8'});
  const secondEnv={...environment,CI:'true',NPM_CONFIG_USERCONFIG:join(second,'.npmrc')};
  for(const [task,args]of [['install',['install','--ignore-scripts']],['typecheck',['run','typecheck']],['build',['run','build']]]){
    const log=execFileSync(pnpm,args,{cwd:second,env:secondEnv,encoding:'utf8'});writeFileSync(join(artifacts,'consumer-'+task+'.log'),log);assert(!log.includes('unmet peer'));
  }
  check('a second independent Next project installs the business SDK tarball and builds strict SSR/client declarations without platform configuration',()=>{
    const location=realpathSync(join(second,'node_modules/@mosaic-base/external-journal-sdk'));assert(location.startsWith(second+'/'));
    assert(existsSync(join(second,'.next/BUILD_ID')));assert(!readFileSync(join(second,'pnpm-lock.yaml'),'utf8').includes('workspace:'));
    assert.equal(JSON.parse(readFileSync(join(location,'package.json'))).mosaic.capability,'app.external-journal.records');
    const declaration=JSON.parse(readFileSync(join(second,'dist/mosaic/.well-known/mosaic-manifest')));
    assert.equal(declaration.manifestVersion,2);assert.equal(declaration.mfReleases,undefined);
    for(const name of ['registration.json','mosaic-app.json','.well-known/mosaic-mf'])assert(!existsSync(join(second,name)));
  });
  writeFileSync(join(artifacts,'verification.json'),JSON.stringify({checks,sourceCommit:manifest.sourceCommit,sourceDirty:manifest.sourceDirty,packages:manifest.packages.map(({name,version,sha256,integrity})=>({name,version,sha256,integrity})),toolchain:manifest.toolchain,sdkTarballSha256:createHash('sha256').update(readFileSync(sdkTarball)).digest('hex'),scope:'Standalone artifact installation/types/native entries, distributed application generation/model/build/SDK packaging and a second Next production build; remote execution and container business acceptance remain separate.'},null,2)+'\n');
  console.log(JSON.stringify({passed:true,checks:checks.length,artifacts}));
} catch(error) {
  console.log(JSON.stringify({passed:false,checks,artifacts}));
  // Only owned build/install diagnostics, never user configuration or process credentials.
  if(error.stdout)writeFileSync(join(artifacts,'failure.log'),error.stdout.toString());
  throw error;
} finally {
  if(process.argv.includes('--clean'))rmSync(artifacts,{recursive:true,force:true});
}
