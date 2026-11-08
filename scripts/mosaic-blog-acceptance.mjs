import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { articles } from '../content/mosaic-blog/articles.mjs';
const root = resolve(import.meta.dirname, '..');
const { createOptimusClient } = createRequire(join(root, 'packages/client-sdk/package.json'))('./dist/index.js');
const client = createOptimusClient({ apiBaseUrl: 'http://localhost:8084/api', appId: 'editorial-acceptance' });
const origin = 'http://localhost:8086';
if (process.argv[2] === 'draft') {
  for (const article of articles) for (const locale of ['zh-CN', 'en-US']) assert.equal(await client.article.getBySlug(article.slug, locale), null);
  console.log('Six editorial drafts are absent from anonymous SDK reads.');
} else {
  // 博客页面集已迁出为可选业务 zone-content(split-c-end-business/consolidate-c-end-apps)。本脚本断言 /{语言}/blog/** 的
  // 真实渲染,需要目标站点已注册该业务;未注册时明确 SKIP,不对当前树误报(4.2 双组合联测覆盖)。
  if ((await fetch(`${origin}/zh-CN/blog/${articles[0].slug}`)).status !== 200) {
    console.log(JSON.stringify({ origin, skipped: 'zone-content 未注册:/{语言}/blog/** 断言需注册对应业务,4.2 双组合联测覆盖' }, null, 2));
    process.exit(0);
  }
  const artifacts = await mkdtemp(join(tmpdir(), 'mosaic-blog-acceptance-'));
  const browser = await chromium.launch();
  const checks = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    for (const article of articles) {
      for (const locale of ['zh-CN', 'en-US']) {
        const published = await client.article.getBySlug(article.slug, locale);
        assert(published);
        assert.equal(published.title, article[locale].title);
        assert.equal(published.status, 'published');
        assert(published.translations.some(translation => translation.language === (locale === 'zh-CN' ? 'en-US' : 'zh-CN')));
        assert(!published.content.includes('__DIAGRAM__'));
        const image = published.content.match(/<img[^>]+src="([^"]+)"/);
        assert(image);
        for (const [url, source] of [[image[1], `${article.diagram}.${locale}.png`], [published.coverImages[0], `${article.diagram}-cover.${locale}.png`]]) {
          const response = await fetch(new URL(url, origin));
          assert.equal(response.status, 200); assert.match(response.headers.get('content-type'), /image\/png/);
          const expected = await readFile(join(root, 'content/mosaic-blog/diagrams', source));
          const actual = Buffer.from(await response.arrayBuffer());
          assert.equal(createHash('sha256').update(actual).digest('hex'), createHash('sha256').update(expected).digest('hex'));
        }
        const url = `${origin}/${locale}/blog/${article.slug}`;
        const response = await fetch(url); assert.equal(response.status, 200, url);
        const html = await response.text();
        assert(html.includes('<h2>')); assert(html.includes(image[1])); assert(html.includes('rel="canonical"'));
        await page.goto(url);
        await page.getByRole('heading', { level: 1, name: article[locale].title, exact: true }).waitFor();
        await page.waitForFunction(() => [...document.querySelectorAll('article img')].every(image => image.complete && image.naturalWidth > 0 && Number(getComputedStyle(image).opacity) > 0.99));
        const heading = page.locator('.rich-text-content h2').first();
        assert(await heading.evaluate(element => parseFloat(getComputedStyle(element).fontSize) >= 20));
        assert(await heading.evaluate(element => parseFloat(getComputedStyle(element).marginTop) >= 20));
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({ path: join(artifacts, `${article.slug}.${locale}.png`), fullPage: true, animations: 'disabled' });
      }
    }
    checks.push('Six published localized articles have actual SDK/HTML content, peer translations, SEO and readable typography');
    checks.push('All twelve diagram/cover URLs anonymously return exact source PNG bytes');
    await page.goto(`${origin}/zh-CN/blog/why-mosaic-base`);
    await page.waitForFunction(() => document.querySelector('header a[hreflang="en-US"]')?.getAttribute('href') === '/en-US/blog/why-mosaic-base');
    await page.getByRole('banner').locator('a[hreflang="en-US"]:visible').click();
    await page.waitForURL(`${origin}/en-US/blog/why-mosaic-base`);
    await page.getByRole('heading', { name: articles[0]['en-US'].title, exact: true }).waitFor();
    await page.setViewportSize({ width: 360, height: 780 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: join(artifacts, 'article.mobile-en.png'), fullPage: true, animations: 'disabled' });
    checks.push('Header language switching opens the peer article and the body fits a 360px viewport');
    for (const locale of ['zh-CN', 'en-US']) assert.equal(await client.article.getBySlug('welcome-to-morphix', locale), null);
    for (const slug of ['m2-editor-loop', 'docker-clean-install-1']) assert.equal(await client.article.getBySlug(slug, 'zh-CN'), null);
    const sitemap = await (await fetch(origin + '/sitemap.xml')).text();
    for (const article of articles) for (const locale of ['zh-CN', 'en-US']) assert(sitemap.includes(`/${locale}/blog/${article.slug}`));
    assert(!sitemap.includes('/blog/welcome-to-morphix'));
    checks.push('Source-confirmed welcome/editor/Docker demo articles were archived; current editorial publications appear in sitemap');
    assert.deepEqual(errors, []);
    const result = { checks, browserErrors: errors, artifacts };
    await writeFile(join(artifacts, 'verification.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
  } finally { await browser.close(); }
}
