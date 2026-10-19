import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDeveloperKit, kitRootPackages, planDeveloperKit } from './lib/developer-kit.mjs';

function fixture() {
  const root=mkdtempSync(join(tmpdir(),'mosaic-kit-contract-'));
  mkdirSync(join(root,'examples'));
  writeFileSync(join(root,'LICENSE'),'Owned test license');
  const manifests=new Map();
  for(const name of kitRootPackages){
    const directory=join(root,'packages',name.split('/').at(-1));mkdirSync(join(directory,'dist'),{recursive:true});
    writeFileSync(join(directory,'dist/index.js'),'module.exports = {};');writeFileSync(join(directory,'dist/index.d.ts'),'export {};');
    const pkg={name,version:'0.1.0',license:'MIT',main:'dist/index.js',types:'dist/index.d.ts',files:['dist']};
    const save=()=>writeFileSync(join(directory,'package.json'),JSON.stringify(pkg));save();manifests.set(name,{directory,pkg,save});
  }
  return {root,manifests,close:()=>rmSync(root,{recursive:true,force:true})};
}
test('the declared SDK closure includes peer edges in dependency order and rejects unsupplied workspace references',()=>{
  const f=fixture();try{
    const auth=f.manifests.get('@mosaic-base/auth-sdk');auth.pkg.peerDependencies={'@mosaic-base/shell':'workspace:*'};auth.save();
    const names=planDeveloperKit(f.root).map(row=>row.pkg.name);assert(names.indexOf('@mosaic-base/shell')<names.indexOf('@mosaic-base/auth-sdk'));
    auth.pkg.dependencies={'@mosaic-base/missing':'workspace:*'};auth.save();assert.throws(()=>planDeveloperKit(f.root),/Missing internal package/);
  }finally{f.close();}
});
test('cyclic runtime/peer declarations produce an actionable error instead of an incomplete kit',()=>{
  const f=fixture();try{
    const shell=f.manifests.get('@mosaic-base/shell'),auth=f.manifests.get('@mosaic-base/auth-sdk');
    shell.pkg.dependencies={[auth.pkg.name]:'workspace:*'};shell.save();auth.pkg.peerDependencies={[shell.pkg.name]:'workspace:*'};auth.save();
    assert.throws(()=>planDeveloperKit(f.root),/Circular developer-kit dependency/);
  }finally{f.close();}
});
test('existing output is never replaced and symlinked private content cannot enter a tarball',()=>{
  const f=fixture();try{
    const out=join(f.root,'existing');mkdirSync(out);writeFileSync(join(out,'owned'),'keep');
    assert.throws(()=>buildDeveloperKit({out,repository:f.root,build:false}),/existing files are never replaced/);assert.equal(readFileSync(join(out,'owned'),'utf8'),'keep');
    const shell=f.manifests.get('@mosaic-base/shell');writeFileSync(join(f.root,'private-fixture'),'SYNTHETIC_SECRET_MUST_NOT_SHIP');
    symlinkSync(join(f.root,'private-fixture'),join(shell.directory,'dist/private.js'));
    assert.throws(()=>buildDeveloperKit({out:join(f.root,'new-kit'),repository:f.root,build:false}),/must not contain symlinks/);
  }finally{f.close();}
});
test('an undeclared internal declaration import is rejected before producing an uninstallable package',()=>{
  const f=fixture();try{
    const shell=f.manifests.get('@mosaic-base/shell');writeFileSync(join(shell.directory,'dist/index.d.ts'),"export type { Missing } from '@mosaic-base/undeclared';");
    assert.throws(()=>buildDeveloperKit({out:join(f.root,'new-kit'),repository:f.root,build:false}),/Undeclared internal import/);
  }finally{f.close();}
});
