import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// Selectors confirmed against the isolated rendered editor and comparison dialog,
// ariaSnapshot + screenshots, 2026-10-19. Only disposable fixture identities/data.
export async function runContentSafetyCases({ page, context, browser, origin, apiOrigin, command, startSite, artifacts, root, account, password }) {
  const checks = [];
  const check = async (name, verify) => { await verify(); checks.push(name); console.log('PASS ' + name); };
  const send = async (owner, path, method, data) => {
    const response = await owner.request.fetch(origin + '/api/' + path, { method, headers: { Origin: origin }, ...(data ? { data } : {}) });
    assert(response.ok(), `Isolated content ${method} ${path} must pass`); return response.json();
  };
  const login = await (await fetch(apiOrigin + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account, password }) })).json();
  const coreToken = login.data.accessToken;
  const core = async (path, method = 'GET', data) => { const response = await fetch(apiOrigin + '/api/' + path, { method, headers: { Authorization: coreToken, ...(data ? { 'Content-Type': 'application/json' } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) }); assert(response.ok); return (await response.json()).data; };
  const siteOrigin = await startSite(coreToken);
  const { createOptimusClient } = createRequire(join(root, 'packages/client-sdk/package.json'))('./dist/index.js');
  const sdk = createOptimusClient({ apiBaseUrl: apiOrigin + '/api', appId: 'content-safety' });
  await command({ action: 'prepare' }); await command({ action: 'permissions', perms: ['platform:content:read', 'platform:content:write'] });
  const secondContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const second = await secondContext.newPage();
  try {
    await secondContext.request.post(origin + '/api/preferences', { headers: { Origin: origin }, data: { locale: 'en-US' } });
    await second.goto(origin + '/login'); await second.getByLabel('Account', { exact: true }).fill('mosaic-editor'); await second.getByLabel('Password', { exact: true }).fill(password); await second.getByRole('button', { name: 'Sign in', exact: true }).click(); await second.waitForURL(origin + '/');
    const initial = await send(context, 'articles', 'POST', { commandId: randomUUID(), title: 'Public v1', slug: 'content-safety', categoryId: 1, language: 'en-US', content: '<p>Public original body</p>' });
    await send(context, `articles/${initial.id}/publish`, 'POST', { commandId: randomUUID(), expectedRevision: initial.editRevision, versionId: initial.versionId });
    const editorUrl = origin + '/articles/editor/' + initial.id;
    await page.goto(editorUrl); await page.getByLabel('Title', { exact: true }).fill('Editor A v2'); await page.locator('.ProseMirror[contenteditable=true]').fill('Editor A fixed snapshot');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click(); await page.getByRole('alert').getByText('Saved', { exact: true }).waitFor();
    const savedA = await send(context, `articles/${initial.id}`, 'GET');
    const popupEvent = page.waitForEvent('popup'); await page.getByRole('button', { name: 'Authorized preview', exact: true }).click(); const preview = await popupEvent;
    await preview.getByText('Editor A fixed snapshot', { exact: true }).waitFor(); const previewUrl = preview.url();
    await second.goto(editorUrl); await second.getByLabel('Title', { exact: true }).fill('Editor B v3'); await second.locator('.ProseMirror[contenteditable=true]').fill('Editor B newer snapshot');
    await second.getByRole('button', { name: 'Save draft', exact: true }).click(); await second.getByRole('alert').getByText('Saved', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    await page.getByRole('button', { name: 'Compare latest content', exact: true }).waitFor();
    await check('two real users: stale publication preserves input and leaves the original public snapshot', async () => {
      assert.equal(await page.getByLabel('Title', { exact: true }).inputValue(), 'Editor A v2');
      assert.equal((await sdk.article.getBySlug('content-safety', 'en-US')).title, 'Public v1');
      assert.equal((await core(`article/${initial.id}/version`)).length, 3);
    });
    await check('authorized preview remains on A after B saves, with no opener, indexing or shared response cache', async () => {
      await preview.reload(); await preview.getByText('Editor A fixed snapshot', { exact: true }).waitFor();
      assert.equal(await preview.getByText('Editor B newer snapshot', { exact: true }).count(), 0);
      assert.equal(await preview.evaluate(() => window.opener === null), true);
      assert.match(await preview.locator('meta[name=robots]').getAttribute('content'), /noindex/);
      const response = await fetch(previewUrl); assert.match(response.headers.get('cache-control') || '', /no-store/);
    });
    await page.getByRole('button', { name: 'Compare latest content', exact: true }).click();
    const dialog = () => page.getByRole('dialog', { name: 'Compare edited content', exact: true });
    await check('comparison retains both snapshots and Escape returns focus without adopting a new baseline', async () => {
      assert((await dialog().getByLabel('Your input', { exact: true }).inputValue()).includes('Editor A fixed snapshot'));
      assert((await dialog().getByLabel('Latest server content', { exact: true }).inputValue()).includes('Editor B newer snapshot'));
      await page.screenshot({ path: join(artifacts, 'content-conflict-compare-en.png'), fullPage: true });
      await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.textContent === 'Compare latest content');
      await page.getByRole('button', { name: 'Publish', exact: true }).click(); await page.getByRole('button', { name: 'Compare latest content', exact: true }).waitFor();
      assert.equal((await sdk.article.getBySlug('content-safety', 'en-US')).title, 'Public v1');
    });
    await page.getByRole('button', { name: 'Compare latest content', exact: true }).click();
    await page.setViewportSize({ width: 360, height: 800 });
    await check('comparison and editor fit a 360px screen in dark and light themes', async () => {
      for (const theme of ['dark', 'light']) {
        await page.evaluate(theme => { document.documentElement.classList.toggle('dark', theme === 'dark'); localStorage.setItem('mosaic-admin-theme', theme); }, theme);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert(await dialog().evaluate(element => element.getBoundingClientRect().right <= innerWidth));
        await page.screenshot({ path: join(artifacts, `content-compare-${theme}-360.png`), fullPage: true });
      }
    });
    await dialog().getByRole('button', { name: 'Use server version', exact: true }).click();
    await check('only explicit server adoption updates the form and allows publishing B as the confirmed version', async () => {
      assert.equal(await page.getByLabel('Title', { exact: true }).inputValue(), 'Editor B v3');
      await page.getByRole('button', { name: 'Publish', exact: true }).click(); await page.getByRole('alert').getByText('Published', { exact: true }).waitFor();
      assert.equal((await sdk.article.getBySlug('content-safety', 'en-US')).title, 'Editor B v3');
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    const before = await core(`article/${initial.id}/version`), attempts = [];
    await page.getByLabel('Title', { exact: true }).fill('Lost save response');
    await page.route(`**/api/articles/${initial.id}`, async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      attempts.push(route.request().postDataJSON()); const committed = await route.fetch(); assert.equal(committed.status(), 200); await route.abort();
    }, { times: 1 });
    await page.getByRole('button', { name: 'Save draft', exact: true }).click(); await page.getByRole('alert').getByText('Operation failed', { exact: true }).waitFor();
    const retryResponse = page.waitForResponse(response => response.url() === origin + `/api/articles/${initial.id}` && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click(); const retry = await retryResponse;
    await check('a committed save with a lost response retries the original command without another snapshot', async () => {
      assert.equal(retry.status(), 200); assert.equal(retry.request().postDataJSON().commandId, attempts[0].commandId);
      assert.equal((await core(`article/${initial.id}/version`)).length, before.length + 1);
      assert.equal(await page.getByLabel('Title', { exact: true }).inputValue(), 'Lost save response');
    });
    const current = await send(context, `articles/${initial.id}`, 'GET');
    await core(`article/${initial.id}/version/${savedA.versionId}`, 'DELETE', { commandId: randomUUID(), expectedRevision: current.editRevision });
    await check('removing the signed old snapshot gives Core 410 and a localized regeneration message on the actual Site', async () => {
      const token = new URL(previewUrl).searchParams.get('token');
      assert.equal((await fetch(apiOrigin + `/api/public/articles/preview/${initial.id}?token=${encodeURIComponent(token)}`)).status, 410);
      await preview.reload(); await preview.getByText('This preview snapshot has been removed. Generate a new preview link in the administration workspace.', { exact: true }).waitFor();
      assert.equal(await preview.getByText('Editor B newer snapshot', { exact: true }).count(), 0);
    });
    await preview.close();
    await page.goto(origin + '/articles/editor/new'); await page.getByLabel('Title', { exact: true }).fill('Lost create response'); await page.getByLabel('Slug', { exact: true }).fill('content-create-retry'); await page.locator('.ProseMirror[contenteditable=true]').fill('Create exactly once');
    await page.getByRole('combobox', { name: 'Categories', exact: true }).click(); await page.getByRole('option', { name: 'News', exact: true }).click();
    let committedCreate, createCommand;
    await page.route('**/api/articles', async route => { createCommand = route.request().postDataJSON().commandId; const response = await route.fetch(); assert.equal(response.status(), 200); committedCreate = await response.json(); await route.abort(); }, { times: 1 });
    await page.getByRole('button', { name: 'Save draft', exact: true }).click(); await page.getByRole('alert').getByText('Operation failed', { exact: true }).waitFor();
    await check('unknown creation preserves and locks its input until the same request is confirmed', async () => { assert.equal(await page.getByLabel('Title', { exact: true }).isDisabled(), true); });
    const createdResponse = page.waitForResponse(response => response.url().endsWith('/api/articles') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click(); const confirmed = await createdResponse;
    await check('retrying unknown creation enters its original article with one snapshot and the same command identity', async () => {
      assert.equal(confirmed.request().postDataJSON().commandId, createCommand);
      assert.equal((await confirmed.json()).id, committedCreate.id);
      await page.waitForURL(origin + '/articles/editor/' + committedCreate.id);
      assert.equal((await core(`article/${committedCreate.id}/version`)).length, 1);
    });
    // Occupied target-language slug: the Core command owns fallback and the receipt.
    const blocker = await send(context, 'articles', 'POST', { commandId: randomUUID(), title: 'Unrelated Chinese slug owner', slug: 'content-safety', categoryId: 1, language: 'zh-CN', content: '<p>Unrelated</p>' });
    await page.goto(editorUrl);
    let translationAck, translationCommand;
    await page.route(`**/api/articles/${initial.id}/translations`, async route => { translationCommand = route.request().postDataJSON().commandId; const response = await route.fetch(); assert.equal(response.status(), 200); translationAck = await response.json(); await route.abort(); }, { times: 1 });
    await page.getByRole('button', { name: 'Create translation', exact: true }).click(); await page.getByRole('alert').getByText('Operation failed', { exact: true }).waitFor();
    // Remove the original slug blocker too: retries cannot re-decide the candidate.
    await core(`article/${blocker.id}`, 'DELETE', { commandId: randomUUID(), expectedRevision: blocker.editRevision });
    const translatedResponse = page.waitForResponse(response => response.url().endsWith(`/api/articles/${initial.id}/translations`) && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Create translation', exact: true }).click(); const translationRetry = await translatedResponse;
    await check('translation response loss replays one Core intent despite a slug fallback and later removal of its blocker', async () => {
      assert.equal(translationRetry.status(), 200); assert.equal(translationRetry.request().postDataJSON().commandId, translationCommand);
      assert.equal((await translationRetry.json()).id, translationAck.id);
      await page.waitForURL(url => url.origin === origin && url.pathname === '/articles/editor/' + translationAck.id);
      assert.equal(await page.getByLabel('Slug', { exact: true }).inputValue(), 'content-safety-zh');
      assert.equal((await core(`article/${translationAck.id}/version`)).length, 1);
      assert.equal(await sdk.article.getById(String(translationAck.id), 'zh-CN'), null);
    });
    await core(`article/${translationAck.id}`, 'DELETE', { commandId: randomUUID(), expectedRevision: translationAck.editRevision });
    await page.goto(editorUrl);
    let removedTranslation;
    await page.route(`**/api/articles/${initial.id}/translations`, async route => { const response = await route.fetch(); assert.equal(response.status(), 200); removedTranslation = await response.json(); await route.abort(); }, { times: 1 });
    await page.getByRole('button', { name: 'Create translation', exact: true }).click(); await page.getByRole('alert').getByText('Operation failed', { exact: true }).waitFor();
    await core(`article/${removedTranslation.id}`, 'DELETE', { commandId: randomUUID(), expectedRevision: removedTranslation.editRevision });
    await page.getByRole('button', { name: 'Create translation', exact: true }).click();
    await check('a retried translation whose committed target was deleted reports removal and keeps the source editor', async () => {
      await page.getByRole('alert').getByText('The command completed, but its article or snapshot was later removed. Check the article list.', { exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, '/articles/editor/' + initial.id);
      assert.equal(await page.getByLabel('Title', { exact: true }).inputValue(), 'Lost save response');
      assert.equal((await core('article?translationGroup=' + encodeURIComponent(initial.translationGroup))).items.length, 1);
    });
    await command({ action: 'permissions', perms: ['platform:content:read'] }); await second.reload();
    await check('read-only user cannot edit controls or replay a previously valid write', async () => {
      assert.equal(await second.getByLabel('Title', { exact: true }).isDisabled(), true);
      const response = await secondContext.request.post(origin + `/api/articles/${initial.id}/publish`, { headers: { Origin: origin }, data: { commandId: randomUUID(), expectedRevision: current.editRevision, versionId: current.versionId } }); assert.equal(response.status(), 403);
    });
    await context.request.post(origin + '/api/preferences', { headers: { Origin: origin }, data: { locale: 'zh-CN' } });
    await page.goto(editorUrl); await page.getByLabel('标题', { exact: true }).fill('保留中文输入');
    const baseline = await send(context, `articles/${initial.id}`, 'GET');
    await send(context, `articles/${initial.id}`, 'PUT', { commandId: randomUUID(), expectedRevision: baseline.editRevision, title: '服务器中文标题' });
    await page.getByRole('button', { name: '保存草稿', exact: true }).click();
    await check('Chinese conflicts use localized controls and preserve editable text', async () => {
      await page.getByRole('button', { name: '比较服务器最新内容', exact: true }).waitFor();
      assert.equal(await page.getByLabel('标题', { exact: true }).inputValue(), '保留中文输入');
      await page.screenshot({ path: join(artifacts, 'content-conflict-zh.png'), fullPage: true });
    });
    return { checks: checks.length };
  } finally { await secondContext.close(); }
}
