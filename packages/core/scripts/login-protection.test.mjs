// Isolated state database only; build Core first. Never loads checkout .env files.
import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
const require = createRequire(import.meta.url);
require('reflect-metadata');
const { createConnection } = require('typeorm');
const { ConfigService } = require('@nestjs/config');
const { solveChallenge } = require('altcha-lib');
const { deriveKey } = require('altcha-lib/algorithms/pbkdf2');
const { LoginProtectionService } = require('../dist/src/system/user/login-protection.service.js');
const { DatabaseAuthStateService } = require('../dist/src/system/cache/database-auth-state.service.js');
const { AuthStateEntryEntity } = require('../dist/src/system/cache/auth-state-entry.entity.js');
const { DatabaseAuthState1792100000000 } = require('../dist/src/migrations/1792100000000-DatabaseAuthState.js');
let dir, db, store, protection, config;
const open = () => createConnection({ name: randomUUID(), type: 'better-sqlite3', database: join(dir, 'state.sqlite'),
  entities: [AuthStateEntryEntity], migrations: [DatabaseAuthState1792100000000], synchronize: false });
const encode = payload => Buffer.from(JSON.stringify(payload)).toString('base64');
async function proof(account = 'operator') {
  const result = await protection.challenge(account, 'peer');
  assert.equal(result.code, 200);
  const challenge = result.data;
  const solution = await solveChallenge({ challenge, deriveKey });
  assert(solution);
  return { challenge, solution };
}
async function failThree(account = 'operator') { for (let i = 0; i < 3; i++) await protection.failed(account); }
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'mosaic-login-protection-'));
  db = await open(); await db.runMigrations();
  store = new DatabaseAuthStateService(db);
  config = new ConfigService({ jwt: { secretkey: randomBytes(32).toString('hex') } });
  protection = new LoginProtectionService(store, config);
});
afterEach(async () => { if (db.isConnected) await db.close(); rmSync(dir, { recursive: true, force: true }); });

test('ordinary login is challenge-free; third failure is enforced until success', async () => {
  assert.equal(await protection.beforeLogin('operator', 'peer'), null);
  for (let i = 0; i < 2; i++) assert.equal((await protection.failed('operator')).challengeRequired, false);
  assert.equal((await protection.failed('operator')).challengeRequired, true);
  assert.equal((await protection.beforeLogin(' OPERATOR ', 'peer')).code, 200005);
  await protection.succeeded('operator');
  assert.equal(await protection.beforeLogin('operator', 'peer'), null);
});
test('real PBKDF2 proof is consumed atomically across competing connections', async () => {
  await failThree(); const payload = await proof();
  const other = await open();
  try {
    const second = new LoginProtectionService(new DatabaseAuthStateService(other), config);
    const results = await Promise.all([protection.beforeLogin('operator', 'peer', encode(payload)), second.beforeLogin('operator', 'peer', encode(payload))]);
    assert.equal(results.filter(v => v === null).length, 1);
    assert.equal(results.filter(v => v?.code === 200005).length, 1);
    assert.equal((await protection.beforeLogin('operator', 'peer', encode(payload))).code, 200005);
  } finally { await other.close(); }
});
test('proof rejects wrong account, tampered work factor, invalid solution and malformed input', async () => {
  await failThree(); await failThree('other'); const payload = await proof();
  assert.equal((await protection.beforeLogin('other', 'peer', encode(payload))).code, 200005);
  const changed = structuredClone(payload); changed.challenge.parameters.cost = 1;
  assert.equal((await protection.beforeLogin('operator', 'peer', encode(changed))).code, 200005);
  const invalid = structuredClone(payload); invalid.solution.derivedKey = '0'.repeat(64);
  assert.equal((await protection.beforeLogin('operator', 'peer', encode(invalid))).code, 200005);
  for (const value of ['true', encode({ challenge: null }), 'x'.repeat(8193)])
    assert.equal((await protection.beforeLogin('operator', 'peer', value)).code, 200005);
  assert.equal(await protection.beforeLogin('operator', 'peer', encode(payload)), null);
});
test('challenge expiry and failure-window expiry cannot be bypassed', async () => {
  await failThree(); const payload = await proof();
  const now = Date.now;
  try {
    Date.now = () => now() + 301000;
    assert.equal((await protection.beforeLogin('operator', 'peer', encode(payload))).code, 200005);
    Date.now = () => now() + 901000;
    assert.equal(await protection.beforeLogin('operator', 'peer'), null);
  } finally { Date.now = now; }
});
test('restart preserves challenge, failure requirement and consumed state without Redis', async () => {
  await failThree(); const used = await proof(); const outstanding = await proof();
  assert.equal(await protection.beforeLogin('operator', 'peer', encode(used)), null);
  await db.close(); db = await open();
  protection = new LoginProtectionService(new DatabaseAuthStateService(db), config);
  assert.equal((await protection.beforeLogin('operator', 'peer')).code, 200005);
  assert.equal((await protection.beforeLogin('operator', 'peer', encode(used))).code, 200005);
  assert.equal(await protection.beforeLogin('operator', 'peer', encode(outstanding)), null);
});
test('per-account login and challenge quotas return bounded cooldown without extending windows', async () => {
  for (let i = 0; i < 10; i++) assert.equal(await protection.beforeLogin('operator', 'peer'), null);
  const blocked = await protection.beforeLogin('operator', 'different-peer');
  assert.equal(blocked.code, 200006); assert(blocked.data.protection.retryAfterSeconds <= 60);
  for (let i = 0; i < 10; i++) assert.equal((await protection.challenge('operator', 'peer')).code, 200);
  assert.equal((await protection.challenge('operator', 'different-peer')).code, 200006);
  const now = Date.now;
  try { Date.now = () => now() + 61000; assert.equal(await protection.beforeLogin('operator', 'peer'), null); }
  finally { Date.now = now; }
});
test('network peer quota spans account changes', async () => {
  for (let i = 0; i < 120; i++) assert.equal(await protection.beforeLogin('account-' + i, 'shared-peer'), null);
  assert.equal((await protection.beforeLogin('another', 'shared-peer')).code, 200006);
  assert.equal(await protection.beforeLogin('another', 'other-peer'), null);
});
test('authentication state outage fails closed', async () => {
  await db.close();
  await assert.rejects(protection.beforeLogin('operator', 'peer'), /Authentication state/);
  await assert.rejects(protection.challenge('operator', 'peer'), /Authentication state/);
});
