import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('creates private random configuration without printing secrets or overwriting it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'morphix-docker-config-'));
  const path = join(dir, '.env.local');
  try {
    const args = ['scripts/setup-docker.mjs', '--output', path];
    const first = spawnSync(process.execPath, args, { encoding: 'utf8' });
    assert.equal(first.status, 0);
    const before = readFileSync(path, 'utf8');
    const config = Object.fromEntries(before.trim().split('\n').map(line => {
      const split = line.indexOf('='); return [line.slice(0,split),line.slice(split+1)];
    }));
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(Buffer.from(config.AUTH_SECRET_ENCRYPTION_KEY, 'base64').length, 32);
    for (const key of ['JWT_SECRET','CLIENT_USER_JWT_SECRET','BETTER_AUTH_SECRET','REDIS_PASSWORD']) {
      assert.ok(config[key].length >= 32);
      assert.equal((first.stdout + first.stderr).includes(config[key]), false);
    }
    assert.notEqual(config.JWT_SECRET, config.CLIENT_USER_JWT_SECRET);
    assert.equal(spawnSync(process.execPath, args, { encoding:'utf8' }).status, 1);
    assert.equal(readFileSync(path, 'utf8') === before, true, 'existing configuration must remain unchanged');
  } finally { rmSync(dir, { recursive: true }); }
});

test('rejects invalid or duplicate ports before writing configuration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'morphix-docker-config-'));
  try {
    for (const options of [['--admin-port','22'], ['--admin-port','8086']]) {
      const result = spawnSync(process.execPath, ['scripts/setup-docker.mjs','--output',join(dir,'.env.local'),...options], { encoding:'utf8' });
      assert.notEqual(result.status,0);
    }
  } finally { rmSync(dir, {recursive:true}); }
});
