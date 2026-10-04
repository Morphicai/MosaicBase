import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, mailConfig, cookieOf, claimsFor } from './common-support.mjs';
import { SECURITY_CLAIM, CONTACT_CLAIM, LINK_CLAIM } from '../identity-assurance.mjs';
const json = async response => { const result = await response.json(); assert.equal(response.status, 200, JSON.stringify(result)); return result; };

test('current OTP proof, confidential account state and safe password establishment stay bound to one account', async () => {
 const f = await setup();
 try {
  await f.change('delivery-mail', mailConfig); await f.change('email-otp', { enabled: true }); await f.change('username', { enabled: true });
  const email = 'lifecycle@example.test'; await json(await f.call('email-otp/send-verification-otp', { email, type: 'sign-in' }));
  const otp = f.messages.at(-1).text.match(/\b\d{6}\b/)[0];
  const signed = await f.call('sign-in/email-otp', { email, otp }); const identity = await json(signed), cookie = cookieOf(signed);
  const claims = await claimsFor(f, cookie); assert.equal(claims[CONTACT_CLAIM][0].value, email); assert.equal(claims[LINK_CLAIM], true);
  const stateURL = f.baseURL + '/internal/auth/account-state?subject=' + encodeURIComponent(identity.user.id);
  assert.equal((await fetch(stateURL)).status, 401);
  const authorization = 'Basic ' + Buffer.from(f.options.clientId + ':' + f.options.clientSecret).toString('base64');
  const state = await json(await fetch(stateURL, { headers: { authorization } })); assert.equal(state.version, claims[SECURITY_CLAIM]);
  const capability = await json(await fetch(f.baseURL + '/auth/account', { headers: { cookie } })); assert.equal(capability.hasPassword, false); assert.equal(capability.canEstablishPassword, true);
  const password = 'EstablishedPassword123!';
  const establish = origin => fetch(f.baseURL + '/auth/account/password', { method: 'POST', headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify({ password, username: 'lifecycle_user' }) });
  assert.equal((await establish('https://untrusted.example')).status, 403);
  const currentSession = await json(await f.call('get-session', undefined, cookie));
  const createdAt = f.provider.database.prepare('SELECT createdAt FROM op_ba_session WHERE id = ?').get(currentSession.session.id).createdAt;
  f.provider.database.prepare('UPDATE op_ba_session SET createdAt = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', currentSession.session.id);
  assert.equal((await establish(f.baseURL)).status, 403);
  f.provider.database.prepare('UPDATE op_ba_session SET createdAt = ? WHERE id = ?').run(createdAt, currentSession.session.id);
  await json(await establish(f.baseURL));
  const after = await json(await fetch(stateURL, { headers: { authorization } })); assert.notEqual(after.version, state.version); assert.equal(after.autoLinkEligible, false);
  const newLogin = await f.call('sign-in/username', { username: 'lifecycle_user', password }); const result = await json(newLogin); assert.equal(result.user.id, identity.user.id);
  const newClaims = await claimsFor(f, cookieOf(newLogin)); assert.equal(newClaims[SECURITY_CLAIM], after.version); assert.equal(newClaims[LINK_CLAIM], false);
 } finally { await f.close(); }
});
