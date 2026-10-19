import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const require=createRequire(import.meta.url),root=import.meta.dirname,pkg=JSON.parse(readFileSync(resolve(root,'package.json'),'utf8'));
mkdirSync(resolve(root,'dist'),{recursive:true});
for(const file of ['index.mjs','index.d.ts'])cpSync(resolve(root,'src',file),resolve(root,'dist',file));
const shell=dirname(require.resolve('@mosaic-base/shell/package.json'));
const {buildFederation}=await import(pathToFileURL(resolve(shell,'scripts/build-mf.mjs')));
await buildFederation({root,name:pkg.mosaic.federationName,exposes:{'./sdk':'./dist/index.mjs'}});
console.log('Built independent SDK package and browser/Node MF distributions.');
