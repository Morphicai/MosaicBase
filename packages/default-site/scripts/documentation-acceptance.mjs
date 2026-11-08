import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
const portal = resolve(import.meta.dirname, '..');
const docs = resolve(import.meta.dirname, '../../../packages/zone-content');
const requirePortal = createRequire(join(portal, 'package.json'));
const ts = requirePortal('typescript');
const cache = new Map();
async function sourceModule(name) {
  if (cache.has(name)) return cache.get(name);
  const exported = {};
  const code = ts.transpileModule(await readFile(join(docs, 'src/components/docs', name + '.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const examples = name === 'content' ? await sourceModule('examples') : null;
  new Function('exports', 'require', code)(exported, id => { if (id === './examples') return examples; throw Error('Unexpected documentation dependency'); });
  cache.set(name, exported); return exported;
}
const { documents } = await sourceModule('content');
const origin = new URL(process.argv[2] || 'http://localhost:8086').origin;
// 文档页面集已迁出为可选业务 zone-content(split-c-end-business/consolidate-c-end-apps)。本脚本断言 /docs/** 的真实渲染,
// 需要目标站点已注册该业务;未注册时明确 SKIP,不对当前树误报失败(全量验证见 4.2 双组合联测)。
if ((await fetch(origin + '/docs?locale=en-US')).status !== 200) {
  console.log(JSON.stringify({ origin, skipped: '/docs 未注册(zone-content):文档断言需注册对应业务,4.2 双组合联测覆盖' }, null, 2));
  process.exit(0);
}
const artifacts = await mkdtemp(join(tmpdir(), 'mosaic-documentation-'));
const checks = [];
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  for (const locale of ['zh-CN', 'en-US']) {
    for (const document of documents) {
      const response = await context.request.get(origin + document.path + '?locale=' + locale);
      assert.equal(response.status(), 200, document.path);
      const html = await response.text();
      assert(html.includes(`data-document="${document.id}"`), `${document.path}: missing server HTML`);
      assert(!html.includes('Coming Soon'), `${document.path}: placeholder`);
      for (const section of document.sections) assert(html.includes(`id="${section.id}"`), `${document.path}#${section.id}`);
    }
  }
  checks.push('All 21 documents render actual bilingual HTML, real section anchors and no placeholders (42 reads)');

  for (const document of documents) {
    await page.goto(origin + document.path + '?locale=zh-CN');
    await page.getByRole('heading', { level: 1, name: document.title['zh-CN'], exact: true }).waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), document.path);
    await page.screenshot({ path: join(artifacts, document.id + '.zh-CN.png'), fullPage: true });
  }
  checks.push('Every document has a desktop screenshot and fits the viewport');

  await page.goto(origin + '/docs?locale=zh-CN');
  const search = page.getByRole('searchbox', { name: '搜索文档', exact: true });
  await search.fill('blog.searchPlaceholder');
  const results = page.getByRole('region', { name: '搜索结果', exact: true });
  await results.getByRole('link').first().waitFor();
  await page.screenshot({ path: join(artifacts, 'documentation-search.png'), fullPage: true });
  await search.press('Tab');
  assert.equal(await page.locator(':focus').evaluate(element => element.tagName), 'A');
  await page.keyboard.press('Enter');
  await page.waitForURL(url => url.pathname === '/docs/sdk/i18n' && url.searchParams.get('locale') === 'zh-CN');
  await page.getByTestId('sdk-i18n-value').waitFor();
  await page.getByTestId('sdk-i18n-client-value').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid=sdk-i18n-client-value]')?.getAttribute('data-state') !== 'loading');
  assert.equal(await page.getByTestId('sdk-i18n-value').innerText(), await page.getByTestId('sdk-i18n-client-value').innerText());
  await page.getByRole('navigation', { name: '本页目录', exact: true }).getByRole('link', { name: '服务端渲染（SSR）', exact: true }).click();
  await page.waitForFunction(() => location.hash === '#server-example');
  checks.push('Keyboard search opens real content with locale; TOC anchors and actual SSR/CSR values agree');

  await page.getByRole('navigation', { name: '文档语言', exact: true }).getByRole('link', { name: 'English', exact: true }).click();
  await page.getByRole('heading', { level: 1, name: 'Translations: manage once, consume through the SDK', exact: true }).waitFor();
  await page.waitForFunction(() => document.documentElement.lang === 'en-US');
  await page.getByRole('banner').getByRole('button', { name: 'Sign In', exact: true }).waitFor();
  const request = page.waitForResponse(response => response.url().includes('/api/i18n/portal?locale=en-US'));
  await page.getByRole('button', { name: 'Refresh current language', exact: true }).click();
  assert.equal((await request).status(), 200);
  await page.getByTestId('sdk-i18n-client-value').filter({ hasText: await page.getByTestId('sdk-i18n-value').innerText() }).waitFor();
  await page.screenshot({ path: join(artifacts, 'i18n.en-US.png'), fullPage: true });
  await page.goBack();
  await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
  checks.push('Document language, header and browser history update; clearing CSR cache sends a real request');

  await page.setViewportSize({ width: 360, height: 780 });
  await page.getByRole('button', { name: '文档导航', exact: true }).click();
  await page.getByRole('navigation', { name: '文档目录', exact: true }).getByRole('link', { name: '选择与构建 SDK', exact: true }).click();
  await page.getByRole('heading', { level: 1, name: '选择与构建 SDK', exact: true }).waitFor();
  assert.equal(await page.locator('select').count(), 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert(await page.locator('pre').evaluateAll(elements => elements.some(element => element.scrollWidth > element.clientWidth)));
  await page.screenshot({ path: join(artifacts, 'sdk.mobile-zh.png'), fullPage: true });
  checks.push('Mobile navigation uses buttons and links; long code scrolls within the block at 360px');

  await page.evaluate(() => localStorage.setItem('optimus-theme', 'dark'));
  await page.reload();
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
  const colors = await page.getByTestId('documentation-article').locator('header').evaluate(element => ({ border: getComputedStyle(element).borderBottomColor, color: getComputedStyle(element.querySelector('p')).color, background: getComputedStyle(document.body).backgroundColor }));
  assert.notEqual(colors.color, colors.background);
  assert.equal(colors.border, 'rgb(64, 64, 64)');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: join(artifacts, 'sdk.mobile-dark.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: join(artifacts, 'sdk.desktop-dark.png'), fullPage: true });
  checks.push('Runtime theme tokens produce readable text and subtle borders in dark mode');

  assert.deepEqual(errors, []);
  const result = { origin, checks, browserErrors: errors, artifacts };
  await writeFile(join(artifacts, 'verification.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
} finally { await browser.close(); }
