#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export function checkPackageNames(root) {
  const files = [...new Set(execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean))];
  const manifests = new Map(), names = new Map(), issues = [];
  let unnamedMetadata = 0;
  const owned = files.filter(file => file === 'package.json' || /^(packages|examples)\/.+\/package\.json$/.test(file));
  for (const file of owned) {
    const path = resolve(root, file);
    if (!existsSync(path)) continue;
    const pkg = JSON.parse(readFileSync(path, 'utf8'));
    if (!pkg.name && Object.keys(pkg).every(key => key === 'type') && pkg.type === 'module') { unnamedMetadata++; continue; }
    if (typeof pkg.name !== 'string' || (file === 'package.json' ? pkg.name !== 'mosaic-base' : !/^@mosaic-base\/[a-z0-9][a-z0-9._-]*$/.test(pkg.name)))
      issues.push(`${file}: expected ${file === 'package.json' ? 'mosaic-base' : '@mosaic-base/*'} package name`);
    if (names.has(pkg.name)) issues.push(`${file}: duplicate package name also in ${names.get(pkg.name)}`);
    names.set(pkg.name, file);
    manifests.set(path, { file, pkg });
  }
  for (const [path, { file, pkg }] of manifests) {
    for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [name, version] of Object.entries(pkg[section] || {})) {
        if (name.startsWith('@optimus/')) issues.push(`${file}: legacy dependency scope in ${section}`);
        if (version.startsWith('workspace:') && !names.has(name)) issues.push(`${file}: workspace dependency ${name} has no matching owned manifest`);
        if (version.startsWith('file:') && !version.endsWith('.tgz')) {
          const target = resolve(dirname(path), version.slice(5), 'package.json');
          if (!existsSync(target) || JSON.parse(readFileSync(target, 'utf8')).name !== name)
            issues.push(`${file}: file dependency ${name} does not match target package name`);
        }
      }
    }
    const lockPath = resolve(dirname(path), 'package-lock.json');
    if (existsSync(lockPath)) {
      const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
      if (lock.name !== pkg.name || lock.packages?.['']?.name !== pkg.name) issues.push(`${file}: npm lockfile root name does not match manifest`);
    }
  }
  for (const file of files.filter(file => file === 'pnpm-lock.yaml' || /^(packages|examples)\/.+\/package-lock\.json$/.test(file))) {
    const path = resolve(root, file);
    if (existsSync(path) && readFileSync(path, 'utf8').includes('@optimus/')) issues.push(`${file}: legacy package scope remains in lockfile`);
  }
  return { ok: issues.length === 0, packages: manifests.size, unnamedMetadata, issues };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkPackageNames(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
  if (!result.ok) { result.issues.forEach(issue => console.error(issue)); process.exitCode = 1; }
  else { const { issues, ...summary } = result; console.log(JSON.stringify(summary)); }
}
