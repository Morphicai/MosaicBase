import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createApplication } from './lib/app-generator.mjs';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'mosaic-external-generator-'));
  const kit = join(root, 'kit');
  mkdirSync(join(kit, 'packages'), { recursive: true });
  cpSync(resolve(import.meta.dirname, '../examples/mosaic-notes'), join(kit, 'templates/records'), {
    recursive: true, filter: path => !/(?:^|\/)(?:node_modules|data|dist)(?:\/|$)/.test(path),
  });
  cpSync(join(import.meta.dirname, 'developer-templates/records'), join(kit, 'tools/records'), { recursive: true });
  const bytes = Buffer.from('owned artifact fixture');
  writeFileSync(join(kit, 'packages/sdk.tgz'), bytes);
  const packages = ['shell', 'server-sdk', 'permission', 'admin-embed', 'auth-sdk', 'client-sdk'].map(name => ({
    name: '@mosaic-base/' + name, version: '0.1.0', tarball: 'packages/sdk.tgz',
    sha256: createHash('sha256').update(bytes).digest('hex'),
    integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
  }));
  const manifest = { format: 1, buildPerformed: true, packages, thirdParty: [], toolchain: {
    webpack: '5.102.1', typescript: '5.8.3', '@types/node': '22.20.1', pnpm: '9.15.4', containerNodeImage: 'node:22.23.3-alpine',
  } };
  writeFileSync(join(kit, 'manifest.json'), JSON.stringify(manifest));
  for (const file of ['LICENSE', 'README.md']) writeFileSync(join(kit, file), 'Owned fixture');
  const options = { key: 'external-journal', scope: 'journal', out: join(root, 'application'), templateRoot: join(kit, 'templates/records'), kit };
  return { root, kit, manifest, options, close: () => rmSync(root, { recursive: true, force: true }) };
}

test('external generation protects existing targets and rejects invalid derived identifiers and pnpm workspace destinations', () => {
  const f = fixture();
  try {
    mkdirSync(f.options.out); writeFileSync(join(f.options.out, 'owned'), 'keep');
    assert.throws(() => createApplication(f.options), /already exists/);
    assert.equal(readFileSync(join(f.options.out, 'owned'), 'utf8'), 'keep');
    for (const input of [{ key: 'BAD' }, { key: 'a'.repeat(34) }, { scope: '../escape' }, { scope: 'a'.repeat(45) }])
      assert.throws(() => createApplication({ ...f.options, ...input, out: join(f.root, 'rejected') }), /lowercase slugs/);
    writeFileSync(join(f.root, 'pnpm-workspace.yaml'), 'packages: []\n');
    assert.throws(() => createApplication({ ...f.options, out: join(f.root, 'rejected') }), /outside a pnpm workspace/);
    assert(!existsSync(join(f.root, 'rejected')));
  } finally { f.close(); }
});

test('altered or unbuilt kit fails atomically before any external project is delivered', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.kit, 'packages/sdk.tgz'), 'altered');
    assert.throws(() => createApplication(f.options), /integrity mismatch/);
    assert(!existsSync(f.options.out));
    writeFileSync(join(f.kit, 'manifest.json'), JSON.stringify({ ...f.manifest, buildPerformed: false }));
    assert.throws(() => createApplication(f.options), /built Mosaic developer kit/);
    assert(!existsSync(f.options.out));
  } finally { f.close(); }
});
