import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMorphixLoginTransport } from './transport';

const config = { origin: 'https://api.example', issuer: 'https://identity.example', serviceSecret: 'fixture' };
const binding = { transactionId: 'txn', site: 'dev', realm: 'default-client', connection: 'morphix', audience: 'cms' };
const challengeId = 'a'.repeat(43);
const identity = { issuer: config.issuer, subject: 'sub-1', authenticatedAt: new Date().toISOString() };

test('uses fixed HTTPS endpoints and sends only the bound request with service authorization', async () => {
  const requests: string[] = [];
  const transport = createMorphixLoginTransport(config, async (url, init) => {
    assert.equal(init?.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer fixture');
    assert.equal(new Headers(init.headers).get('Content-Type'), 'application/json');
    assert.ok(init.signal);
    requests.push(String(url));
    const start = requests.length === 1;
    assert.deepEqual(JSON.parse(String(init.body)), start ? { ...binding, expiresInSeconds: 300 } : { ...binding, challengeId });
    return Response.json(start ? { challengeId } : identity);
  });
  const input = { ...binding, unexpected: 'not forwarded' };
  assert.equal(await transport.start(input, 300), challengeId);
  assert.deepEqual(await transport.redeem({ ...input, challengeId }), { ...identity, authenticatedAt: new Date(identity.authenticatedAt) });
  assert.deepEqual(requests, ['https://api.example/identity/mosaic-login/start', 'https://api.example/identity/mosaic-login/redeem']);
});

test('validates deployment configuration and inputs before network access', async () => {
  for (const origin of ['http://api.example', 'https://me@api.example', 'https://api.example/prefix', 'https://api.example?query']) {
    assert.throws(() => createMorphixLoginTransport({ ...config, origin }));
  }
  for (const change of [{ timeoutMs: 0 }, { timeoutMs: 10001 }, { serviceSecret: '' }, { serviceSecret: 'bad\r\n' }]) {
    assert.throws(() => createMorphixLoginTransport({ ...config, ...change }));
  }
  let attempts = 0;
  const transport = createMorphixLoginTransport(config, async () => { attempts++; return Response.json({}); });
  await assert.rejects(transport.start(binding, 301));
  await assert.rejects(transport.start({ ...binding, site: '' }, 30));
  await assert.rejects(transport.redeem({ ...binding, challengeId: 'bad' }));
  assert.equal(attempts, 0);
});

test('rejects malformed or unexpected identity and challenge responses', async () => {
  for (const body of [{}, { challengeId: 'bad' }, { challengeId, extra: true }]) {
    const transport = createMorphixLoginTransport(config, async () => Response.json(body));
    await assert.rejects(transport.start(binding, 60));
  }
  for (const change of [{ issuer: 'other' }, { subject: '' }, { authenticatedAt: '2025' }, { extra: true }]) {
    const transport = createMorphixLoginTransport(config, async () => Response.json({ ...identity, ...change }));
    await assert.rejects(transport.redeem({ ...binding, challengeId }));
  }
});

test('aborts slow requests and suppresses upstream errors without retrying redemption', async () => {
  let attempts = 0;
  const transport = createMorphixLoginTransport({ ...config, timeoutMs: 10 }, async (_, init) => {
    attempts++;
    return new Promise<Response>((_, reject) => {
      const timer = setTimeout(() => reject(new Error('too late')), 500);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error(config.serviceSecret));
      });
    });
  });
  await assert.rejects(transport.redeem({ ...binding, challengeId }), { message: 'Morphix login service request failed' });
  assert.equal(attempts, 1);
  for (const status of [302, 401, 500]) {
    const http = createMorphixLoginTransport(config, async () => new Response(config.serviceSecret, { status }));
    await assert.rejects(http.start(binding, 60), { message: 'Morphix login service request failed' });
  }
});
