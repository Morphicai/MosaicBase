import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { migrateProvider } from '../migrate.mjs';
import { createBetterAuthProvider } from '../service.mjs';
import { providerHttpServer } from '../server.mjs';
import { METHOD_CLAIM, REVISION_CLAIM } from '../method-catalog.mjs';
const require = createRequire(import.meta.url), oidc = require('../../../optimus-api/node_modules/openid-client'), jose = require('../../../optimus-api/node_modules/jose');

// Actual Better Auth Google driver and signature validation; only Google's HTTP responses are fixtures.
test('Google callback records the actual method and signs that Session method in downstream OIDC', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ba-social-')), sqlitePath = join(directory, 'auth.sqlite');
  await migrateProvider({ databaseConfig: { type: 'better-sqlite3', database: sqlitePath } });
  const net = await import('node:net'), holder = net.createServer(); await new Promise(resolve => holder.listen(0, '127.0.0.1', resolve));
  const port = holder.address().port; await new Promise(resolve => holder.close(resolve));
  const baseURL = `http://127.0.0.1:${port}`, options = { baseURL, sqlitePath, secret: randomBytes(32).toString('hex'), clientId: 'optimus-broker', clientSecret: randomBytes(32).toString('hex'), redirectUri: 'http://localhost:8084/api/auth/callback' };
  const provider = await createBetterAuthProvider(options);
  await provider.updateSettings({ operationKey: 'google', expectedRevision: '1', input: { enabled: true, clientId: 'fixture-google-client', clientSecret: 'fixture-google-secret' } });
  const server = providerHttpServer(provider, options); await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  const realFetch = global.fetch, keys = await jose.generateKeyPair('RS256'), publicKey = { ...await jose.exportJWK(keys.publicKey), kid: 'fixture-google-key', alg: 'RS256', use: 'sig' };
  let authorization, exchanges = 0;
  global.fetch = async (url, init) => {
    const target = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    if (target === 'https://www.googleapis.com/oauth2/v3/certs') return new Response(JSON.stringify({ keys: [publicKey] }), { headers: { 'content-type': 'application/json' } });
    if (target === 'https://oauth2.googleapis.com/token') {
      exchanges++; const params = new URLSearchParams(String(init.body));
      assert.equal(params.get('code'), 'fixture-google-code'); assert.equal(params.get('client_id'), 'fixture-google-client');
      assert.equal(params.get('redirect_uri'), baseURL + '/api/auth/callback/google');
      assert.equal(createHash('sha256').update(params.get('code_verifier')).digest('base64url'), authorization.searchParams.get('code_challenge'));
      const idToken = await new jose.SignJWT({ email: 'google-user@example.test', email_verified: true, name: 'Google Fixture' }).setProtectedHeader({ alg: 'RS256', kid: publicKey.kid }).setIssuer('https://accounts.google.com').setAudience('fixture-google-client').setSubject('fixture-google-subject').setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);
      return new Response(JSON.stringify({ access_token: 'fixture-google-access', token_type: 'Bearer', expires_in: 300, id_token: idToken }), { headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, init);
  };
  try {
    const config = await oidc.discovery(new URL(baseURL + '/api/auth'), options.clientId, options.clientSecret, undefined, { execute: [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks] });
    const verifier = oidc.randomPKCECodeVerifier(), state = oidc.randomState(), nonce = oidc.randomNonce();
    const begin = oidc.buildAuthorizationUrl(config, { response_type: 'code', redirect_uri: options.redirectUri, scope: 'openid profile email', state, nonce, code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256', prompt: 'login', optimus_method: 'google' });
    const login = await fetch(begin, { redirect: 'manual' }); assert.equal(login.status, 302);
    const loginPage = new URL(login.headers.get('location'), baseURL);
    const started = await fetch(baseURL + '/api/auth/sign-in/social', { method: 'POST', headers: { origin: baseURL, 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'google', callbackURL: baseURL + '/continue' + loginPage.search, oauth_query: loginPage.search.slice(1) }) });
    assert.equal(started.status, 200, await started.clone().text()); authorization = new URL((await started.json()).url);
    const cookie = started.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    const callback = new URL(baseURL + '/api/auth/callback/google'); callback.searchParams.set('code', 'fixture-google-code'); callback.searchParams.set('state', authorization.searchParams.get('state'));
    const result = await fetch(callback, { headers: { cookie, accept: 'text/html' }, redirect: 'manual' });
    assert.equal(result.status, 302, await result.clone().text());
    const continued = new URL(result.headers.get('location'), baseURL);
    const sessionCookie = result.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    const resumed = await fetch(baseURL + '/api/auth/oauth2/consent', { method: 'POST', headers: { origin: baseURL, cookie: sessionCookie, 'content-type': 'application/json' }, body: JSON.stringify({ accept: true, oauth_query: continued.search.slice(1) }) });
    assert.equal(resumed.status, 200, await resumed.clone().text());
    const rpCallback = new URL((await resumed.json()).url, baseURL);
    assert.equal(rpCallback.origin, new URL(options.redirectUri).origin, rpCallback.toString());
    const tokens = await oidc.authorizationCodeGrant(config, rpCallback, { expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier, idTokenExpected: true });
    assert.equal(tokens.claims()[METHOD_CLAIM], 'google'); assert.equal(tokens.claims()[REVISION_CLAIM], '2'); assert.equal(exchanges, 1);
    const session = provider.database.prepare('SELECT authMethod, authMethodRevision FROM op_ba_session').get();
    assert.deepEqual(session, { authMethod: 'google', authMethodRevision: '2' });
  } finally { global.fetch = realFetch; await new Promise(resolve => server.close(resolve)); await provider.close(); await rm(directory, { recursive: true, force: true }); }
});
