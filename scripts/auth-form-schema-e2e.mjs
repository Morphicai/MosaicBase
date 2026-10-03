#!/usr/bin/env node
/** Verify the current dev public FormSchema and credential transaction without submitting a real password. */
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { runCli } from '../packages/optimus-cli/src/cli.mjs';

const realm = process.env.AUTH_E2E_REALM_KEY || 'default-client';
let output = '';
const code = await runCli(['auth', 'methods', '--realm', realm, '--as', 'anonymous', '--json'], {
  env: process.env,
  stdout: { write: value => { output += value; } },
});
const methods = JSON.parse(output);
assert.equal(code, 0); assert.equal(methods.transportOk, true); assert.equal(methods.businessCode, 200);
const email = methods.data.methods.find(method => method.slug === 'email' && method.interaction === 'credential-request');
assert.ok(email, 'A published email credential method is required');
assert.deepEqual(email.form.fields.map(field => field.id), ['identifier', 'password']);
assert.ok(email.form.fields.find(field => field.id === 'password').secret === true || email.form.fields.find(field => field.id === 'password').secret === '[REDACTED]');

output = '';
const beginCode = await runCli(['api', 'call', 'POST', `/api/auth/realms/${realm}/begin`, '--as', 'anonymous', '--json', '--body-stdin'], {
  env: process.env,
  stdin: Readable.from(JSON.stringify({ connectionKey: email.connectionKey })),
  stdout: { write: value => { output += value; } },
});
const begun = JSON.parse(output);
assert.equal(beginCode, 0); assert.equal(begun.transportOk, true); assert.equal(begun.businessCode, 200);
assert.equal(begun.data.kind, 'credential-request');
assert.deepEqual(begun.data.form.fields.map(field => field.id), ['identifier', 'password']);
assert.equal(JSON.stringify(begun).includes('access_token'), false);
console.log(JSON.stringify({ status: 'passed', realmKey: realm, connectionKey: email.connectionKey, interaction: begun.data.kind, fieldIds: begun.data.form.fields.map(field => field.id) }));
