import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';

export async function runSiteAcceptance({ page, browser, origin, portalOrigin, apiPort, root, artifacts, password, check, chooseLanguage, command, prepared = false }) {
  page.setDefaultTimeout(20000);
  const sharp = createRequire(join(root, 'packages/optimus-api/package.json'))('sharp');
  const { createOptimusClient } = createRequire(join(root, 'packages/client-sdk/package.json'))('./dist/index.js');
  const sdk = createOptimusClient({ apiBaseUrl: `http://127.0.0.1:${apiPort}/api`, appId: 'site-acceptance' });
  const bytes = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 37, g: 99, b: 235 } } }).png().toBuffer();
  const hash = value => createHash('sha256').update(value).digest('hex');
  const upload = async (name, accessType) => { const response = await page.request.post(origin + '/api/media/upload', { headers: { Origin: origin }, multipart: { business: 'admin-media', purpose: 'site-brand', uploadId: randomUUID(), accessType, file: { name, mimeType: 'image/png', buffer: bytes } } }); assert.equal(response.status(), 200); return response.json(); };
  const logo = await upload('Site logo.png', 'public'), social = await upload('Site social.png', 'public'), privateImage = await upload('Site private.png', 'private');
  const managed = async () => (await page.request.get(origin + '/api/site')).json();
  const privateUrl = '/api/proxy/file/' + encodeURIComponent(privateImage.fileKey);
  const stored = async () => (await managed()).config;
  const settle = async () => page.evaluate(async () => { await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame); await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))); });
  const selectTab = async name => { const tab = page.getByRole('tab', { name, exact: true }); await tab.click(); assert.equal(await tab.getAttribute('data-state'), 'active'); await settle(); };
  const save = async () => {
    const pendingPreview = page.waitForResponse(response => response.url().endsWith('/api/site/language-impact/preview') && response.request().method() === 'POST');
    const pendingSave = page.waitForResponse(response => response.url().endsWith('/api/site') && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save all', exact: true }).click();
    const preview = await pendingPreview; assert.equal(preview.status(), 200);
    if ((await preview.json()).impact.requiresConfirmation) await page.getByRole('dialog').getByRole('button', { name: 'Confirm and save', exact: true }).click();
    assert.equal((await pendingSave).status(), 200);
    await page.getByRole('alert').getByText('Saved', { exact: true }).waitFor();
  };
  const pick = async name => { await page.getByRole('button', { name: 'Choose from media library', exact: true }).click(); await page.getByRole('dialog').getByRole('button', { name, exact: false }).click(); await page.getByRole('dialog').waitFor({ state: 'hidden' }); };
  const publicUrl = 'https://public.mosaic.test';
  const visitorContext = await browser.newContext(); const visitor = await visitorContext.newPage();
  await chooseLanguage(page, 'en-US'); await page.goto(origin + '/site');
  if (await page.evaluate(() => document.documentElement.classList.contains('dark'))) await page.getByRole('button', {name:'Toggle theme',exact:true}).click();
  await page.locator('#site-name-en-US').fill('  Acceptance English  '); await page.locator('#site-description-en-US').fill('English site description');
  await page.locator('#site-name-zh-CN').fill('验收中文站点'); await page.locator('#site-description-zh-CN').fill('中文站点描述'); await page.locator('#brand-public-url').fill(publicUrl); await pick('Site logo.png');
  await page.locator('#site-name-en-US').focus(); await page.keyboard.press('Tab');
  await check('brand keyboard focus moves from the language name into its description', async () => assert.equal(await page.locator(':focus').getAttribute('id'), 'site-description-en-US'));
  await selectTab('SEO');
  for (const [code, title, description] of [['en-US', 'English SEO title', 'English SEO description'], ['zh-CN', '中文SEO标题', '中文SEO描述']]) { await page.locator('#site-seo-title-' + code).fill(title); await page.locator('#site-seo-description-' + code).fill(description); }
  await pick('Site social.png');
  for (const failure of ['http', 'network']) {
    await page.route('**/api/site', route => route.request().method() === 'PUT' ? failure === 'http' ? route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }) : route.abort() : route.continue(), { times: 1 });
    await page.getByRole('button', { name: 'Save all', exact: true }).click();
    await check(`site save ${failure} failure preserves edits and releases controls for retry`, async () => { await page.getByRole('alert').getByText('Could not save settings. Your changes are kept; check the connection and try again.', { exact: true }).waitFor(); assert.equal(await page.locator('#site-seo-title-en-US').inputValue(), 'English SEO title'); assert.equal(await page.getByRole('button', { name: 'Save all', exact: true }).isEnabled(), true); });
  }
  await save();
  await check('all general site fields persist canonically and real SiteSDK resolves each language', async () => {
    const config = await stored(); assert.equal(config.publicUrl, publicUrl); assert.equal(config.logoUrl, logo.url); assert.equal(config.seo.imageUrl, social.url); assert.equal(config.copy['en-US'].name, 'Acceptance English');
    const [english, chinese] = await Promise.all([sdk.site.getConfig('en-US'), sdk.site.getConfig('zh-CN')]);
    assert.equal(english.name, 'Acceptance English'); assert.equal(english.description, 'English site description'); assert.equal(english.seo.title, 'English SEO title'); assert.equal(english.seo.description, 'English SEO description'); assert.equal(english.seo.imageUrl, social.url); assert.equal(chinese.name, '验收中文站点'); assert.equal(chinese.description, '中文站点描述'); assert.equal(chinese.seo.title, '中文SEO标题'); assert.equal(chinese.seo.description, '中文SEO描述');
    assert.deepEqual(Object.keys(english).sort(), ['name','description','publicUrl','logoUrl','seo','language','copyMissing','enabledLanguages'].sort());
  });
  await page.screenshot({ path: join(artifacts, 'site-seo-en.png'), fullPage: true }); await selectTab('Brand');
  await check('successful save replaces whitespace drafts with the canonical server result', async () => assert.equal(await page.locator('#site-name-en-US').inputValue(), 'Acceptance English'));
  await page.screenshot({ path: join(artifacts, 'site-brand-en.png'), fullPage: true });
  for (const [locale, name, title, description] of [['en-US','Acceptance English','English SEO title','English SEO description'], ['zh-CN','验收中文站点','中文SEO标题','中文SEO描述']]) {
    await visitor.setExtraHTTPHeaders({ 'Accept-Language': locale });
    await visitor.goto(portalOrigin + '/');
    await check(`anonymous Portal ${locale} uses current site branding and SEO with real media`, async () => {
      await visitor.getByRole('heading', { level: 1, name, exact: true }).waitFor(); assert.equal(await visitor.title(), title); assert.equal(await visitor.locator('html').getAttribute('lang'), locale);
      assert.equal(await visitor.locator('meta[name=description]').getAttribute('content'), description); assert.equal(await visitor.locator('meta[property="og:title"]').getAttribute('content'), title);
      assert.equal(new URL(await visitor.locator('link[rel=canonical]').getAttribute('href')).href, publicUrl + '/'); assert.equal(await visitor.locator('meta[property="og:image"]').getAttribute('content'), publicUrl + social.url);
      const response = await fetch(new URL(logo.url, portalOrigin)); assert.equal(response.status, 200); assert.equal(hash(Buffer.from(await response.arrayBuffer())), hash(bytes));
    });
  }
  await check('unprefixed entry falls back to English without a redirect', async () => { const response = await fetch(portalOrigin + '/', { redirect: 'manual', headers: { 'Accept-Language': 'fr-FR' } }); assert.equal(response.status, 200); assert.match(await response.text(), /<html lang="en-US"/); });
  await selectTab('Language'); await page.getByRole('combobox', { name: 'Default language', exact: true }).click(); await page.getByRole('option', { name: 'Chinese', exact: true }).click(); await save();
  await check('changing the site copy default does not change the English visitor fallback or public path', async () => { assert.equal((await sdk.site.getConfig()).name, '验收中文站点'); const response = await fetch(portalOrigin + '/', { redirect: 'manual', headers: { 'Accept-Language': 'fr-FR' } }); assert.equal(response.status, 200); assert.match(response.headers.get('cache-control'), /no-store/); assert.match(await response.text(), /<html lang="en-US"/); });
  await page.getByRole('checkbox', { name: 'English', exact: true }).uncheck(); await save();
  await check('disabling a language removes stale site copy and rejects anonymous reads of that language', async () => { const config = await stored(); assert.deepEqual(config.enabledLanguages, ['zh-CN']); assert.deepEqual(Object.keys(config.copy), ['zh-CN']); await assert.rejects(sdk.site.getConfig('en-US'), error => error.status === 400); assert.equal((await fetch(portalOrigin + '/en-US')).status, 404); assert.equal(await page.getByRole('checkbox', { name: 'Chinese', exact: true }).isDisabled(), true); });
  await page.getByRole('checkbox', { name: 'English', exact: true }).check(); await save();
  await check('re-enabling without copy preserves brand fallback independently from the visitor language', async () => { const config = await stored(); assert.equal(config.copy['en-US'], undefined); const english = await sdk.site.getConfig('en-US'); assert.equal(english.copyMissing, true); assert.equal(english.language, 'zh-CN'); await visitor.setExtraHTTPHeaders({ 'Accept-Language': 'en-US' }); await visitor.goto(portalOrigin + '/'); assert.equal(await visitor.locator('html').getAttribute('lang'), 'en-US'); await visitor.getByRole('heading', { level: 1, name: '验收中文站点', exact: true }).waitFor(); });
  const extraState = await managed(), extra = extraState.config; extra.enabledLanguages.push('ja-JP'); assert.equal((await page.request.put(origin + '/api/site', { headers: { Origin: origin }, data: {config: extra, expectedRevision: extraState.revision} })).status(), 200); await page.reload(); await save();
  await check('an existing additional language remains manageable without manufacturing empty copy', async () => { assert.equal(await page.locator('#site-name-ja-JP').inputValue(), ''); const japanese = await sdk.site.getConfig('ja-JP'); assert.equal(japanese.copyMissing, true); assert((await stored()).enabledLanguages.includes('ja-JP')); });
  await selectTab('Language'); await page.getByRole('checkbox', { name: 'ja-JP', exact: true }).uncheck(); await save();
  await selectTab('Brand'); await page.locator('#brand-logo').fill(privateUrl);
  await page.getByRole('button', { name: 'Save all', exact: true }).click();
  await check('private platform images are rejected while the edited URL remains available to correct', async () => { await page.getByRole('alert').getByText('The settings were rejected. Check that image URLs point to registered public media.', { exact: true }).waitFor(); assert.equal(await page.locator('#brand-logo').inputValue(), privateUrl); assert.equal((await stored()).logoUrl, logo.url); });
  await page.locator('#brand-logo').fill(logo.url); await page.locator('#site-name-en-US').fill('Acceptance English'); await page.locator('#site-description-en-US').fill('English site description'); await save();
  await selectTab('Language'); await page.screenshot({ path: join(artifacts, 'site-languages-en.png'), fullPage: true });
  const before = await stored(); await command({ action: 'restart' });
  await check('complete Core restart preserves configuration, SDK resolution and its public image', async () => { assert.deepEqual(await stored(), before); assert.equal((await sdk.site.getConfig('en-US')).name, 'Acceptance English'); assert.equal((await fetch(new URL(logo.url, portalOrigin))).status, 200); });
  if (!prepared) await command({ action: 'prepare' }); await command({ action: 'permissions', perms: ['platform:document:read'] });
  const reader = await browser.newContext(); const viewer = await reader.newPage(); await viewer.goto(origin + '/login'); await viewer.locator('[name=account]').fill('mosaic-editor'); await viewer.locator('[name=password]').fill(password);  await viewer.getByRole('button', { name: '登录', exact: true }).click(); await viewer.waitForURL(origin + '/'); await chooseLanguage(viewer, 'en-US'); await viewer.goto(origin + '/site');
  await check('read-only site operators cannot edit inputs or bypass the write gate', async () => { assert.equal(await viewer.locator('#site-name-en-US').isDisabled(), true); assert.equal(await viewer.getByRole('button', { name: 'Save all', exact: true }).isEnabled(), false); assert.equal((await viewer.request.put(origin + '/api/site', { headers: { Origin: origin }, data: before })).status(), 403); });
  await command({ action: 'permissions', perms: ['platform:document:read','platform:document:write'] }); await viewer.reload();
  await check('site writers without media-read permission cannot open the media chooser', async () => assert.equal(await viewer.getByRole('button', { name: 'Choose from media library', exact: true }).isEnabled(), false));
  await command({ action: 'permissions', perms: ['platform:document:read','platform:document:write','platform:file:read'] }); await viewer.reload(); await viewer.getByRole('button', { name: 'Choose from media library', exact: true }).click();
  await check('media readers may choose a public image without being offered unauthorized uploads', async () => { await viewer.getByRole('dialog').getByRole('button', { name: 'Site logo.png' }).waitFor(); assert.equal(await viewer.getByRole('dialog').getByRole('button', { name: 'Upload', exact: true }).isEnabled(), false); assert.equal((await viewer.request.post(origin + '/api/media/upload', { headers: { Origin: origin }, multipart: { file: { name: 'denied.png', mimeType: 'image/png', buffer: bytes } } })).status(), 403); });
  await reader.close(); await selectTab('Brand');
  for (const width of [768,360]) { await page.setViewportSize({ width, height: 900 }); await check(`site configuration fits ${width}px without horizontal overflow`, async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))); }
  await chooseLanguage(page, 'zh-CN'); await check('saved feedback follows the current interface language', async () => { await page.getByRole('alert').getByText('已保存', { exact: true }).waitFor(); }); await page.screenshot({ path: join(artifacts, 'site-brand-zh-mobile.png'), fullPage: true }); await selectTab('SEO'); await page.screenshot({ path: join(artifacts, 'site-seo-zh-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.getByRole('button', { name: '切换主题', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.classList.contains('dark')); await page.evaluate(async () => { await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame); await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))); }); await page.screenshot({ path: join(artifacts, 'site-seo-dark.png'), fullPage: true });
  await visitorContext.close(); await page.goto(origin + '/i18n?namespace=portal');
}
