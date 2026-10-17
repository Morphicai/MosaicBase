/** Observable design checks, using actual browser/Node remoteEntry + chunks. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPrototype } from './server.mjs';
import { initialConfig } from './module-definitions.mjs';

// Uses the repository's existing Playwright, not a hidden global installation.
const require = createRequire(new URL('../../../../package.json', import.meta.url));
const { chromium } = require('playwright');
const root = dirname(fileURLToPath(import.meta.url));
const output = resolve(root, 'artifacts');
await mkdir(output, { recursive: true });
const seed = initialConfig();
seed.apps.website.bindings['auth.identity'] = 'identity'; // Explicit request-scope fixture.
const app = await startPrototype({ configuration: seed }); // Never writes the saved preview.
const browser = await chromium.launch({ headless: process.env.MOSAIC_DEMO_HEADED !== 'true' });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
const pageErrors = [], requests = [], results = [];
page.on('pageerror', error => pageErrors.push(error.message));
page.on('request', request => requests.push(new URL(request.url()).pathname));
const digest = async () => createHash('sha256').update(await readFile(resolve(root, 'dist/browser/shell/remoteEntry.js'))).digest('hex');
const originalShell = await digest();
const headers = { 'Content-Type': 'application/json', 'X-Mosaic-Prototype-Admin': 'local-demo' };
async function admin(path, body) {
  const response = await fetch(app.origin + path, { method: body ? 'POST' : 'GET', headers,
    ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}
const binding = (application, capability, moduleKey) => admin(`/demo-admin/apps/${application}/binding`, { capability, moduleKey });
const check = async (name, run) => { await run(); results.push({ name, passed: true }); console.log(`PASS ${name}`); };
async function message(provider) {
  await page.waitForFunction(expected => document.querySelector('#provider')?.textContent.includes(expected), provider);
}
async function pick(key) {
  await page.locator(`[data-module="${key}"]`).click();
  await page.getByRole('button', { name: '保存当前应用映射', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '已保存；当前页面' }).waitFor();
}
async function restart(provider) {
  await page.getByRole('button', { name: '重新启动应用', exact: true }).click();
  if (provider) await message(provider);
}
async function storageValue(value) {
  await page.getByLabel('当前应用的偏好值').fill(value);
  await page.getByRole('button', { name: '写入', exact: true }).click();
  assert.equal(await page.locator('#storage-result').textContent(), value);
}

try {
  await check('浏览器实际加载Shell、基础MF和默认领域MF，无Auth请求', async () => {
    await page.goto(app.origin); await message('默认词条 MF');
    for (const key of ['shell', 'http', 'storage', 'messages']) {
      assert(requests.some(path => path === `/mf/browser/${key}/remoteEntry.js`), key);
      assert(requests.some(path => path.startsWith(`/mf/browser/${key}/`) && path.endsWith('.js') && !path.endsWith('remoteEntry.js')), `${key} chunk`);
    }
    assert(requests.includes('/api/messages'));
    assert(!requests.some(path => path.startsWith('/api/auth')));
  });
  await check('同一宿主getSdk复用实例，语言请求各自到达API', async () => {
    assert.equal(await page.evaluate(async () => {
      const [a, b] = await Promise.all([window.mosaicPrototype.shell.getSdk('i18n.messages'), window.mosaicPrototype.shell.getSdk('i18n.messages')]); return a === b;
    }), true);
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await page.getByText('Default provider: compose capabilities for your application.', { exact: true }).waitFor();
    await page.getByRole('button', { name: '中文', exact: true }).click();
    await page.getByText('默认提供者：组合能力，构建自己的应用。', { exact: true }).waitFor();
  });
  await check('保存不热替换；重启后业务调用不变，实际采用自定义MF', async () => {
    await pick('customMessages');
    assert((await page.locator('#provider').innerText()).includes('默认词条 MF'));
    await restart('自定义词条 MF');
    assert(requests.includes('/mf/browser/customMessages/remoteEntry.js'));
    assert(requests.includes('/api/custom-messages'));
    await page.screenshot({ path: resolve(output, 'custom-mf.png'), fullPage: true });
  });
  await check('错误导出明确失败，无默认SDK后备；手动改回恢复', async () => {
    await pick('invalid'); await restart();
    await page.getByText('MF 缺少 createSdk：invalid', { exact: true }).waitFor();
    assert.equal(await page.locator('#provider').textContent(), '');
    await pick('messages'); await restart('默认词条 MF');
  });
  await check('新增业务SDK只登记与绑定，Shell制品未重建', async () => {
    await page.getByRole('button', { name: '登记并绑定偏好 MF', exact: true }).click();
    await page.getByRole('button', { name: '写入', exact: true }).waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('#write').disabled);
    assert(requests.includes('/mf/browser/preferences/remoteEntry.js'));
    assert.equal(await digest(), originalShell);
  });
  await check('storage保留false、0和空串', async () => {
    await storageValue('false'); await storageValue('0'); await storageValue('""'); await storageValue('false');
  });
  await check('两应用映射与storage隔离，清理B不删除A', async () => {
    await page.getByRole('button', { name: '业务工作台 B', exact: true }).click(); await message('默认词条 MF');
    await page.getByRole('button', { name: '登记并绑定偏好 MF', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('#write').disabled);
    assert.equal(await page.locator('#storage-result').textContent(), '偏好 SDK 已接入 · null');
    await storageValue('0'); await page.getByRole('button', { name: '清理本应用范围', exact: true }).click();
    assert.equal(await page.locator('#storage-result').textContent(), 'null');
    await page.getByRole('button', { name: '参考站点 A', exact: true }).click(); await message('默认词条 MF');
    await page.waitForFunction(() => !document.querySelector('#read').disabled);
    await page.getByRole('button', { name: '读取', exact: true }).click();
    assert.equal(await page.locator('#storage-result').textContent(), 'false');
  });
  await check('新增条目/能力别名映射到已部署MF，运行时无需领域分支', async () => {
    const current = await admin('/demo-admin/config');
    await admin('/demo-admin/module', { ...current.modules.preferences, key: 'additionalPreferences', name: '另一个业务提供者条目' });
    await binding('website', 'business.extra-preferences', 'additionalPreferences');
    await page.reload(); await message('默认词条 MF');
    const value = await page.evaluate(async () => {
      const sdk = await window.mosaicPrototype.shell.getSdk('business.extra-preferences'); sdk.set('new-capability'); return sdk.get();
    });
    assert.equal(value, 'new-capability'); assert.equal(await digest(), originalShell);
  });
  await check('停用阻止新实例加载；保存和加载状态分开', async () => {
    const current = await admin('/demo-admin/config');
    await admin('/demo-admin/module', { ...current.modules.messages, enabled: false });
    await page.reload(); await page.getByText('能力未配置或已停用：i18n.messages', { exact: true }).waitFor();
    await admin('/demo-admin/module', current.modules.messages);
    await page.reload(); await message('默认词条 MF');
  });
  await check('Node实际经MF生成HTML；保存不改变启动配置，新宿主采用新映射', async () => {
    const html = await fetch(`${app.origin}/ssr/website`).then(response => response.text());
    assert(html.includes('默认提供者：组合能力')); assert(html.includes('anonymous'));
    assert(app.requests.some(request => request.path === '/mf/node/shell/remoteEntry.js'));
    assert(app.requests.some(request => request.path === '/mf/node/messages/remoteEntry.js'));
    await binding('website', 'i18n.messages', 'customMessages');
    const unchanged = await fetch(`${app.origin}/ssr/website?locale=en-US`).then(response => response.text());
    assert(unchanged.includes('Default provider: compose capabilities'));
    const restarted = await startPrototype({ configuration: await admin('/demo-admin/config') });
    try {
      const custom = await fetch(`${restarted.origin}/ssr/website?locale=en-US`).then(response => response.text());
      assert(custom.includes('Custom provider: replace the module'));
    } finally { await restarted.close(); }
  });
  await check('同一Node MF代码并发用户/匿名SDK实例隔离（身份夹具）', async () => {
    await binding('website', 'auth.identity', 'identity');
    const responses = await Promise.all(['alice', 'bob', ''].map(user => fetch(`${app.origin}/ssr/website?user=${user}`).then(response => response.text())));
    for (const [index, value] of ['alice', 'bob', 'anonymous'].entries()) assert(responses[index].includes(`<p id="ssr-user">${value}</p>`));
  });
  await check('原型管理入口拒绝无演示编辑标记的请求', async () => {
    const response = await fetch(app.origin + '/demo-admin/apps/website/binding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(response.status, 403);
  });
  await check('窄屏无横向溢出，浏览器无未处理异常', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: resolve(output, 'mobile.png'), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(pageErrors, []);
  });
  // Selectors inspected on /react on 2026-10-17; roles/labels match the visible UI.
  await page.setViewportSize({ width: 1440, height: 1100 });
  await check('React入口先预加载，组件useSdk同步消费真实MF，无提前渲染', async () => {
    let resume;
    const held = new Promise(resolve => { resume = resolve; });
    const pattern = '**/mf/browser/userPreferences/mf-manifest.json';
    await page.route(pattern, async route => { await held; await route.continue(); });
    try {
      await page.goto(app.origin + '/react');
      await page.getByRole('status').filter({ hasText: '正在加载页面所需能力' }).waitFor();
      assert.equal(await page.locator('#react-user').count(), 0);
    } finally { resume(); }
    await page.getByText('当前演示身份：anonymous', { exact: true }).waitFor();
    await page.locator('#react-message').filter({ hasText: '默认提供者' }).waitFor();
    await page.unroute(pattern);
    assert(requests.includes('/mf/browser/userPreferences/remoteEntry.js'));
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await page.locator('#react-message').filter({ hasText: 'Default provider' }).waitFor();
    await page.getByRole('button', { name: '中文', exact: true }).click();
    await page.locator('#react-message').filter({ hasText: '默认提供者' }).waitFor();
    await page.screenshot({ path: resolve(output, 'react-preview.png'), fullPage: true });
  });
  await check('切换用户释放旧SDK并清理旧用户缓存，公共偏好保留', async () => {
    await page.getByRole('button', { name: 'Alice', exact: true }).click();
    await page.getByText('当前演示身份：alice', { exact: true }).waitFor();
    await page.getByLabel('当前用户的缓存内容').fill('alice-private');
    await page.getByRole('button', { name: '保存用户缓存', exact: true }).click();
    assert.equal(await page.locator('#personal-result').textContent(), '"alice-private"');
    await page.getByRole('button', { name: '保存公共偏好', exact: true }).click();
    await page.evaluate(async () => {
      window.previousShell = window.mosaicReactPrototype.shell;
      window.previousIdentity = await window.previousShell.getSdk('auth.identity');
    });
    await page.getByRole('button', { name: 'Bob', exact: true }).click();
    await page.getByText('当前演示身份：bob', { exact: true }).waitFor();
    assert.equal(await page.locator('#personal-result').textContent(), 'null');
    assert.equal(await page.locator('#public-result').textContent(), '"compact"');
    assert.deepEqual(await page.evaluate(async () => {
      let closed = false, disposed = false;
      try { await window.previousShell.getSdk('auth.identity'); } catch { closed = true; }
      try { window.previousIdentity.getUser(); } catch { disposed = true; }
      return { closed, disposed, oldKeys: Object.keys(localStorage).filter(key => key.startsWith('mosaic-demo:reactdemo:user:id-alice:')) };
    }), { closed: true, disposed: true, oldKeys: [] });
  });
  await check('退出回到匿名，用户缓存不复活；同用户重启保留当前缓存', async () => {
    await page.getByLabel('当前用户的缓存内容').fill('bob-private');
    await page.getByRole('button', { name: '保存用户缓存', exact: true }).click();
    await page.getByRole('button', { name: '完整应用', exact: true }).click();
    await page.getByText('当前演示身份：bob', { exact: true }).waitFor();
    assert.equal(await page.locator('#personal-result').textContent(), '"bob-private"');
    await page.getByRole('button', { name: '匿名 / 退出', exact: true }).click();
    await page.getByText('当前演示身份：anonymous', { exact: true }).waitFor();
    assert.equal(await page.locator('#personal-result').textContent(), 'null');
    assert.equal(await page.locator('#public-result').textContent(), '"compact"');
    assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('mosaic-demo:reactdemo:user:id-bob:'))), false);
    await page.getByRole('button', { name: 'Alice', exact: true }).click();
    await page.getByText('当前演示身份：alice', { exact: true }).waitFor();
    assert.equal(await page.locator('#personal-result').textContent(), 'null');
  });
  await check('React加载错误可见，显式重试不暗中后备，恢复正常映射可用', async () => {
    await page.getByRole('button', { name: '模拟错误实现', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'MF 缺少 createSdk：invalid' }).waitFor();
    assert.equal(await page.locator('#react-message').count(), 0);
    const before = await page.locator('#react-trace li').filter({ hasText: '"capability":"i18n.messages","status":"loading"' }).count();
    await page.getByRole('button', { name: '重新尝试', exact: true }).click();
    await page.waitForFunction(count => [...document.querySelectorAll('#react-trace li')].filter(row => row.textContent.includes('"capability":"i18n.messages","status":"loading"')).length > count, before);
    await page.getByRole('alert').filter({ hasText: 'MF 缺少 createSdk：invalid' }).waitFor();
    await page.getByRole('button', { name: '完整应用', exact: true }).click();
    await page.getByText('当前演示身份：alice', { exact: true }).waitFor();
    await page.locator('#react-message').filter({ hasText: '默认提供者' }).waitFor();
  });
  await check('远程manifest暂时不可达时显示错误，恢复后显式重试成功', async () => {
    const context = await browser.newContext();
    try {
      const transient = await context.newPage();
      const errors = [];
      transient.on('pageerror', error => errors.push(error.message));
      const pattern = '**/mf/browser/userPreferences/mf-manifest.json';
      await transient.route(pattern, route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
      await transient.goto(app.origin + '/react');
      await transient.getByRole('alert').waitFor();
      assert.equal(await transient.locator('#react-user').count(), 0);
      await transient.unroute(pattern);
      await transient.getByRole('button', { name: '重新尝试', exact: true }).click();
      await transient.getByText('当前演示身份：anonymous', { exact: true }).waitFor();
      await transient.locator('#react-message').filter({ hasText: '默认提供者' }).waitFor();
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
  await check('全新浏览器最小应用无storage/Auth，仍可读取词条', async () => {
    const context = await browser.newContext();
    try {
      const minimal = await context.newPage();
      const paths = [], errors = [];
      minimal.on('request', request => paths.push(new URL(request.url()).pathname));
      minimal.on('pageerror', error => errors.push(error.message));
      await minimal.goto(app.origin + '/react?app=minimal');
      await minimal.locator('#minimal-ready').waitFor();
      await minimal.locator('#react-message').filter({ hasText: '默认提供者' }).waitFor();
      assert(paths.includes('/api/messages'));
      assert(!paths.some(path => /\/mf\/browser\/(storage|identity|userPreferences)\//.test(path) || path.startsWith('/api/auth')));
      assert.equal(await minimal.evaluate(async () => {
        try { await window.mosaicReactPrototype.shell.getSdk('platform.storage'); return false; }
        catch (error) { return error.message.includes('能力未配置'); }
      }), true);
      await binding('minimal', 'business.user-preferences', 'userPreferences');
      await minimal.reload(); await minimal.locator('#minimal-ready').waitFor();
      assert.equal(await minimal.evaluate(async () => {
        try { await window.mosaicReactPrototype.shell.getSdk('business.user-preferences'); return ''; }
        catch (error) { return error.message; }
      }), '用户偏好 SDK 需要 platform.storage');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
  await check('React窄屏无横向溢出，StrictMode下无未处理异常', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: resolve(output, 'react-mobile.png'), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(pageErrors, []);
  });
  await writeFile(resolve(output, 'verification.json'), JSON.stringify({ date: new Date().toISOString(), node: process.version, results,
    limitations: ['Local fixture APIs and demo editor, not production Core/Auth integration', 'No deployment, UI microfrontend, CDN/private bucket or version compatibility verification'] }, null, 2));
  console.log(JSON.stringify({ passed: results.length, screenshots: output }));
} finally { await browser.close(); await app.close(); }
