#!/usr/bin/env node
/** Composed CLI transport + SDK acceptance against the Nest/SQLite SMS fixture. No real SMS. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { ApiClient } from '../packages/optimus-cli/src/core/request.mjs';
import { ActorSession } from '../packages/optimus-cli/src/core/actor-session.mjs';
import { Redactor } from '../packages/optimus-cli/src/core/output.mjs';
import { runCli } from '../packages/optimus-cli/src/cli.mjs';
const require = createRequire(new URL('../packages/optimus-cli/package.json', import.meta.url));
const { createAuthClient } = require('@mosaic-base/auth-sdk');
assert.equal(process.argv[2], '--fixture-origin', 'Run through the HTTP fixture test; do not target a real SMS provider');
const url = new URL(process.argv[3]);
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
const stateDirectory = await mkdtemp(join(tmpdir(), 'optimus-phone-cli-'));
const target = { name: 'sms-fixture', origin: url.origin, stateDirectory };
const actor = 'phone-fixture', redactor = new Redactor(), session = new ActorSession(target, actor, redactor);
const client = new ApiClient({ target, session, redactor });
const auth = createAuthClient({ realmKey: 'fixture', transport: client.authTransport() });
const ok = result => { assert.equal(result.error, null); return result.data; };
const cli = async args => {
  let output = '';
  const code = await runCli([...args, '--as', actor, '--json'], { env: { OPTIMUS_CLI_TARGET: target.name, OPTIMUS_CLI_ORIGIN: target.origin, OPTIMUS_CLI_STATE_DIR: stateDirectory }, stdout: { write: value => { output += value; } } });
  const result = JSON.parse(output);
  assert.equal(code, 0); assert.equal(result.transportOk, true); assert.equal(result.error || null, null); assert.equal(result.businessCode, 200);
  return result.data;
};
try {
  const userId = await session.run(async () => {
    const config = ok(await auth.getConfig());
    assert.ok(config.methods.some(method => method.connectionKey === 'phone' && method.mode === 'form'));
    const begun = ok(await auth.begin({ connectionKey: 'phone' }));
    assert.equal('transactionToken' in begun, false);
    const sent = ok(await auth.invoke({ transactionId: begun.transactionId, action: 'send', values: { phone: '+15555550100' } }));
    assert.equal(sent.form.fields[0].type, 'otp'); assert.equal(sent.completionTicket, undefined);
    assert.equal((await client.request('GET', '/api/auth/session')).data.authenticated, false);
    const cooldown = await auth.invoke({ transactionId: begun.transactionId, action: 'resend', values: {} });
    assert.equal(cooldown.error.status, 429);
    const invalid = ok(await auth.invoke({ transactionId: begun.transactionId, action: 'verify', values: { code: '000000' } }));
    assert.equal(invalid.form.notice.kind, 'error'); assert.equal(invalid.completionTicket, undefined);
    const ready = ok(await auth.invoke({ transactionId: begun.transactionId, action: 'verify', values: { code: '123456' } }));
    assert.ok(ready.completionTicket);
    const completed = ok(await auth.finish({ transactionId: begun.transactionId, completionTicket: ready.completionTicket }));
    assert.match(completed.user.userId, /^[0-9a-f-]{36}$/); assert.equal(completed.user.phone, '+15555550100');
    const replay = await client.request('POST', `/api/auth/transactions/${begun.transactionId}/complete`, { completionTicket: ready.completionTicket });
    assert.equal(replay.httpStatus, 400);
    const safe = JSON.stringify(redactor.sanitize(client.calls));
    assert.equal(safe.includes(ready.completionTicket), false); assert.equal(safe.includes('123456'), false);
    return completed.user.userId;
  });
  assert.equal((await cli(['auth', 'session'])).user.userId, userId);
  assert.equal((await cli(['auth', 'refresh', '--realm', 'fixture'])).user.userId, userId);
  await cli(['auth', 'logout', '--realm', 'fixture']);
  assert.equal((await cli(['auth', 'session'])).authenticated, false);
  console.log(JSON.stringify({ status: 'passed', supplierFixture: true, realSmsSent: false, checks: ['cli-transport-sdk-send-retry-cooldown', 'completion-platform-cookie-session', 'persistent-cli-session-refresh-logout', 'receipt-replay-redaction'] }));
} finally { auth.dispose(); await rm(stateDirectory, { recursive: true, force: true }); }
