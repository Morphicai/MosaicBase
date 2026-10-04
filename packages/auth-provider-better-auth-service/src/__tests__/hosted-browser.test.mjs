import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { setup, mailConfig, smsConfig, claimsFor } from './common-support.mjs';
import { METHOD_CLAIM } from '../method-catalog.mjs';

// Labels verified using a live Playwright ariaSnapshot on 2026-10-04.
test('hosted UI switches methods, signs in with OTP and registers/authenticates/deletes a Passkey', { timeout: 60000 }, async () => {
  const f = await setup({ hostname: 'localhost' }); let browser;
  try {
    browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined, headless: true });
    await f.change('delivery-mail', mailConfig); await f.change('delivery-sms', smsConfig);
    for (const method of ['username', 'email-otp', 'magic-link', 'phone-otp', 'passkey']) await f.change(method, { enabled: true });
    const page = await browser.newPage(), cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await page.goto(f.baseURL + '/login');
    await page.getByLabel('选择登录方式').selectOption('phone-otp'); await page.getByLabel('手机号（含国家码）').waitFor();
    assert.equal(await page.getByLabel('邮箱', { exact: true }).count(), 0);
    await page.getByLabel('选择登录方式').selectOption('email'); await page.getByLabel('邮箱', { exact: true }).waitFor(); assert.equal(await page.getByLabel('手机号（含国家码）').count(), 0);
    await page.getByLabel('选择登录方式').selectOption('email-otp');
    await page.getByLabel('邮箱', { exact: true }).fill('browser@example.test'); await page.getByRole('button', { name: '发送验证码', exact: true }).click();
    await page.getByLabel('验证码', { exact: true }).fill(f.messages.at(-1).text.match(/\b\d{6}\b/)[0]);
    await page.getByRole('button', { name: '验证并登录', exact: true }).click(); await page.waitForURL('**/account');
    await page.getByRole('button', { name: '添加通行密钥' }).click(); await page.getByText('通行密钥已添加。', { exact: true }).waitFor();
    await page.getByRole('button', { name: '退出此认证来源' }).click(); await page.waitForURL('**/login');
    await page.getByLabel('选择登录方式').selectOption('passkey'); await page.getByRole('button', { name: '使用通行密钥登录' }).click();
    await page.waitForURL('**/account'); await page.getByText('我的通行密钥', { exact: false }).waitFor();
    const cookie = (await page.context().cookies()).map(item => item.name + '=' + item.value).join('; ');
    assert.equal((await claimsFor(f, cookie))[METHOD_CLAIM], 'passkey');
    await mkdir('../../.dev/auth-acceptance', { recursive: true }); await page.screenshot({ path: '../../.dev/auth-acceptance/better-common-passkey.png', fullPage: true });
    await page.getByRole('button', { name: '删除', exact: true }).click(); await page.getByText('尚未添加通行密钥', { exact: true }).waitFor();
    assert.equal(f.provider.database.prepare('SELECT COUNT(*) AS n FROM op_ba_passkey').get().n, 0);
  } finally { await browser?.close(); await f.close(); }
});

// Verified labels from the supplier account page on 2026-10-04.
test('passwordless mailbox user establishes username/password through the hosted account UI', { timeout: 60000 }, async () => {
 const f = await setup({ hostname: 'localhost' }); let browser;
 try {
  await f.change('delivery-mail', mailConfig); await f.change('email-otp', { enabled: true }); await f.change('username', { enabled: true });
  browser = await chromium.launch({ channel: process.platform === 'darwin' ? 'chrome' : undefined, headless: true }); const page = await browser.newPage();
  await page.goto(f.baseURL + '/login?optimus_method=email-otp');
  await page.getByLabel('邮箱', { exact: true }).fill('passwordless@example.test'); await page.getByRole('button', { name: '发送验证码', exact: true }).click();
  await page.getByLabel('验证码', { exact: true }).fill(f.messages.at(-1).text.match(/\b\d{6}\b/)[0]); await page.getByRole('button', { name: '验证并登录' }).click(); await page.waitForURL('**/account');
  assert.equal(await page.getByRole('button', { name: '保存用户名', exact: true }).count(), 0);
  await page.getByLabel('用户名', { exact: true }).fill('passwordless_user'); await page.getByLabel('设置密码', { exact: true }).fill('EstablishedPassword123!'); await page.getByLabel('确认密码', { exact: true }).fill('EstablishedPassword123!');
  await page.getByRole('button', { name: '设置密码并重新登录' }).click(); await page.waitForURL('**/login?optimus_method=username');
  await page.getByLabel('用户名', { exact: true }).fill('passwordless_user'); await page.getByLabel('密码', { exact: true }).fill('EstablishedPassword123!'); await page.getByRole('button', { name: '登录', exact: true }).click(); await page.waitForURL('**/account');
  await page.getByRole('button', { name: '保存用户名', exact: true }).waitFor();
  assert.equal(f.provider.database.prepare('SELECT COUNT(*) AS n FROM op_ba_user').get().n, 1);
 } finally { await browser?.close(); await f.close(); }
});
