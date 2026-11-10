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

  // 语言切换契约(split 后):跨语言前缀 = 跨文档边界。共享铬由根布局按请求头
  // x-mosaic-locale 本地化,客户端软导航不重渲根布局,铬会停在旧语言(app-link 的
  // 跨语言规则把这类链接退回原生 <a>)。断言因此是"每次切换都是一次文档请求,
  // 且目标语言的铬/语言属性由服务端渲染直接给出"。
  const homeHero = await (await context.request.get(`${origin}/api/dictionary/dynamic-content/home.hero.title`)).json().catch(() => null);
  const heroTitle = typeof homeHero?.data === 'string' ? homeHero.data : homeHero?.data?.value ?? null;
  const expectHomeHeading = async (language) => {
    // 首页 H1 = home.hero.title 词条,未配置时回退站点名(壳兜底首页渲染器契约)。
    const heading = page.getByRole('heading', { level: 1 });
    await heading.waitFor();
    assert.equal((await heading.innerText()).trim(), heroTitle || configs[language].name);
  };

  await page.goto(`${origin}/en-US`);
  await expectChrome('en-US');
  const initialDocuments = documents;
  await switchTo('zh-CN');
  await expectChrome('zh-CN');
  await expectHomeHeading('zh-CN');
  await page.screenshot({ path: join(artifacts, 'home-zh.png'), fullPage: true });
  await switchTo('en-US');
  await expectChrome('en-US');
  await expectHomeHeading('en-US');
  assert.equal(documents, initialDocuments + 2);
  checks.push('Both directions reload the document: navigation, sign-in, site brand, footer and language arrive in the target language');

  await header.getByRole('link', { name: 'Blog', exact: true }).click();
  await page.waitForURL(`${origin}/en-US/blog`);
  await expectChrome('en-US');
  await switchTo('zh-CN', '/blog');
  await expectChrome('zh-CN');
  await page.goBack();
  await page.waitForURL(`${origin}/en-US/blog`);
  await expectChrome('en-US');
  checks.push('Blog navigation and browser history keep the selected UI and content-link language');

  // 原有两个 route 竞态测试(延迟的中文站点响应/回退站点名)随旧契约一并退役:
  // 它们验证的是"客户端更新铬不会被子语言的迟到响应覆盖",而铬现已随文档由
  // 服务端按目标语言渲染,浏览器侧不再存在该竞态面。

  await page.setViewportSize({ width: 360, height: 780 });
  // goBack 后停在 en-US/blog:从英文移动菜单里切换语言,再验证中文菜单。
  await header.getByRole('button', { name: 'Open menu', exact: true }).click();
  await switchTo('zh-CN', '/blog');
  await header.getByRole('button', { name: '打开菜单', exact: true }).waitFor();
  await header.getByRole('button', { name: '打开菜单', exact: true }).click();
  await expectChrome('zh-CN');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: join(artifacts, 'blog-mobile-zh.png'), fullPage: true });
  checks.push('Mobile navigation switches the document and fits a 360px viewport');

  assert.deepEqual(errors, []);
  const result = { origin, checks, browserErrors: errors, artifacts };
  await writeFile(join(artifacts, 'verification.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}
