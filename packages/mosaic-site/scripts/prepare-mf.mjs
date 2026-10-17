import { cp, mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
const output = resolve(import.meta.dirname, '../public/mf');
await rm(output, { recursive: true, force: true }); await mkdir(output, { recursive: true });
for (const [name, pkg] of [['shell', 'shell'], ['content', 'client-sdk'], ['auth', 'auth-sdk']])
  await cp(resolve(import.meta.dirname, '../../', pkg, 'dist/mf/browser'), resolve(output, name), { recursive: true });
console.log('Reference application includes browser MF only');
