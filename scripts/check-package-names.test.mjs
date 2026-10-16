import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkPackageNames } from './check-package-names.mjs';

function fixture(files, verify) {
  const root = mkdtempSync(join(tmpdir(), 'mosaic-names-'));
  try {
    execFileSync('git', ['init', '--quiet', root]);
    const sources = { 'package.json': { name: 'mosaic-base', private: true }, ...files };
    for (const [name, value] of Object.entries(sources)) {
      const path = join(root, name); mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
    }
    verify(checkPackageNames(root));
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('root, workspace and nested app names share one namespace; module metadata stays unnamed', () => {
  fixture({
    'packages/core/package.json': { name: '@mosaic-base/core', dependencies: { '@mosaic-base/permission': 'workspace:*' } },
    'packages/permission/package.json': { name: '@mosaic-base/permission' },
    'packages/core/admin-app/package.json': { name: '@mosaic-base/core-admin', dependencies: { '@mosaic-base/permission': 'file:../../permission' } },
    'packages/core/e2e/package.json': { type: 'module' },
  }, result => { assert.equal(result.ok, true); assert.equal(result.packages, 4); assert.equal(result.unnamedMetadata, 1); });
});

test('wrong root, legacy scope and duplicate names are rejected', () => {
  fixture({
    'package.json': { name: 'old-root' },
    'packages/a/package.json': { name: '@optimus/a' },
    'packages/b/package.json': { name: '@mosaic-base/same' },
    'packages/c/package.json': { name: '@mosaic-base/same' },
  }, result => { assert.equal(result.ok, false); assert.equal(result.issues.length, 3); });
});

test('old dependency keys and dangling workspace dependencies fail', () => {
  fixture({ 'packages/a/package.json': { name: '@mosaic-base/a', dependencies: { '@optimus/a': '1.0.0', '@mosaic-base/missing': 'workspace:*' } } }, result => {
    assert.equal(result.issues.length, 2);
    assert(result.issues.some(issue => issue.includes('no matching owned manifest')));
  });
});

test('nested file dependencies must match the actual renamed package', () => {
  fixture({
    'packages/permission/package.json': { name: '@mosaic-base/permission' },
    'packages/a/admin-app/package.json': { name: '@mosaic-base/a-admin', dependencies: { '@mosaic-base/other': 'file:../../permission' } },
  }, result => assert(result.issues.some(issue => issue.includes('does not match target package name'))));
});

test('pnpm and npm locks cannot retain old package identities', () => {
  fixture({
    'pnpm-lock.yaml': "importers:\n  '@optimus/a': {}\n",
    'packages/a/package.json': { name: '@mosaic-base/a' },
    'packages/a/package-lock.json': { name: '@optimus/a', packages: { '': { name: '@optimus/a' } } },
  }, result => { assert.equal(result.ok, false); assert.equal(result.issues.length, 3); });
});
