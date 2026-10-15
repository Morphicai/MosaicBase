import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const license = readFileSync(join(root, 'LICENSE'), 'utf8');
if (!license.startsWith('MIT License\n') || !license.includes('Copyright (c) 2026 Morphix'))
  throw Error('Root license must identify MIT and Morphix');
const directories = ['.', ...['packages', 'examples'].flatMap(parent =>
  readdirSync(join(root, parent), { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => `${parent}/${entry.name}`))];
let packages = 0, distributable = 0;
for (const directory of directories) {
  let pkg;
  try { pkg = JSON.parse(readFileSync(join(root, directory, 'package.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') continue; throw error; }
  packages++;
  if (pkg.license !== 'MIT') throw Error(`${directory}: owned package must declare MIT`);
  if (pkg.private) continue;
  distributable++;
  const target = join(root, directory, 'LICENSE');
  if (process.argv.includes('--write')) writeFileSync(target, license);
  if (readFileSync(target, 'utf8') !== license) throw Error(`${directory}: distributed license differs from root`);
}
console.log(JSON.stringify({ ok: true, packages, distributable }));
