import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';

export async function runUsersAcceptance({ page, browser, origin, apiPort, root, artifacts, password, check, chooseLanguage }) {
  page.setDefaultTimeout(20000);
  await chooseLanguage(page, 'en-US');
  const dialog = () => page.getByRole('dialog');
  const roleName = 'Acceptance reader';
  const account = 'acceptance_operator';
  const roleRow = () => page.locator('tr').filter({ hasText: roleName });
  const userRow = () => page.locator('tr').filter({ hasText: account });
  const save = async () => { await dialog().getByRole('button', { name: 'Save', exact: true }).click(); await dialog().waitFor({ state: 'hidden' }); };
  const signIn = async (target, value, destination = '/') => { await target.goto(origin + '/login'); await target.locator('[name=account]').fill(account); await target.locator('[name=password]').fill(value);  await target.getByRole('button', { name: /^(登录|Sign in)$/ }).click(); await target.waitForURL(origin + destination); };
  await page.goto(origin + '/roles'); await page.getByRole('button', { name: 'New role', exact: true }).click();
  await dialog().getByLabel('Name', { exact: true }).fill(roleName); await dialog().getByRole('button', { name: 'Create', exact: true }).click(); await dialog().waitFor({ state: 'hidden' });
  await check('role creation persists an empty role and editing persists its description', async () => {
    await roleRow().waitFor(); await roleRow().getByRole('button', { name: `Edit ${roleName}`, exact: true }).click(); await dialog().getByLabel('Note', { exact: true }).fill('Browser lifecycle'); await save(); await roleRow().getByText('Browser lifecycle', { exact: true }).waitFor();
  });
  await roleRow().getByRole('button', { name: 'Permissions', exact: true }).click();
  await dialog().getByRole('checkbox', { name: 'platform:user:read', exact: true }).check(); await dialog().getByRole('checkbox', { name: 'platform:i18n:read', exact: true }).check();
  await dialog().getByRole('button', { name: 'Save permissions', exact: true }).click(); await dialog().waitFor({ state: 'hidden' });
  await check('role permission UI writes concrete grants and reads them back', async () => {
    await roleRow().getByRole('button', { name: 'Permissions', exact: true }).click(); assert.equal(await dialog().getByRole('checkbox', { name: 'platform:i18n:read', exact: true }).isChecked(), true); await dialog().getByRole('button', { name: 'Cancel', exact: true }).click();
  });
  await page.goto(origin + '/users'); await page.getByRole('button', { name: 'New account', exact: true }).click();
  await dialog().getByLabel('Account', { exact: true }).fill(account); await dialog().getByLabel('Password', { exact: true }).fill(password);
  await dialog().getByRole('button', { name: 'Create', exact: true }).click(); await dialog().waitFor({ state: 'hidden' });
  await check('account creation succeeds with optional name and contact fields empty', async () => { await userRow().waitFor(); });
  const records = await (await page.request.get(origin + '/api/users?account=' + account)).json(); const userId = records.items[0].id;
  const bind = async checked => { await userRow().getByRole('button', { name: `Edit ${account}`, exact: true }).click(); await dialog().getByRole('checkbox', { name: roleName, exact: true }).setChecked(checked); await save(); };
  await bind(true);
  await check('editing opens existing role selections and keeps bindings when saving a name', async () => {
    await userRow().getByRole('button', { name: `Edit ${account}`, exact: true }).click(); assert.equal(await dialog().getByRole('checkbox', { name: roleName, exact: true }).isChecked(), true); await dialog().getByLabel('Name', { exact: true }).fill('Acceptance operator'); await save(); await userRow().getByText(roleName, { exact: true }).waitFor();
  });
  await userRow().getByRole('button', { name: `Edit ${account}`, exact: true }).click(); await dialog().getByLabel('Name', { exact: true }).fill('Unsaved operator');
  await page.route('**/api/users/' + userId, route => route.request().method() === 'PUT' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'unavailable' }) }) : route.continue(), { times: 1 });
  await dialog().getByRole('button', { name: 'Save', exact: true }).click();
  await check('failed account updates preserve the edited form and role choices', async () => { await dialog().getByRole('alert').waitFor(); assert.equal(await dialog().getByLabel('Name', { exact: true }).inputValue(), 'Unsaved operator'); assert.equal(await dialog().getByRole('checkbox', { name: roleName, exact: true }).isChecked(), true); await dialog().getByRole('button', { name: 'Cancel', exact: true }).click(); });
  const member = await browser.newContext(); const memberPage = await member.newPage(); await signIn(memberPage, password); await chooseLanguage(memberPage, 'en-US'); await memberPage.goto(origin + '/users');
  await check('user-read without role-read opens the accounts page without write controls', async () => { await memberPage.getByRole('main').getByText('Acceptance operator', { exact: true }).waitFor(); assert.equal(await memberPage.getByRole('button', { name: 'New account', exact: true }).count(), 0); assert.equal((await memberPage.request.get(origin + '/api/roles')).status(), 403); });
  const oldCookie = (await member.cookies()).find(cookie => cookie.name === 'mosaic_admin_session'); const staleToken = decodeURIComponent(oldCookie.value);
  await bind(false); await memberPage.goto(origin + '/i18n');
  await check('removing a role takes effect on the actual member without restarting Core', async () => { assert.equal((await memberPage.request.get(origin + '/api/i18n/namespaces')).status(), 403); });
  await bind(true); await userRow().getByRole('button', { name: 'Disabled', exact: true }).click();
  await check('disabling an administrator rejects the existing browser identity', async () => { await userRow().getByRole('button', { name: 'Enabled', exact: true }).waitFor(); assert.equal((await memberPage.request.get(origin + '/api/me')).status(), 401); });
  await userRow().getByRole('button', { name: 'Enabled', exact: true }).click();
  await check('reenabling an administrator requires fresh login and does not revive an old token', async () => { await userRow().getByRole('button', { name: 'Disabled', exact: true }).waitFor(); const response = await fetch(`http://127.0.0.1:${apiPort}/api/user/me`, { headers: { Authorization: 'Bearer ' + staleToken } }); assert.equal(response.status, 401); });
  await signIn(memberPage, password); await userRow().getByRole('button', { name: 'Reset password', exact: true }).click();
  await check('password reset requires explicit confirmation and cancelling performs no reset', async () => { await dialog().getByRole('button', { name: 'Confirm reset', exact: true }).waitFor(); await dialog().getByRole('button', { name: 'Cancel', exact: true }).click(); assert.equal((await memberPage.request.get(origin + '/api/me')).status(), 200); });
  await userRow().getByRole('button', { name: 'Reset password', exact: true }).click(); await dialog().getByRole('button', { name: 'Confirm reset', exact: true }).click();
  await dialog().getByLabel('Temporary password', { exact: true }).waitFor(); const temporaryPassword = await dialog().getByLabel('Temporary password', { exact: true }).inputValue();
  await check('reset issues a random temporary credential and revokes existing sessions', async () => { assert.equal(/^[A-Za-z0-9_-]{32}$/.test(temporaryPassword), true); assert.equal((await memberPage.request.get(origin + '/api/me')).status(), 401); });
  await dialog().getByRole('button', { name: 'Close', exact: true }).last().click(); await signIn(memberPage, temporaryPassword, '/recover');
  await check('the generated temporary password only opens recovery until a different password is saved', async () => {
    assert.equal((await memberPage.request.get(origin + '/api/me')).status(), 403);
    await memberPage.locator('[name=newPassword]').fill(password); await memberPage.locator('[name=confirmation]').fill(password);
    await memberPage.getByRole('button', { name: /^(Save password and continue|保存密码并继续)$/ }).click(); await memberPage.waitForURL(origin + '/');
    assert.equal((await memberPage.request.get(origin + '/api/me')).status(), 200);
  });
  await page.screenshot({ path: join(artifacts, 'users-en.png'), fullPage: true }); await page.setViewportSize({ width: 360, height: 780 }); await userRow().getByRole('button', { name: `Edit ${account}`, exact: true }).click();
  await check('role editing fits mobile and keeps keyboard focus in its dialog', async () => { await page.keyboard.press('Tab'); assert(await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); });
  await page.screenshot({ path: join(artifacts, 'user-edit-mobile.png'), fullPage: true }); await page.keyboard.press('Escape'); await page.setViewportSize({ width: 1440, height: 1000 });
  await userRow().getByRole('button', { name: 'Delete', exact: true }).click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click(); await page.getByRole('alertdialog').waitFor({ state: 'hidden' });
  await check('deleting an account revokes its actual access and releases role membership', async () => { await userRow().waitFor({ state: 'hidden' }); assert.equal((await memberPage.request.get(origin + '/api/me')).status(), 401); });
  await page.goto(origin + '/roles'); await roleRow().getByRole('button', { name: 'Delete', exact: true }).click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click(); await page.getByRole('alertdialog').waitFor({ state: 'hidden' });
  await check('a role can be removed once its deleted user no longer holds it', async () => { await roleRow().waitFor({ state: 'hidden' }); }); await member.close();

  // Publish an actual native login source and project through the existing UI.
  await chooseLanguage(page, 'zh-CN'); await page.goto(origin + '/auth-providers'); await page.getByRole('button', { name: '接入来源', exact: true }).click(); await dialog().getByRole('combobox', { name: '供应商', exact: true }).click(); await page.getByRole('option', { name: '平台内置认证', exact: true }).click();
  await page.getByLabel('来源名称', { exact: true }).fill('User lifecycle auth'); await page.getByLabel('开放注册', { exact: true }).check(); await page.getByRole('button', { name: '保存来源', exact: true }).click();
  const sourceRow = page.locator('tr').filter({ hasText: 'User lifecycle auth' }); await sourceRow.waitFor(); const connectionKey = (await sourceRow.getAttribute('data-testid')).replace('auth-source-', '');
  await page.getByRole('tab', { name: '高级设置', exact: true }).click(); await page.getByRole('button', { name: '新建目录', exact: true }).click(); await page.getByLabel('目录名称', { exact: true }).fill('User lifecycle directory'); await dialog().getByRole('button', { name: '保存', exact: true }).click(); await page.getByText('User lifecycle directory', { exact: true }).waitFor();
  await page.getByRole('tab', { name: '项目登录', exact: true }).click(); await page.getByRole('button', { name: '新建项目入口', exact: true }).click(); await page.getByLabel('项目名称', { exact: true }).fill('User lifecycle project'); await dialog().getByRole('combobox', { name: '用户目录', exact: true }).click(); await page.getByRole('option', { name: 'User lifecycle directory', exact: true }).click(); await page.getByRole('button', { name: '保存项目', exact: true }).click(); await dialog().waitFor({ state: 'hidden' });
  const realmKey = await page.locator('code').filter({ hasText: 'project-' }).innerText(); await sourceRow.getByRole('button', { name: '发布设置', exact: true }).click(); await page.getByRole('button', { name: '发布', exact: true }).click(); await dialog().waitFor({ state: 'hidden' });
  const { createAuthClient } = createRequire(join(root, 'packages/auth-sdk/package.json'))('./dist/index.js'); const clientContext = await browser.newContext();
  const client = createAuthClient({ realmKey, transport: { async request(input) { const response = await clientContext.request.fetch(`http://127.0.0.1:${apiPort}/api${input.path}`, { method: input.method, data: input.body }); const body = await response.json(); return response.ok() && body.code === 200 ? { data: body.data, error: null } : { data: null, error: { code: String(body.code || response.status()), message: body.msg || body.message || 'Auth rejected', status: response.status(), retryable: false } }; } } });
  await check('actual AuthSDK registers and signs in a manageable C-end user', async () => { assert.equal((await client.register({ connectionKey, username: 'lifecycle_visitor', password })).error, null); assert.equal((await client.signInWithPassword({ connectionKey, identifier: { kind: 'username', value: 'lifecycle_visitor' }, password })).error, null); assert((await client.getUser()).data.user); });
  await page.goto(origin + '/client-users'); const visitor = page.locator('tr').filter({ hasText: 'lifecycle_visitor' }); await visitor.getByRole('button', { name: '详情', exact: true }).click();
  await check('the admin detail dialog reads the actual registered client profile', async () => { await dialog().getByText('lifecycle_visitor', { exact: true }).first().waitFor(); await dialog().getByRole('button', { name: '关闭', exact: true }).last().click(); });
  await visitor.getByRole('button', { name: '停用', exact: true }).click();
  await check('banning the C-end user is reflected by an actual fresh AuthSDK session query', async () => { await visitor.getByRole('button', { name: '启用', exact: true }).waitFor(); const result = await client.getUser(); assert(result.error || result.data.user === null); const protectedRead = await clientContext.request.get(`http://127.0.0.1:${apiPort}/api/client-user/me`); assert.equal(protectedRead.status(), 401); });
  await visitor.getByRole('button', { name: '启用', exact: true }).click();
  await check('reenabling the client allows real password sign-in again', async () => { await visitor.getByRole('button', { name: '停用', exact: true }).waitFor(); const result = await client.signInWithPassword({ connectionKey, identifier: { kind: 'username', value: 'lifecycle_visitor' }, password }); assert.equal(result.error, null); assert(result.data.user); });
  await page.screenshot({ path: join(artifacts, 'client-users-zh.png'), fullPage: true }); await clientContext.close(); await page.goto(origin + '/i18n?namespace=portal');
}
