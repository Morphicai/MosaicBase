#!/usr/bin/env node
/** Verify dev schema/begin, then real password/session when dedicated credentials or a valid provisioner exist. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { runCli } from '../packages/optimus-cli/src/cli.mjs';

const cliEnv = { ...process.env, OPTIMUS_CLI_ORIGIN: process.env.AUTH_E2E_API_ORIGIN || process.env.OPTIMUS_CLI_ORIGIN || 'http://localhost:8084', OPTIMUS_CLI_STATE_DIR: '.dev/auth-acceptance/form-cli-state' };
const realm = process.env.AUTH_E2E_REALM_KEY || 'default-client';
let output = '';
const code = await runCli(['auth', 'methods', '--realm', realm, '--as', 'anonymous', '--json'], {
  env: cliEnv,
  stdout: { write: value => { output += value; } },
});
const methods = JSON.parse(output);
assert.equal(code, 0); assert.equal(methods.transportOk, true); assert.equal(methods.businessCode, 200);
const email = methods.data.methods.find(method => method.slug === 'email' && method.interaction === 'credential-request');
assert.ok(email, 'A published email credential method is required');
assert.deepEqual(email.form.fields.map(field => field.id), ['identifier', 'password']);
assert.equal(email.form.fields.find(field => field.id === 'password').secret, true);

output = '';
const beginCode = await runCli(['api', 'call', 'POST', `/api/auth/realms/${realm}/begin`, '--as', 'anonymous', '--json', '--body-stdin'], {
  env: cliEnv,
  stdin: Readable.from(JSON.stringify({ connectionKey: email.connectionKey })),
  stdout: { write: value => { output += value; } },
});
const begun = JSON.parse(output);
assert.equal(beginCode, 0); assert.equal(begun.transportOk, true); assert.equal(begun.businessCode, 200);
assert.equal(begun.data.kind, 'credential-request');
assert.deepEqual(begun.data.form.fields.map(field => field.id), ['identifier', 'password']);
assert.equal(JSON.stringify(begun).includes('access_token'), false);
console.log(JSON.stringify({ status: 'schema-passed', realmKey: realm, connectionKey: email.connectionKey, interaction: begun.data.kind, fieldIds: begun.data.form.fields.map(field => field.id) }));

// Existing account or a disposable admin-created fixture; no verification email is sent.
let cleanupUpstream = async () => {};
if ((!process.env.AUTH_E2E_SUPABASE_TEST_EMAIL || !process.env.AUTH_E2E_SUPABASE_TEST_PASSWORD) && process.env.AUTH_E2E_SUPABASE_SECRET_KEY && process.env.AUTH_E2E_SUPABASE_URL) {
  const project = process.env.AUTH_E2E_SUPABASE_URL.replace(/\/$/, '');
  const host = new URL(project).hostname;
  assert.ok(host.endsWith('.supabase.co') && email.connectionKey.includes(host.split('.')[0]), 'Provision only the configured Supabase test project');
  const key = process.env.AUTH_E2E_SUPABASE_SECRET_KEY;
  const account = `optimus-form-e2e-${randomBytes(12).toString('hex')}@testing.invalid`;
  const password = `Aa1!${randomBytes(24).toString('base64url')}#Z9`;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  const created = await fetch(project + '/auth/v1/admin/users', { method: 'POST', headers, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ email: account, password, email_confirm: true, app_metadata: { managed_by: 'optimus-form-e2e' }, user_metadata: { full_name: 'Form acceptance fixture' } }) });
  const body = await created.json(); assert.ok(created.ok && body.id, `Disposable Supabase test-user provisioning failed (HTTP ${created.status})`);
  cliEnv.AUTH_E2E_SUPABASE_TEST_EMAIL = account; cliEnv.AUTH_E2E_SUPABASE_TEST_PASSWORD = password;
  cleanupUpstream = async () => {
    const deleted = await fetch(project + '/auth/v1/admin/users/' + encodeURIComponent(body.id), { method: 'DELETE', headers, signal: AbortSignal.timeout(15000) });
    assert.ok(deleted.ok, 'Disposable upstream test-user cleanup failed');
    console.log(JSON.stringify({ status: 'temporary-upstream-user-deleted', platformTestIdentityRetained: true }));
  };
}
if (cliEnv.AUTH_E2E_SUPABASE_TEST_EMAIL && cliEnv.AUTH_E2E_SUPABASE_TEST_PASSWORD) {
  const actor = `form-acceptance-${process.pid}`;
  const call = async args => {
    let result = '';
    const status = await runCli([...args, '--as', actor, '--json'], { env: cliEnv, stdout: { write: value => { result += value; } } });
    const report = JSON.parse(result);
    assert.equal(status, 0, 'CLI command failed');
    assert.equal(report.transportOk, true, 'API transport failed');
    assert.equal(report.error || null, null, 'Authentication operation failed');
    assert.equal(report.businessCode, 200, 'API operation failed');
    return report;
  };
  try {
    const login = await call(['auth', 'password', '--realm', realm, '--connection', email.connectionKey, '--identifier-kind', 'email',
      '--identifier', cliEnv.AUTH_E2E_SUPABASE_TEST_EMAIL, '--password-env', 'AUTH_E2E_SUPABASE_TEST_PASSWORD']);
    assert.ok(login.data.user.userId);
    const userId = login.data.user.userId;
    assert.equal((await call(['auth', 'session'])).data.user.userId, userId);
    assert.equal((await call(['auth', 'refresh', '--realm', realm])).data.user.userId, userId);
    assert.equal(JSON.stringify(login).includes(cliEnv.AUTH_E2E_SUPABASE_TEST_PASSWORD), false);
    await call(['auth', 'logout', '--realm', realm]);
    assert.equal((await call(['auth', 'session'])).data.authenticated, false);
    console.log(JSON.stringify({ status: 'real-password-session-passed', connectionKey: email.connectionKey, checks: ['signIn', 'session', 'refresh', 'logout', 'credential-redaction'] }));
  } finally {
    try { await runCli(['auth', 'logout', '--realm', realm, '--as', actor, '--json'], { env: cliEnv, stdout: { write() {} } }); } finally { await cleanupUpstream(); }
  }
} else console.log(JSON.stringify({ status: 'real-password-session-skipped', reason: 'existing_test_credentials_unavailable' }));
