import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { migrateProvider } from '../migrate.mjs';
import { createBetterAuthProvider } from '../service.mjs';
import { providerHttpServer } from '../server.mjs';
const require = createRequire(import.meta.url);
export const oidc = require('../../../optimus-api/node_modules/openid-client');
export const mailConfig = { enabled: true, host: 'smtp.example.test', port: 587, user: 'test', smtpPass: 'fixture-mail-pass', from: 'auth@example.test' };
export const smsConfig = { enabled: true, accountSid: 'AC' + 'a'.repeat(32), authToken: 'fixture-sms-auth', from: '+15005550006' };
export const cookieOf = response => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
export async function setup(extra = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'ba-common-')), sqlitePath = join(directory, 'supplier.sqlite');
  await migrateProvider({ databaseConfig: { type: 'better-sqlite3', database: sqlitePath } });
  const holder = createServer(); await new Promise(resolve => holder.listen(0, '127.0.0.1', resolve)); const port = holder.address().port; await new Promise(resolve => holder.close(resolve));
  const baseURL = `http://${extra.hostname || '127.0.0.1'}:${port}`, messages = [], sms = [];
  const options = { baseURL, sqlitePath, secret: randomBytes(32).toString('hex'), managementKey: randomBytes(32).toString('hex'), clientId: 'optimus-broker', clientSecret: randomBytes(32).toString('hex'), redirectUri: 'http://localhost:8084/api/auth/callback',
    rateLimit: { enabled: false }, mailTransport: { sendMail: async message => { messages.push(message); } }, smsFetch: async (url, init) => { sms.push({ url, init }); return new Response('{}', { status: 201 }); }, ...extra };
  const provider = await createBetterAuthProvider(options), server = providerHttpServer(provider, options); await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  const call = (path, body, cookie = '') => fetch(baseURL + '/api/auth/' + path, { method: body === undefined ? 'GET' : 'POST', headers: { origin: baseURL, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'manual' });
  return { provider, server, options, baseURL, messages, sms, call,
    change: async (operationKey, input) => provider.updateSettings({ operationKey, input, expectedRevision: (await provider.readSettings()).revision }),
    close: async () => { await new Promise(resolve => server.close(resolve)); await provider.close(); await rm(directory, { recursive: true, force: true }); },
  };
}
export async function claimsFor(fixture, cookie) {
  const { baseURL, options } = fixture;
  const config = await oidc.discovery(new URL(baseURL + '/api/auth'), options.clientId, options.clientSecret, undefined, { execute: [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks] });
  const verifier = oidc.randomPKCECodeVerifier(), state = oidc.randomState(), nonce = oidc.randomNonce();
  const begin = oidc.buildAuthorizationUrl(config, { response_type: 'code', redirect_uri: options.redirectUri, scope: 'openid profile email', state, nonce, code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256' });
  const response = await fetch(begin, { headers: { cookie }, redirect: 'manual' });
  if (response.status !== 302) throw Error('Expected OIDC redirect');
  const tokens = await oidc.authorizationCodeGrant(config, new URL(response.headers.get('location')), { expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier, idTokenExpected: true });
  return tokens.claims();
}
