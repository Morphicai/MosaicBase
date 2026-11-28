import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const here = import.meta.dirname;
const [kitArg, outputArg] = process.argv.slice(2);
if (!kitArg || !outputArg) throw new Error('Usage: node prepare-release.mjs <built developer kit> <new release directory>');
const kit = resolve(kitArg), output = resolve(outputArg);
const manifest = JSON.parse(readFileSync(join(kit, 'manifest.json'), 'utf8'));
const installed = JSON.parse(readFileSync(join(kit, 'install.json'), 'utf8'));
if (manifest.format !== 1 || !manifest.buildPerformed) throw new Error('Use a built Mosaic developer kit');
const browserOnly = ['@mosaic-base/auth-ui', '@mosaic-base/auth-sdk'];
const names = ['@mosaic-base/shell', '@mosaic-base/server-sdk', '@mosaic-base/permission', '@mosaic-base/admin-embed', ...browserOnly];
const packages = names.map(name => {
  const row = manifest.packages.find(entry => entry.name === name);
  if (!row?.tarball) throw new Error('Missing kit tarball for ' + name);
  const bytes = readFileSync(join(kit, row.tarball));
  if (createHash('sha256').update(bytes).digest('hex') !== row.sha256) throw new Error('Kit hash mismatch for ' + name);
  return { name, filename: row.tarball.split('/').at(-1), bytes, sha256: row.sha256 };
});
mkdirSync(output);
const vendor = join(output, 'vendor/mosaic');
mkdirSync(vendor, { recursive: true });
const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
for (const entry of packages) {
  writeFileSync(join(vendor, entry.filename), entry.bytes);
  const dependencies = browserOnly.includes(entry.name) ? pkg.devDependencies : pkg.dependencies;
  dependencies[entry.name] = 'file:vendor/mosaic/' + entry.filename;
}
pkg.pnpm = { overrides: {
  ...Object.fromEntries(Object.entries(installed.pnpm.overrides).filter(([key]) => !key.includes('@mosaic-base/'))),
  '@mosaic-base/server-sdk>@mosaic-base/permission': pkg.dependencies['@mosaic-base/permission'],
  '@mosaic-base/auth-ui>@mosaic-base/auth-sdk': pkg.devDependencies['@mosaic-base/auth-sdk'],
}};
writeFileSync(join(output, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
writeFileSync(join(vendor, 'integrity.json'), JSON.stringify(packages.map(({bytes, ...entry}) => entry), null, 2) + '\n');
for (const file of ['.dockerignore', '.gitignore', 'Dockerfile', 'mosaic.app.yaml', 'server.mjs',
  'blog-routing.mjs', 'comments-store.mjs', 'comments-admin.js', 'comments-admin.html', 'blog-auth.jsx']) copyFileSync(join(here, file), join(output, file));
copyFileSync(join(kit, 'LICENSE'), join(output, 'LICENSE'));
