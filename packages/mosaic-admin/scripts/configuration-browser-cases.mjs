import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// Selectors: isolated production DOM/ariaSnapshot and inspected import screenshots,
// 2026-10-19. Entry comparison uses the same rendered labels as its shadcn form.
export async function runConfigurationBrowserCases({ page, context, browser, origin, portalOrigin, apiOrigin, root, artifacts, password, command, check, chooseLanguage }) {
  const { BaseHttpService, I18nSDK } = createRequire(join(root, 'packages/client-sdk/package.json'))('./dist/index.js');
  const sdk = new I18nSDK(new BaseHttpService({ baseURL: apiOrigin + '/api' }), { cacheTtlMs: 0 });
  const send = async (owner, path, method = 'GET', data, status = 200) => {
    const response = await owner.request.fetch(origin + '/api/' + path, { method, headers: { Origin: origin }, ...(data === undefined ? {} : { data }) });
    assert.equal(response.status(), status, `Configuration fixture ${method} ${path}`); return response.json();
  };
  const entries = async () => (await send(context, 'i18n/entries?namespace=portal')).items;
  const editorRow = target => target.getByTestId('i18n-row-blog.searchPlaceholder');
  const dialog = target => target.getByRole('dialog');
  const shape = (input, preview) => ({ ...input, expectedNamespaceRevision: preview.expectedNamespaceRevision, previewDigest: preview.previewDigest, previewToken: preview.previewToken });
  const previewImport = async (target, input, chinese = false) => {
    await target.getByRole('button', { name: chinese ? '导入' : 'Import', exact: true }).click();
    await dialog(target).getByLabel('JSON', { exact: true }).fill(JSON.stringify(input));
    if (!chinese) {
      await dialog(target).getByRole('combobox', { name: 'Import mode', exact: true }).click();
      await target.getByRole('option', { name: 'Replace matching keys', exact: true }).click();
    }
    await dialog(target).getByRole('button', { name: chinese ? '预览差异' : 'Preview changes', exact: true }).click();
    await dialog(target).getByRole('button', { name: chinese ? '确认导入' : 'Confirm import', exact: true }).waitFor();
  };
  await chooseLanguage(page, 'en-US'); await page.setViewportSize({ width: 1440, height: 1000 });
  if (await page.evaluate(() => document.documentElement.classList.contains('dark'))) await page.getByRole('button', { name: 'Toggle theme', exact: true }).click();
  await command({ action: 'permissions', perms: ['platform:i18n:read', 'platform:i18n:write'] });
  const secondContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } }), second = await secondContext.newPage();
  const visitorContext = await browser.newContext(), visitor = await visitorContext.newPage();
  try {
    await secondContext.request.post(origin + '/api/preferences', { headers: { Origin: origin }, data: { locale: 'en-US' } });
    await second.goto(origin + '/login'); await second.getByLabel('Account', { exact: true }).fill('mosaic-editor'); await second.getByLabel('Password', { exact: true }).fill(password); await second.getByRole('button', { name: 'Sign in', exact: true }).click(); await second.waitForURL(origin + '/');
    await page.goto(origin + '/i18n?namespace=portal'); await second.goto(origin + '/i18n?namespace=portal');
    await editorRow(page).getByRole('button', { name: 'Edit', exact: true }).click(); await editorRow(second).getByRole('button', { name: 'Edit', exact: true }).click();
    await dialog(page).getByLabel('en-US', { exact: true }).fill('Editor A saved'); await dialog(second).getByLabel('en-US', { exact: true }).fill('Editor B retained');
    await dialog(page).getByRole('button', { name: 'Save', exact: true }).click(); await dialog(page).waitFor({ state: 'hidden' });
    await dialog(second).getByRole('button', { name: 'Save', exact: true }).click();
    await check('two actual editors retain conflicting word input without replacing another locale', async () => {
      await dialog(second).getByRole('button', { name: 'Review latest values', exact: true }).waitFor();
      assert.equal(await dialog(second).getByLabel('en-US', { exact: true }).inputValue(), 'Editor B retained');
      assert.equal((await sdk.load('portal', 'en-US'))['blog.searchPlaceholder'], 'Editor A saved');
      assert.equal(await dialog(second).getByRole('button', { name: 'Save', exact: true }).isDisabled(), true);
    });
    await dialog(second).getByRole('button', { name: 'Review latest values', exact: true }).click();
    await dialog(second).getByRole('button', { name: 'Use server version', exact: true }).waitFor();
    await second.screenshot({ path: join(artifacts, 'configuration-entry-comparison.png'), fullPage: true });
    await dialog(second).getByRole('button', { name: 'Use server version', exact: true }).click();
    await dialog(second).getByLabel('zh-CN', { exact: true }).fill('Editor B source'); await dialog(second).getByRole('button', { name: 'Save', exact: true }).click(); await dialog(second).waitFor({ state: 'hidden' });
    await check('only explicit server adoption advances the edit baseline and preserves its other languages', async () => {
      assert.equal((await sdk.load('portal', 'en-US'))['blog.searchPlaceholder'], 'Editor A saved');
      assert.equal((await sdk.load('portal', 'zh-CN'))['blog.searchPlaceholder'], 'Editor B source');
    });
    const documentUrl = portalOrigin + '/docs/sdk/i18n?locale=en-US'; await visitor.goto(documentUrl);
    const csr = visitor.getByRole('region', { name: 'Browser SDK demo', exact: true }).getByTestId('sdk-i18n-client-value');
    await csr.getByText('Editor A saved', { exact: true }).waitFor();
    const file = { namespace: 'portal', entries: { 'blog.searchPlaceholder': { translations: { 'zh-CN': 'Preview source', 'ja-JP': 'Preview target' } }, 'preview.new': { translations: { 'zh-CN': 'New key' } } } };
    await previewImport(page, file);
    await check('replace preview explicitly shows each cleared language before confirmation', async () => {
      await dialog(page).getByText('This import removes translations or remarks shown below.', { exact: true }).waitFor();
      assert((await dialog(page).innerText()).includes('en-US')); assert((await dialog(page).innerText()).includes('Removed'));
      await page.screenshot({ path: join(artifacts, 'configuration-import-preview.png'), fullPage: true });
    });
    await send(secondContext, 'i18n/entries', 'POST', { namespace: 'portal', key: 'after.preview', translations: { 'zh-CN': 'Independent new key' } });
    await dialog(page).getByRole('button', { name: 'Confirm import', exact: true }).click();
    await check('a namespace changed after preview rejects the whole import and preserves its exact JSON/mode', async () => {
      await dialog(page).getByRole('button', { name: 'Preview changes', exact: true }).waitFor();
      assert.equal(await dialog(page).getByLabel('JSON', { exact: true }).inputValue(), JSON.stringify(file));
      assert.equal(await dialog(page).getByRole('combobox', { name: 'Import mode', exact: true }).innerText(), 'Replace matching keys');
      assert.equal((await sdk.load('portal', 'en-US'))['blog.searchPlaceholder'], 'Editor A saved');
      assert.equal((await entries()).some(row => row.key === 'preview.new'), false);
    });
    await dialog(page).getByRole('button', { name: 'Preview changes', exact: true }).click(); await dialog(page).getByRole('button', { name: 'Confirm import', exact: true }).click(); await dialog(page).waitFor({ state: 'hidden' });
    await check('confirmed import reaches fresh SSR and explicit MF/CSR refresh while unlisted values stay intact', async () => {
      const values = await sdk.load('portal', 'en-US'); assert.equal(values['blog.searchPlaceholder'], 'Preview source'); assert.equal(values['after.preview'], 'Independent new key');
      const html = await (await fetch(documentUrl)).text(); assert.match(html, /data-testid="sdk-i18n-value"[^>]*>Preview source/);
      assert.equal(await csr.innerText(), 'Editor A saved');
      await visitor.getByRole('button', { name: 'Refresh current language', exact: true }).click(); await csr.getByText('Preview source', { exact: true }).waitFor();
    });
    const proofInput = { namespace: 'portal', mode: 'merge', entries: { 'proof.only': { translations: { 'zh-CN': 'Never applied' } } } };
    const ownPreview = await send(context, 'i18n/import/preview', 'POST', proofInput);
    await check('a different real operator cannot reuse an issued preview', async () => {
      await send(secondContext, 'i18n/import', 'POST', shape(proofInput, ownPreview), 403);
      assert.equal((await sdk.load('portal', 'zh-CN'))['proof.only'], undefined);
    });
    const lost = { namespace: 'portal', entries: { 'lost.import': { translations: { 'zh-CN': 'Stored once' } } } };
    await previewImport(page, lost);
    let committed;
    await page.route('**/api/i18n/import', async route => { const response = await route.fetch(); assert.equal(response.status(), 200); committed = await response.json(); await route.abort(); }, { times: 1 });
    await dialog(page).getByRole('button', { name: 'Confirm import', exact: true }).click(); await dialog(page).getByRole('alert').getByText('Action failed. Try again.', { exact: true }).waitFor();
    await dialog(page).getByRole('button', { name: 'Confirm import', exact: true }).click();
    await dialog(page).getByRole('button', { name: 'Preview changes', exact: true }).waitFor();
    await dialog(page).getByRole('button', { name: 'Preview changes', exact: true }).click(); await dialog(page).getByText('No values will change.', { exact: true }).waitFor();
    await dialog(page).getByRole('button', { name: 'Confirm import', exact: true }).click(); await dialog(page).waitFor({ state: 'hidden' });
    await check('lost import responses require a new preview and never duplicate committed rows or advance a no-op revision', async () => {
      const state = await send(context, 'i18n/entries?namespace=portal'); assert.equal(state.items.filter(row => row.key === 'lost.import').length, 1); assert.equal(state.namespaceRevision, committed.namespaceRevision);
    });
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    const bad = { namespace: 'portal', entries: { 'first.valid': { translations: { 'zh-CN': 'Must not be inserted' } }, 'later.invalid': { translations: { invalid_locale: 'Invalid' } } } };
    await dialog(page).getByLabel('JSON', { exact: true }).fill(JSON.stringify(bad)); await dialog(page).getByRole('button', { name: 'Preview changes', exact: true }).click();
    await check('invalid later batch entries preserve input without an earlier partial write', async () => {
      await dialog(page).getByRole('alert').waitFor(); assert.equal(await dialog(page).getByLabel('JSON', { exact: true }).inputValue(), JSON.stringify(bad));
      assert.equal((await entries()).some(row => row.key === 'first.valid'), false);
    });
    await dialog(page).getByLabel('JSON', { exact: true }).fill(JSON.stringify({ namespace: 'portal', entries: { constructor: { translations: { 'zh-CN': 'Dictionary constructor' } } } }));
    await dialog(page).getByRole('button', { name: 'Preview changes', exact: true }).click(); await dialog(page).getByRole('button', { name: 'Confirm import', exact: true }).click(); await dialog(page).waitFor({ state: 'hidden' });
    await check('JSON dictionary keys survive the real UI/API/SDK roundtrip without class conversion', async () => {
      assert.equal(await sdk.t('portal', 'constructor', 'en-US'), 'Dictionary constructor'); assert.equal(await sdk.t('portal', 'toString', 'en-US'), 'toString');
    });
    const revokedPreview = await send(secondContext, 'i18n/import/preview', 'POST', proofInput);
    await command({ action: 'permissions', perms: ['platform:i18n:read'] }); await second.reload();
    await check('revoked write permission hides mutation controls and refuses a still-valid signed confirmation', async () => {
      assert.equal(await second.getByRole('button', { name: 'Import', exact: true }).count(), 0); assert.equal(await second.getByRole('button', { name: 'Edit', exact: true }).count(), 0);
      await send(secondContext, 'i18n/import', 'POST', shape(proofInput, revokedPreview), 403);
    });
    const review = { namespace: 'portal', entries: { 'blog.searchPlaceholder': { translations: { 'zh-CN': 'Review only' } } } };
    for (const theme of ['light', 'dark']) {
      const dark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
      if (dark !== (theme === 'dark')) await page.getByRole('button', { name: 'Toggle theme', exact: true }).click();
      await page.setViewportSize({ width: 360, height: 800 }); await previewImport(page, review);
      await check(`the import review fits 360px in ${theme} theme and returns focus after Escape`, async () => {
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); assert(await dialog(page).evaluate(element => element.getBoundingClientRect().right <= innerWidth && element.scrollWidth <= element.clientWidth + 1));
        await page.screenshot({ path: join(artifacts, `configuration-review-${theme}-360.png`), fullPage: true });
        await dialog(page).getByRole('button', { name: 'Confirm import', exact: true }).focus(); assert(await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]')));
        await page.keyboard.press('Escape'); await dialog(page).waitFor({ state: 'hidden' }); await page.waitForFunction(() => document.activeElement?.textContent === 'Import');
      });
    }
    await page.setViewportSize({ width: 1440, height: 1000 }); await chooseLanguage(page, 'zh-CN'); await page.setViewportSize({ width: 360, height: 800 }); await previewImport(page, review, true);
    await check('Chinese review labels explain cleared values without exposing control tokens', async () => {
      await dialog(page).getByText('此次导入会清除下方标记的译文或备注。', { exact: true }).waitFor();
      assert(!(await dialog(page).innerText()).includes('previewToken')); await page.screenshot({ path: join(artifacts, 'configuration-review-zh-360.png'), fullPage: true });
    });
    await page.keyboard.press('Escape'); await page.setViewportSize({ width: 1440, height: 1000 });
  } finally { await secondContext.close(); await visitorContext.close(); }
}
