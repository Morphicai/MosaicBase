import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConsumer } from './tools/consumer-generator.mjs';
const args=process.argv.slice(2),options={};
for(let i=0;i<args.length;i+=2){if(!['--key','--scope','--out','--sdk','--business-scope'].includes(args[i])||!args[i+1])throw new Error('Usage: node create-consumer.mjs --key reader --scope reader --sdk BUSINESS_SDK_TGZ --business-scope journal --out NEW_DIRECTORY');const name=args[i]==='--business-scope'?'businessScope':args[i].slice(2);if(options[name])throw new Error('Repeated option');options[name]=args[i+1];}
console.log(JSON.stringify(createConsumer({...options,kit:dirname(fileURLToPath(import.meta.url))})));
