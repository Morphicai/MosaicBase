import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportPKCS8, decodeJwt } from 'jose';
import { METHOD_CATALOG, METHOD_CLAIM, REVISION_CLAIM } from '../method-catalog.mjs';
import { setup, mailConfig, smsConfig, cookieOf, claimsFor } from './common-support.mjs';
const body = async response => { const data = await response.json(); assert.equal(response.status, 200, JSON.stringify(data)); return data; };
const otp = message => message.match(/\b\d{6}\b/)[0];

test('all 18 social methods use actual library authorization with provider-specific configuration', async () => {
  const fixture = await setup(), { provider, change, call, baseURL } = fixture;
  try {
    const pair = await generateKeyPair('ES256', { extractable: true });
    for (const definition of METHOD_CATALOG.filter(item => item.social)) {
      const input = { enabled: true, ...Object.fromEntries(definition.fields.map(field => [field.key, field.default || 'fixture-' + field.key])) };
      if (definition.key === 'apple') Object.assign(input, { teamId: 'ABCDEFGHIJ', keyId: 'KLMNOPQRST', privateKey: await exportPKCS8(pair.privateKey) });
      await change(definition.key, input);
      const data = await body(await call('sign-in/social', { provider: definition.key, callbackURL: baseURL + '/account' })), url = new URL(data.url);
      assert.equal(url.protocol, 'https:'); assert.ok(url.searchParams.get('state'));
      assert.equal(url.searchParams.get('redirect_uri'), baseURL + '/api/auth/callback/' + definition.key);
      if (definition.key === 'tiktok') assert.equal(url.searchParams.get('client_key'), 'fixture-clientKey');
      if (definition.key === 'wechat') assert.equal(url.searchParams.get('appid'), 'fixture-clientId');
      if (definition.key === 'apple') {
        assert.equal(url.searchParams.get('response_mode'), 'form_post');
        const claims = decodeJwt(provider.auth.options.socialProviders.apple.clientSecret);
        assert.equal(claims.iss, 'ABCDEFGHIJ'); assert.ok(claims.exp - claims.iat <= 86400);
      }
    }
    assert.equal(provider.publicMethods().methods.filter(method => method.interaction === 'social').length, 18);
    const output = JSON.stringify(await provider.readSettings()); assert.ok(!output.includes('fixture-clientSecret')); assert.ok(!output.includes('BEGIN PRIVATE KEY'));
  } finally { await fixture.close(); }
});

test('email OTP and Magic Link complete authentication and signed method claims; replay is rejected', async () => {
  const fixture = await setup(), { change, call, messages, provider, baseURL } = fixture;
  try {
    await assert.rejects(change('email-otp', { enabled: true }), /邮件/);
    await change('delivery-mail', mailConfig); await change('email-otp', { enabled: true }); await change('magic-link', { enabled: true });
    const email = 'otp@example.test';
    await body(await call('email-otp/send-verification-otp', { email, type: 'sign-in' })); const code = otp(messages.at(-1).text);
    assert.ok((await call('sign-in/email-otp', { email, otp: 'not-the-code' })).status >= 400);
    const signed = await call('sign-in/email-otp', { email, otp: code, authMethod: 'google' }); const result = await body(signed); assert.equal(result.user.emailVerified, true);
    const claims = await claimsFor(fixture, cookieOf(signed)); assert.equal(claims[METHOD_CLAIM], 'email-otp');
    assert.equal(claims[REVISION_CLAIM], provider.publicMethods().methods.find(method => method.methodKey === 'email-otp').revision);
    assert.ok((await call('sign-in/email-otp', { email, otp: code })).status >= 400);
    await body(await call('sign-in/magic-link', { email, callbackURL: baseURL + '/account' }));
    const url = new URL(messages.at(-1).text.match(/https?:\/\/[^\s]+/)[0]);
    const magic = await fetch(url, { redirect: 'manual' }); assert.equal(magic.status, 302); assert.equal(new URL(magic.headers.get('location')).pathname, '/account');
    const magicClaims = await claimsFor(fixture, cookieOf(magic)); assert.equal(magicClaims[METHOD_CLAIM], 'magic-link'); assert.equal(magicClaims.sub, claims.sub);
    const reused = await fetch(url, { redirect: 'manual' }); assert.ok(!cookieOf(reused).includes('session_token=')); assert.ok(reused.headers.get('location').includes('error='));
    const before = claims[REVISION_CLAIM]; await change('delivery-mail', { enabled: false });
    assert.ok(!provider.publicMethods().methods.some(method => method.methodKey === 'email-otp'));
    assert.ok(provider.publicMethods().methods.some(method => method.methodKey === 'email'));
    await change('delivery-mail', { enabled: true }); assert.notEqual(provider.publicMethods().methods.find(method => method.methodKey === 'email-otp').revision, before);
  } finally { await fixture.close(); }
});

test('phone OTP uses Twilio and creates verified account with phone method evidence', async () => {
  const fixture = await setup(), { change, call, sms } = fixture;
  try {
    await assert.rejects(change('phone-otp', { enabled: true }), /短信/);
    await change('delivery-sms', smsConfig); await change('phone-otp', { enabled: true });
    assert.ok((await call('phone-number/send-otp', { phoneNumber: '12345' })).status >= 400);
    const phoneNumber = '+15005550007'; await body(await call('phone-number/send-otp', { phoneNumber }));
    assert.equal(new URL(sms[0].url).hostname, 'api.twilio.com'); assert.equal(sms[0].init.body.get('To'), phoneNumber);
    const code = otp(sms[0].init.body.get('Body')), signed = await call('phone-number/verify', { phoneNumber, code });
    const result = await body(signed); assert.equal(result.user.phoneNumberVerified, true);
    assert.equal((await claimsFor(fixture, cookieOf(signed)))[METHOD_CLAIM], 'phone-otp');
    assert.ok((await call('phone-number/verify', { phoneNumber, code })).status >= 400);
  } finally { await fixture.close(); }
});

test('username registration, verification and reset work with independent login switches', async () => {
  const fixture = await setup(), { change, call, messages, baseURL } = fixture;
  try {
    await change('delivery-mail', mailConfig); await change('email', { enabled: false, requireVerification: true, recoveryEnabled: true }); await change('username', { enabled: true });
    const email = 'user@example.test', username = 'common_user', password = 'PasswordBefore123!';
    const registration = await body(await call('sign-up/email', { email, username, name: 'User', password, callbackURL: baseURL + '/login' })); assert.equal(registration.token, null);
    assert.ok((await call('sign-in/username', { username, password })).status >= 400);
    assert.equal((await fetch(new URL(messages.at(-1).text.match(/https?:\/\/[^\s]+/)[0]), { redirect: 'manual' })).status, 302);
    const signed = await call('sign-in/username', { username, password }); await body(signed);
    assert.equal((await claimsFor(fixture, cookieOf(signed)))[METHOD_CLAIM], 'username');
    assert.ok((await call('sign-in/email', { email, password })).status >= 400);
    await body(await call('request-password-reset', { email, redirectTo: baseURL + '/reset-password' }));
    const resetRedirect = await fetch(new URL(messages.at(-1).text.match(/https?:\/\/[^\s]+/)[0]), { redirect: 'manual' }); assert.equal(resetRedirect.status, 302);
    const token = new URL(resetRedirect.headers.get('location')).searchParams.get('token'); assert.ok(token);
    await body(await call('reset-password', { token, newPassword: 'PasswordAfter123!' }));
    assert.ok((await call('sign-in/username', { username, password })).status >= 400);
    await body(await call('sign-in/username', { username, password: 'PasswordAfter123!' }));
    await change('delivery-mail', { enabled: false });
    // Disabling methods must remain possible after a dependency is switched off.
    await change('email', { enabled: false, requireVerification: true, recoveryEnabled: true });
    await change('username', { enabled: false });
  } finally { await fixture.close(); }
});

test('accepted OTP request is not authentication when delivery fails; IP origins cannot enable Passkey', async () => {
  const fixture = await setup({ mailTransport: { sendMail: async () => { throw Error('fixture transport refused'); } } });
  try {
    await assert.rejects(fixture.change('passkey', { enabled: true }), /hostname/);
    assert.ok(!fixture.provider.publicMethods().methods.some(method => method.methodKey === 'passkey'));
    await fixture.change('delivery-mail', mailConfig); await fixture.change('email-otp', { enabled: true });
    const response = await fixture.call('email-otp/send-verification-otp', { email: 'delivery@example.test', type: 'sign-in' });
    // Better Auth deliberately accepts OTP requests without revealing account/delivery state.
    assert.equal(response.status, 200); assert.ok(!cookieOf(response).includes('session_token='));
    assert.equal(fixture.provider.database.prepare('SELECT COUNT(*) AS n FROM op_ba_session').get().n, 0);
  } finally { await fixture.close(); }
});
