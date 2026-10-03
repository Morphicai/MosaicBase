import assert from 'node:assert/strict';
import test from 'node:test';
import { assertAuthChallengeSchema, assertAuthFormSchema, assertAuthFormValues } from '../form-schema';

const schema = { version: 1 as const, fields: [
  { id: 'identifier', type: 'text' as const, label: 'Account', required: true, semantic: 'identifier' as const },
  { id: 'password', type: 'password' as const, label: 'Password', required: true, secret: true },
] };

test('FormSchema accepts generic provider fields and values', () => {
  assert.doesNotThrow(() => assertAuthFormSchema(schema));
  assert.doesNotThrow(() => assertAuthFormValues({ identifier: 'demo', password: 'private' }, schema));
});

test('FormSchema rejects remote renderers, duplicate fields and undeclared values', () => {
  assert.throws(() => assertAuthFormSchema({ ...schema, fields: [{ ...schema.fields[0], renderer: 'https://attacker.example/widget' }] }));
  assert.throws(() => assertAuthFormSchema({ ...schema, fields: [schema.fields[0], schema.fields[0]] }));
  assert.throws(() => assertAuthFormValues({ identifier: 'demo', password: 'private', extra: 'value' }, schema));
});

test('ChallengeSchema validates QR and OTP lifecycle metadata', () => {
  assert.doesNotThrow(() => assertAuthChallengeSchema({ kind: 'qrcode', challengeId: 'challenge-1', status: 'pending', expiresAt: new Date(Date.now() + 60_000).toISOString(), payload: 'opaque-payload', polling: { intervalMs: 1000, timeoutMs: 60_000 }, form: { version: 1, fields: [{ id: 'code', type: 'otp', label: 'Code', validation: { length: 6 } }] } }));
  assert.throws(() => assertAuthChallengeSchema({ kind: 'qrcode', challengeId: 'challenge-1', status: 'pending', expiresAt: new Date(Date.now() + 60_000).toISOString(), payload: 'https://attacker.example/login' }));
});


test('FormSchema rejects undeclared executable data and invalid hints', () => {
  assert.throws(() => assertAuthFormSchema({ ...schema, script: 'alert(1)' }));
  assert.throws(() => assertAuthFormSchema({ ...schema, fields: [{ ...schema.fields[0], value: 'private' }] }));
  assert.throws(() => assertAuthFormSchema({ ...schema, fields: [{ ...schema.fields[0], inputMode: 'execute' }] }));
  assert.throws(() => assertAuthFormSchema({ ...schema, fields: [{ ...schema.fields[0], validation: { format: 'execute' } }] }));
  assert.throws(() => assertAuthChallengeSchema({ kind: 'otp', challengeId: 'otp', status: 'pending', expiresAt: new Date().toISOString(), secret: 'private' }));
});


test('forms declare safe actions against known field IDs', () => {
  assert.doesNotThrow(() => assertAuthFormSchema({ ...schema, actions: [{ key: 'send', label: 'Continue', fieldIds: ['identifier'] }] }));
  for (const action of [{ label: 'Missing key' }, { key: 'send', label: 'Continue', fieldIds: ['unknown'] }, { key: 'https://unsafe.example', label: 'Unsafe' }]) assert.throws(() => assertAuthFormSchema({ ...schema, actions: [action] }));
  assert.throws(() => assertAuthFormSchema({ version: 1, fields: [{ type: 'text', label: 'Missing id' }] }));
});


test('form notices and action cooldown remain safe JSON metadata', () => {
  assert.doesNotThrow(() => assertAuthFormSchema({ ...schema, notice: { kind: 'info', message: 'Check your messages' }, actions: [{ key: 'resend', label: 'Send again', fieldIds: [], availableAt: new Date().toISOString() }] }));
  assert.throws(() => assertAuthFormSchema({ ...schema, notice: { kind: 'script', message: 'invalid' } }));
  assert.throws(() => assertAuthFormSchema({ ...schema, actions: [{ key: 'resend', label: 'Send again', availableAt: 'invalid' }] }));
});
