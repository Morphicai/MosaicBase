import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { integrate } from '../../../scripts/lib/declaration-acceptance.mjs';

export async function runSiteMenuAcceptance({ page, browser, origin, portalOrigin, chooseLanguage, check }) {
  const appKey = 'menu-fixture';
  const server = createServer((request, response) => {
    if (request.url === '/.well-known/mosaic-manifest') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        manifestVersion: 2, appKey, name: 'Navigation fixture',
        entries: [
          { id: 'blog', type: 'page', pathPattern: '/blog/*' },
          { id: 'marketing', type: 'page', pathPattern: '/marketing/*' },
        ],
      }));
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<h1>Navigation fixture</h1>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const visitorContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const visitor = await visitorContext.newPage();
  try {
    const call = async (path, method, data) => {
      const response = await page.request.fetch(origin + '/api/' + path, { method, headers: { Origin: origin }, data });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    await integrate(call, appKey, `http://127.0.0.1:${server.address().port}`, []);
    await chooseLanguage(page, 'en-US');
    await page.goto(origin + '/site');
    await page.getByRole('link', { name: 'Navigation menu' }).click();
    const rows = page.getByTestId('site-menu-item');
    const save = async () => {
      const updated = page.waitForResponse(response =>
        response.url() === origin + '/api/site/menu' && response.request().method() === 'PUT');
      await page.getByRole('button', { name: 'Save menu' }).click();
      const result = await updated;
      assert.equal(result.status(), 200, await result.text());
      await page.getByText('Menu saved.', { exact: true }).waitFor();
    };
    const nav = visitor.locator('header nav');

    await check('the site menu editor starts with the existing Blog entrance', async () => {
      await rows.first().waitFor();
      assert.equal(await rows.count(), 1);
      assert.equal(await rows.first().getByLabel('Link', { exact: true }).inputValue(), '/blog');
      const result = await visitor.request.get(portalOrigin + '/api/public/site/menu');
      assert.deepEqual((await result.json()).data, { items: null });
      const input = { expectedRevision: 0, items: [{ label: 'Invalid', href: 'javascript:alert(1)' }] };
      const denied = await visitor.request.put(origin + '/api/site/menu', { headers: { Origin: origin }, data: input });
      assert.equal(denied.status(), 401);
      const rejected = await page.request.put(origin + '/api/site/menu', { headers: { Origin: origin }, data: input });
      assert.equal(rejected.status(), 400);
    });

    await check('a saved menu controls desktop and mobile navigation to an approved application', async () => {
      await page.getByRole('button', { name: 'Add item' }).click();
      await rows.last().getByLabel('Name', { exact: true }).fill('Mosaic Base');
      await rows.last().getByLabel('Link', { exact: true }).fill('/marketing');
      await rows.last().getByRole('button', { name: 'Move up' }).click();
      await save();
      const translated = await visitor.request.get(portalOrigin + '/api/public/site/menu?language=zh-CN');
      assert.deepEqual((await translated.json()).data.items.map(({ href, label }) => [href, label]),
        [['/marketing', 'Mosaic Base'], ['/blog', '博客']]);
      await visitor.goto(portalOrigin + '/');
      const marketing = nav.getByRole('link', { name: 'Mosaic Base' });
      await marketing.waitFor();
      assert.deepEqual(await nav.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href'))), ['/marketing', '/blog']);
      await Promise.all([visitor.waitForURL(portalOrigin + '/marketing'), marketing.click()]);
      await visitor.getByRole('heading', { name: 'Navigation fixture' }).waitFor();
      await visitor.setViewportSize({ width: 390, height: 844 });
      await visitor.goto(portalOrigin + '/');
      await visitor.getByRole('button', { name: /Open menu|打开菜单/ }).click();
      await Promise.all([
        visitor.waitForURL(portalOrigin + '/marketing'),
        visitor.getByRole('menuitem', { name: 'Mosaic Base' }).click(),
      ]);
    });

    await check('the menu supports renaming, explicit empty menus and application access without a link', async () => {
      const { revision, items } = await call('site/menu', 'GET');
      await rows.first().getByLabel('Name', { exact: true }).fill('Mosaic Platform');
      await save();
      const stale = await page.request.put(origin + '/api/site/menu', { headers: { Origin: origin }, data: { expectedRevision: revision, items } });
      assert.equal(stale.status(), 409);
      await visitor.setViewportSize({ width: 1440, height: 900 });
      await visitor.goto(portalOrigin + '/');
      await nav.getByRole('link', { name: 'Mosaic Platform' }).waitFor();
      await rows.first().getByRole('button', { name: 'Remove', exact: true }).click();
      await save();
      await visitor.goto(portalOrigin + '/');
      assert.deepEqual(await nav.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href'))), ['/blog']);
      const published = await visitor.goto(portalOrigin + '/marketing');
      assert.equal(published.status(), 200);
      await rows.first().getByRole('button', { name: 'Remove', exact: true }).click();
      await save();
      const empty = await visitor.request.get(portalOrigin + '/api/public/site/menu');
      assert.deepEqual((await empty.json()).data, { items: [] });
      await visitor.goto(portalOrigin + '/');
      assert.equal(await nav.count(), 0);
    });
  } finally {
    await visitorContext.close();
    await new Promise(resolve => server.close(resolve));
  }
}
