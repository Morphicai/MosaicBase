import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('missing production secrets fail before startup and only list names', () => {
  const result = spawnSync(process.execPath, ['docker/validate-runtime.mjs','api'], {env:{PATH:process.env.PATH},encoding:'utf8'});
  assert.equal(result.status,1);
  assert.ok(result.stderr.includes('JWT_SECRET'));
});

test('production API rejects automatic schema synchronization and invalid encryption key', () => {
  const env = {PATH:process.env.PATH};
  for (const key of ['JWT_SECRET','CLIENT_USER_JWT_SECRET','CRYPTO_SECRET','SERVICE_TOKEN_SECRET','OPTIMUS_INTERNAL_CALL_SECRET']) env[key] = 'test-only-random-placeholder';
  env.AUTH_SECRET_ENCRYPTION_KEY=Buffer.alloc(32,1).toString('base64');
  const run = () => spawnSync(process.execPath,['docker/validate-runtime.mjs','api'],{env,encoding:'utf8'});
  assert.equal(run().status,0);
  env.DB_SYNCHRONIZE='true'; assert.equal(run().status,1);
  delete env.DB_SYNCHRONIZE;
  env.AUTH_SECRET_ENCRYPTION_KEY='invalid'; assert.equal(run().status,1);
});
