import { cp, mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '../../..');
const target = resolve(import.meta.dirname, '../public/mf');
await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
for (const [name, source] of [['shell', 'shell'], ['i18n', 'client-sdk'], ['auth', 'auth-sdk']])
  await cp(resolve(root, 'packages', source, 'dist/mf/browser'), resolve(target, name), { recursive: true });
await cp(resolve(import.meta.dirname, '../dist/mf/browser'), resolve(target, 'custom'), { recursive: true });
console.log('Copied browser-only MF assets; Node artifacts remain outside public/');
