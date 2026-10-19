import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { buildDeveloperKit } from './lib/developer-kit.mjs';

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
    assert.equal(manifest.buildPerformed, true); assert.equal(manifest.packages.length, 9);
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
  const dependencies = Object.fromEntries(manifest.packages.map(pkg => [pkg.name, pkg.version]));
  Object.assign(dependencies, {react:manifest.toolchain.react,'react-dom':manifest.toolchain['react-dom']});
  const devDependencies = Object.fromEntries(['typescript', 'webpack', '@types/node', '@types/react', '@types/react-dom'].map(name => [name,manifest.toolchain[name]]));
  const overrides = Object.fromEntries(manifest.packages.map(pkg => [pkg.name, 'file:./vendor/mosaic/' + pkg.tarball]));
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({name:'mosaic-external-kit-check',private:true,type:'module',dependencies,devDependencies,pnpm:{overrides}},null,2)+'\n');
  const npmrc = join(consumer, '.npmrc');writeFileSync(npmrc, 'registry=https://registry.npmjs.org/\nstrict-peer-dependencies=false\n');
  const installerLog = execFileSync(pnpm, ['install', '--ignore-scripts'], {cwd:consumer,env:{...environment,CI:'true',NPM_CONFIG_USERCONFIG:npmrc},encoding:'utf8'});
  writeFileSync(join(artifacts,'install.log'),installerLog);
  check('a real independent directory installs every internal dependency from copied tarballs and creates its own lock',()=>{
    assert(!consumer.startsWith(repository+'/'));assert(existsSync(join(consumer,'pnpm-lock.yaml')));
    for(const pkg of manifest.packages){
      const installed=realpathSync(join(consumer,'node_modules',pkg.name));
      assert(installed.startsWith(consumer+'/'));assert(!installed.startsWith(repository+'/'));
      assert.equal(JSON.parse(readFileSync(join(installed,'package.json'))).version,pkg.version);
    }
    const lock=readFileSync(join(consumer,'pnpm-lock.yaml'),'utf8');assert(!lock.includes('workspace:'));assert(!lock.includes(repository));
  });
  writeFileSync(join(consumer,'smoke.ts'), `
import { startShell, createModuleLoader } from '@mosaic-base/shell/bootstrap';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
import type { Shell, FactoryContext } from '@mosaic-base/shell';
import type { I18nSDK, ArticleSDK } from '@mosaic-base/client-sdk';
import type { AuthClient } from '@mosaic-base/auth-sdk';
import type { AuthPanelProps } from '@mosaic-base/auth-ui';
import type { EmbedContext } from '@mosaic-base/admin-embed';
import { OptimusServerSdk } from '@mosaic-base/server-sdk';
export type Contracts = [Shell, FactoryContext, I18nSDK, ArticleSDK, AuthClient, AuthPanelProps, EmbedContext];
export const bootstrap = startShell;
export const browserLoader = createModuleLoader;
export const nodeLoader = createNodeModuleLoader;
export const serverSdk = OptimusServerSdk;
`);
  const types = execFileSync(pnpm,['exec','tsc','--noEmit','--strict','--skipLibCheck','false','--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext','--lib','ES2022,DOM','smoke.ts'],{cwd:consumer,env:{...environment,NPM_CONFIG_USERCONFIG:npmrc},encoding:'utf8'});
  writeFileSync(join(artifacts,'types.log'),types);
  check('the independent consumer compiles actual SDK, React and Node bootstrap declarations without skipping library checks',()=>{});
  const runtime = execFileSync(process.execPath,['--input-type=module','-e',"const a=await import('@mosaic-base/shell/bootstrap');const b=await import('@mosaic-base/shell/node');const c=await import('@mosaic-base/server-sdk');if(typeof a.startShell!=='function'||typeof b.createNodeModuleLoader!=='function'||typeof c.OptimusServerSdk!=='function')throw Error('Missing runtime entry');console.log('SDK runtime entries resolved');"],{cwd:consumer,env:environment,encoding:'utf8'});
  writeFileSync(join(artifacts,'runtime.log'),runtime);
  check('native Node resolves bootstrap glue and server SDK from the independent install',()=>{});
  writeFileSync(join(artifacts,'verification.json'),JSON.stringify({checks,sourceCommit:manifest.sourceCommit,packages:manifest.packages.map(({name,version,sha256,integrity})=>({name,version,sha256,integrity})),toolchain:manifest.toolchain,scope:'Standalone artifact installation/types/native entrypoints only; application generation, remote execution and container business acceptance remain separate.'},null,2)+'\n');
  console.log(JSON.stringify({passed:true,checks:checks.length,artifacts}));
} catch(error) {
  console.log(JSON.stringify({passed:false,checks,artifacts}));
  // Only owned build/install diagnostics, never user configuration or process credentials.
  if(error.stdout)writeFileSync(join(artifacts,'failure.log'),error.stdout.toString());
  throw error;
} finally {
  if(process.argv.includes('--clean'))rmSync(artifacts,{recursive:true,force:true});
}
