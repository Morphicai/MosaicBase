import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

/** Runs against the caller's isolated production Core/Admin; never uses saved browser state. */
export async function runAdminSessionAcceptance({ browser, origin, apiOrigin, account, password, artifacts, check, expect, restartCore, stopCore, startCore, io }) {
  const contexts = [];
  const context = async () => { const value = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); contexts.push(value); return value; };
  const post = (target, path, data = {}) => target.request.post(origin + '/api/' + path, { headers: { Origin: origin }, data });
  const token = async target => decodeURIComponent((await target.cookies()).find(cookie => cookie.name === 'mosaic_admin_session').value);
  const claims = value => JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString());
  const core = (path, value, method = 'GET', data) => fetch(apiOrigin + '/api/' + path, { method, headers: { Authorization: 'Bearer ' + value, ...(data ? { 'Content-Type': 'application/json' } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
  const rejectSocket = value => new Promise((yes, no) => {
    const socket = io(apiOrigin + '/ws', { auth: { token: value }, transports: ['websocket'], reconnection: false, timeout: 4000 });
    const timer = setTimeout(() => { socket.close(); no(Error('Socket rejection timed out')); }, 6000);
    socket.once('connect', () => { clearTimeout(timer); socket.close(); no(Error('Restricted socket was accepted')); });
    socket.once('connect_error', () => { clearTimeout(timer); socket.close(); yes(); });
  });
  try {
    const owner = await context();
    assert.equal((await post(owner, 'preferences', { locale: 'en-US' })).status(), 200);
    assert.equal((await post(owner, 'session', { account, password })).status(), 200);
    const memberAccount = 'session_' + randomBytes(5).toString('hex'), initialPassword = randomBytes(24).toString('base64url');
    assert.equal((await post(owner, 'users', { account: memberAccount, password: initialPassword })).status(), 200);
    const devices = [await context(), await context()];
    for (const device of devices) {
      await post(device, 'preferences', { locale: 'en-US' });
      assert.equal((await post(device, 'session', { account: memberAccount, password: initialPassword })).status(), 200);
    }
    const [first, second] = await Promise.all(devices.map(token));
    await check('production logins create independent server sessions and renewal retains its sid and absolute deadline', async () => {
      assert.notEqual(claims(first).sid, claims(second).sid);
      const before = await (await devices[0].request.get(origin + '/api/session')).json();
      assert.equal((await post(devices[0], 'session/refresh')).status(), 200);
      assert.equal(claims(await token(devices[0])).sid, claims(first).sid);
      assert.deepEqual(await (await devices[0].request.get(origin + '/api/session')).json(), before);
    });
    await check('production current logout rejects replay, survives restart, and preserves the other device', async () => {
      const response = await devices[0].request.delete(origin + '/api/session', { headers: { Origin: origin } });
      assert.equal(response.status(), 200); assert.equal((await response.json()).revocation, 'confirmed');
      assert.equal((await core('user/me', first)).status, 401);
      await restartCore();
      assert.equal((await core('user/me', first)).status, 401);
      assert.equal((await devices[1].request.get(origin + '/api/me')).status(), 200);
      await rejectSocket(first);
    });
    const ownerPage = await owner.newPage();
    await ownerPage.goto(origin + '/users');
    const row = ownerPage.getByRole('row').filter({ hasText: memberAccount });
    await row.getByRole('button', { name: 'Reset password', exact: true }).click();
    await ownerPage.getByRole('dialog').getByRole('button', { name: 'Confirm reset', exact: true }).click();
    const temporaryInput = ownerPage.getByLabel('Temporary password', { exact: true });
    await expect(temporaryInput).toBeVisible();
    const temporaryPassword = await temporaryInput.inputValue();
    assert.match(temporaryPassword, /^[A-Za-z0-9_-]{32}$/);
    await expect(ownerPage.getByRole('dialog')).toContainText('expires');
    await ownerPage.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();
    const recoveryPage = await devices[0].newPage();
    recoveryPage.setDefaultTimeout(20000);
    await recoveryPage.goto(origin + '/login');
    await recoveryPage.getByLabel('Account', { exact: true }).fill(memberAccount);
    await recoveryPage.getByLabel('Password', { exact: true }).fill(temporaryPassword);
    await recoveryPage.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(recoveryPage).toHaveURL(origin + '/recover');
    const restricted = await token(devices[0]);
    await check('production reset revokes the old device and only permits a bounded recovery session with no business or WS access', async () => {
      assert.equal((await core('user/me', second)).status, 401);
      const status = await (await devices[0].request.get(origin + '/api/session')).json();
      assert.equal(status.purpose, 'password-change'); assert(status.expiresAt <= Date.now() + 900000);
      assert.equal((await devices[0].request.get(origin + '/api/me')).status(), 403);
      assert.equal(await token(devices[0]), restricted, 'business rejection must preserve the recovery Cookie');
      for (const path of ['update/token', 'auth/embed/mosaic-admin/session', 'auth/admin/logout-all']) assert.equal((await core(path, restricted, 'POST', {})).status, 401);
      await rejectSocket(restricted);
      await recoveryPage.goto(origin + '/'); await expect(recoveryPage).toHaveURL(origin + '/recover');
    });
    await check('recovery supports English, Chinese, dark theme, 360px and keyboard without persisting credentials', async () => {
      await expect(recoveryPage.getByRole('heading', { name: 'Set a new password', exact: true })).toBeVisible();
      await recoveryPage.screenshot({ path: join(artifacts, 'recovery-en-desktop.png'), fullPage: true });
      await recoveryPage.setViewportSize({ width: 360, height: 780 });
      await recoveryPage.getByRole('combobox', { name: 'Interface language', exact: true }).click();
      await recoveryPage.getByRole('option', { name: '简体中文', exact: true }).click();
      await expect(recoveryPage.getByRole('heading', { name: '设置新密码', exact: true })).toBeVisible();
      await recoveryPage.getByRole('button', { name: '切换主题', exact: true }).click();
      await expect(recoveryPage.locator('html')).toHaveClass(/dark/);
      await recoveryPage.getByLabel('新密码', { exact: true }).focus(); await recoveryPage.keyboard.press('Tab');
      assert.equal(await recoveryPage.locator('[name=confirmation]').evaluate(element => element === document.activeElement), true);
      assert(await recoveryPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.equal(await recoveryPage.evaluate(() => '__harness_fe_client__' in window), false);
      const storage = await recoveryPage.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
      for (const secret of [initialPassword, temporaryPassword, restricted]) assert(!storage.includes(secret));
      await recoveryPage.screenshot({ path: join(artifacts, 'recovery-zh-dark-mobile.png'), fullPage: true });
    });
    const nextPassword = randomBytes(24).toString('base64url');
    await check('keyboard recovery saves a different password, consumes the old identity and opens the real workspace', async () => {
      await recoveryPage.locator('[name=newPassword]').fill(nextPassword); await recoveryPage.locator('[name=confirmation]').fill('different-value');
      await recoveryPage.getByRole('button', { name: '保存密码并继续', exact: true }).click();
      await expect(recoveryPage.locator('form').getByRole('alert')).toBeVisible();
      await recoveryPage.locator('[name=confirmation]').fill(nextPassword);
      await recoveryPage.getByRole('button', { name: '保存密码并继续', exact: true }).focus(); await recoveryPage.keyboard.press('Enter');
      await expect(recoveryPage).toHaveURL(origin + '/');
      assert.equal((await devices[0].request.get(origin + '/api/me')).status(), 200);
      assert.equal((await core('auth/admin/session', restricted)).status, 401);
      assert.equal((await core('auth/admin/recovery', restricted, 'POST', { newPassword: nextPassword })).status, 401);
    });
    await post(devices[1], 'session', { account: memberAccount, password: nextPassword });
    const other = await token(devices[1]);
    await check('all-device logout uses the real confirmation dialog and revokes both devices and a second tab', async () => {
      const tab = await devices[0].newPage(); await tab.goto(origin + '/personal');
      await recoveryPage.goto(origin + '/personal');
      await recoveryPage.getByRole('button', { name: '退出全部设备', exact: true }).click();
      const dialog = recoveryPage.getByRole('alertdialog'); await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal((await devices[1].request.get(origin + '/api/me')).status(), 200);
      await recoveryPage.getByRole('button', { name: '退出全部设备', exact: true }).click();
      await recoveryPage.getByRole('alertdialog').getByRole('button', { name: '撤销全部会话', exact: true }).click();
      await expect(recoveryPage).toHaveURL(origin + '/login');
      assert.equal((await core('user/me', other)).status, 401);
      await tab.reload(); await expect(tab).toHaveURL(origin + '/login');
      assert.equal((await owner.request.get(origin + '/api/me')).status(), 200);
    });
    await check('when production Core is offline logout clears only local state and displays unconfirmed revocation', async () => {
      assert.equal((await post(devices[1], 'session', { account: memberAccount, password: nextPassword })).status(), 200);
      const stillLive = await token(devices[1]);
      await stopCore();
      const response = await devices[1].request.delete(origin + '/api/session', { headers: { Origin: origin } });
      assert.equal(response.status(), 503); assert.equal((await response.json()).localSignedOut, true);
      assert(!(await devices[1].cookies()).some(cookie => cookie.name === 'mosaic_admin_session'));
      await startCore();
      assert.equal((await core('user/me', stillLive)).status, 200, 'offline logout must not claim the still-live server identity was revoked');
      const loginPage = await devices[1].newPage(); await loginPage.goto(origin + '/login?logout=unconfirmed');
      await expect(loginPage.getByRole('status')).toContainText('could not confirm revocation');
      assert.equal((await core('auth/admin/logout', stillLive, 'POST')).status, 200);
      await loginPage.screenshot({ path: join(artifacts, 'logout-revocation-unconfirmed.png'), fullPage: true });
    });
  } finally { for (const value of contexts) await value.close(); }
}
