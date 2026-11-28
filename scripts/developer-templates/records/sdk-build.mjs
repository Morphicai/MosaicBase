import { cpSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root=import.meta.dirname;
mkdirSync(resolve(root,'dist'),{recursive:true});
for(const file of ['index.mjs','index.d.ts'])cpSync(resolve(root,'src',file),resolve(root,'dist',file));
console.log('Prepared the SDK factory and types for package consumers.');
