import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

// Selectors verified against the running Portal on 2026-10-16. Anonymous,
// read-only acceptance; response overrides stay inside this browser context.
const origin = new URL(process.argv[2] || 'http://localhost:8086').origin;
const artifacts = await mkdtemp(join(tmpdir(), 'mosaic-locale-navigation-'));
const checks = [];
async function within(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Timed out waiting for the delayed site request')), 15000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}
// 语言导航断言覆盖页头注册导航(Blog/Products)与 /blog/** 行为——页面集已迁出为可选业务
// (zone-content/zone-marketing(split-c-end-business/consolidate-c-end-apps))。目标站点未注册这些业务时明确 SKIP,
// 不对当前树误报失败(全量验证见 4.2 双组合联测)。
{
  const probe = await fetch(`${origin}/en-US/blog`);
  if (probe.status !== 200) {
    console.log(JSON.stringify({ origin, skipped: 'zone-content/zone-marketing 未注册:Blog/Products 导航与 /blog/** 断言需注册对应业务,4.2 双组合联测覆盖' }, null, 2));
    process.exit(0);
  }
}
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1568, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  let documents = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.isNavigationRequest() && request.resourceType() === 'document') documents++;
  });
  const configs = {};
  for (const language of ['zh-CN', 'en-US']) {
    const response = await context.request.get(`${origin}/api/public/site?language=${language}`);
    assert.equal(response.status(), 200);
    const body = await response.json();
    assert.equal(body.code, 200);
    assert(body.data.enabledLanguages.includes(language));
    configs[language] = body.data;
  }
  const header = page.getByRole('banner');
  const copy = {
    'zh-CN': { products: '产品', blog: '博客', signIn: '登录', menu: '打开菜单' },
    'en-US': { products: 'Products', blog: 'Blog', signIn: 'Sign In', menu: 'Open menu' },
  };
  const switchTo = async (language, path = '') => {
    await header.locator(`a[hreflang="${language}"]:visible`).click();
    await page.waitForURL(`${origin}/${language}${path}`);
  };
  const expectChrome = async (language, site = configs[language]) => {
    await header.getByRole('link', { name: site.name, exact: true }).waitFor();
    const blog = header.getByRole('link', { name: copy[language].blog, exact: true });
    await blog.waitFor();
    assert.equal(await blog.getAttribute('href'), `/${language}/blog`);
    await header.getByRole('link', { name: copy[language].products, exact: true }).waitFor();
    await header.getByRole('button', { name: copy[language].signIn, exact: true }).waitFor();
    assert.equal(await page.getByRole('contentinfo').getByRole('link', { name: site.name, exact: true }).getAttribute('href'), `/${language}`);
    await page.waitForFunction(language => document.documentElement.lang === language, language);
  };

  await page.goto(`${origin}/en-US`);
  await expectChrome('en-US');
  const initialDocuments = documents;
  await switchTo('zh-CN');
  await expectChrome('zh-CN');
  await page.getByRole('heading', { level: 1, name: configs['zh-CN'].name, exact: true }).waitFor();
  await page.screenshot({ path: join(artifacts, 'home-zh.png'), fullPage: true });
  await switchTo('en-US');
  await expectChrome('en-US');
  await page.getByRole('heading', { level: 1, name: configs['en-US'].name, exact: true }).waitFor();
  assert.equal(documents, initialDocuments);
  checks.push('Both directions update navigation, sign-in, site brand, footer and document language without reloading');

  await header.getByRole('link', { name: 'Blog', exact: true }).click();
  await page.waitForURL(`${origin}/en-US/blog`);
  await switchTo('zh-CN', '/blog');
  await expectChrome('zh-CN');
  await page.goBack();
  await page.waitForURL(`${origin}/en-US/blog`);
  await expectChrome('en-US');
  assert.equal(documents, initialDocuments);
  checks.push('Blog navigation and browser history keep the selected UI and content-link language');

  let releaseOld;
  let oldArrived;
  const held = new Promise(resolve => { releaseOld = resolve; });
  const arrived = new Promise(resolve => { oldArrived = resolve; });
  let oldFinished;
  const finished = new Promise(resolve => { oldFinished = resolve; });
  const chineseSite = '**/api/public/site?language=zh-CN';
  await page.route(chineseSite, async route => {
    const response = await route.fetch();
    oldArrived();
    await held;
    await route.fulfill({ response });
    oldFinished();
  }, { times: 1 });
  try {
    await switchTo('zh-CN', '/blog');
    await within(arrived);
    // The URL's UI language changes even while the new brand request is pending.
    await header.getByRole('link', { name: '博客', exact: true }).waitFor();
    await switchTo('en-US', '/blog');
    await expectChrome('en-US');
  } finally {
    releaseOld();
  }
  await within(finished);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expectChrome('en-US');
  checks.push('A delayed Chinese site response cannot overwrite a later English selection');

  await page.route(chineseSite, route => route.fulfill({
    json: { code: 200, data: { ...configs['en-US'], copyMissing: true } },
  }), { times: 1 });
  await switchTo('zh-CN', '/blog');
  await expectChrome('zh-CN', configs['en-US']);
  checks.push('A fallback site name does not change Chinese UI copy or Chinese navigation URLs');

  await page.setViewportSize({ width: 360, height: 780 });
  await header.getByRole('button', { name: '打开菜单', exact: true }).click();
  await switchTo('en-US', '/blog');
  await header.getByRole('button', { name: 'Open menu', exact: true }).waitFor();
  await header.getByRole('button', { name: 'Open menu', exact: true }).click();
  await expectChrome('en-US');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: join(artifacts, 'blog-mobile-en.png'), fullPage: true });
  checks.push('Mobile navigation switches immediately and fits a 360px viewport');

  assert.deepEqual(errors, []);
  const result = { origin, checks, browserErrors: errors, artifacts };
  await writeFile(join(artifacts, 'verification.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}
