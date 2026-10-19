import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from './tools/app-generator.mjs';
const kit=dirname(fileURLToPath(import.meta.url)),args=process.argv.slice(2),options={};
for(let i=0;i<args.length;i+=2){if(!['--key','--scope','--out'].includes(args[i])||!args[i+1]||options[args[i].slice(2)])throw new Error('Usage: node create-app.mjs --key my-app --scope app --out NEW_EXTERNAL_DIRECTORY');options[args[i].slice(2)]=args[i+1];}
console.log(JSON.stringify(createApplication({...options,kit,templateRoot:resolve(kit,'templates/records')})));
