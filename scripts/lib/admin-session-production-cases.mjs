import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

/** Same scenario for default DB state and the explicitly selected Redis Compose overlay. */
export async function runAdminSessionProductionCases({ browser, origin, request, check, values }) {
  const contexts = [];
  const account = 'sessions_' + randomBytes(4).toString('hex');
  const password = randomBytes(24).toString('base64url'), replacement = randomBytes(24).toString('base64url');
  values.push(password, replacement);
  const created = await request('users', 'POST', { account, password });
  const create = async () => { const context = await browser.newContext({ ignoreHTTPSErrors: true }); contexts.push(context); return context; };
  const post = (context, path, data = {}) => context.request.post(origin + '/api/' + path, { headers: { Origin: origin }, data });
  const cookie = async context => { const value = (await context.cookies()).find(item => item.name === 'mosaic_admin_session').value; values.push(value); return value; };
  const claims = value => JSON.parse(Buffer.from(decodeURIComponent(value).split('.')[1], 'base64url').toString());
  const replay = (context, value) => context.request.get(origin + '/api/me', { headers: { Cookie: 'mosaic_admin_session=' + value } });
  const first = await create(), second = await create();
  let revoked;
  try {
    await check('production administrator sessions have independent sid; current logout revokes replay without ending the other device', async () => {
      for (const context of [first, second]) assert.equal((await post(context, 'session', { account, password })).status(), 200);
      const a = await cookie(first), b = await cookie(second);
      assert.notEqual(claims(a).sid, claims(b).sid);
      const before = await (await first.request.get(origin + '/api/session')).json();
      assert.equal((await post(first, 'session/refresh')).status(), 200);
      assert.equal(claims(await cookie(first)).sid, claims(a).sid);
      assert.deepEqual(await (await first.request.get(origin + '/api/session')).json(), before);
      const logout = await first.request.delete(origin + '/api/session', { headers: { Origin: origin } });
      assert.equal((await logout.json()).revocation, 'confirmed');
      assert.equal((await replay(first, a)).status(), 401);
      assert.equal((await second.request.get(origin + '/api/me')).status(), 200);
    });
    await check('production temporary-password reset admits only recovery; first change consumes the old identity and restores workspace access', async () => {
      const reset = await request('users/' + created.id + '/reset-password', 'POST', {});
      values.push(reset.temporaryPassword); assert.equal(reset.requiresPasswordChange, true); assert(reset.expiresAt > Date.now());
      assert.equal((await second.request.get(origin + '/api/me')).status(), 401);
      const login = await post(first, 'session', { account, password: reset.temporaryPassword });
      assert.equal(login.status(), 200); assert.equal((await login.json()).state, 'recovery');
      const recoveryCookie = await cookie(first);
      assert.equal((await first.request.get(origin + '/api/me')).status(), 403);
      assert.equal(await cookie(first), recoveryCookie);
      assert.equal((await post(first, 'session/recovery', { newPassword: replacement })).status(), 200);
      assert.equal((await first.request.get(origin + '/api/me')).status(), 200);
      assert.equal((await first.request.get(origin + '/api/session', { headers: { Cookie: 'mosaic_admin_session=' + recoveryCookie } })).status(), 401);
      // The explicit replay response expires that caller's jar; establish a new normal identity.
      assert.equal((await post(first, 'session', { account, password: replacement })).status(), 200);
    });
    await check('production all-device logout revokes both sid identities and preserves the deployment owner', async () => {
      assert.equal((await post(second, 'session', { account, password: replacement })).status(), 200);
      const a = await cookie(first), b = await cookie(second);
      const response = await post(first, 'session/logout-all'); assert.equal(response.status(), 200); assert.equal((await response.json()).revocation, 'confirmed');
      assert.equal((await replay(first, a)).status(), 401); assert.equal((await replay(second, b)).status(), 401);
      assert((await request('me')).id);
      revoked = [a, b];
      assert.equal((await post(second, 'session', { account, password: replacement })).status(), 200);
    });
    return {
      verifyPersistent: async () => {
        for (const value of revoked) assert.equal((await replay(first, value)).status(), 401);
        assert.equal((await second.request.get(origin + '/api/me')).status(), 200);
      },
    };
  } catch (error) { for (const context of contexts) await context.close(); throw error; }
}
