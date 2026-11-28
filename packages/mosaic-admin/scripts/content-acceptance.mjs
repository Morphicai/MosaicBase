import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';

export async function runContentAcceptance({ page, browser, origin, portalOrigin, apiPort, root, check, chooseLanguage, artifacts, command, password }) {
  page.setDefaultTimeout(20000);
  const dialog = () => page.getByRole('dialog');
  await chooseLanguage(page, 'en-US');
  await page.goto(origin + '/categories'); await page.getByRole('button', { name: 'New category', exact: true }).click();
  await dialog().getByLabel('Name', { exact: true }).fill('Acceptance content'); await dialog().getByLabel('Identifier', { exact: true }).fill('acceptance-content');
  await page.route('**/api/categories', route => route.request().method() === 'POST' ? route.abort() : route.continue(), { times: 1 }); await dialog().getByRole('button', { name: 'Create', exact: true }).click();
  await check('category network failure keeps input, reports the failure and releases the submit button', async () => { await dialog().getByRole('alert').waitFor(); assert.equal(await dialog().getByLabel('Name', { exact: true }).inputValue(), 'Acceptance content'); assert.equal(await dialog().getByRole('button', { name: 'Create', exact: true }).isEnabled(), true); });
  await dialog().getByRole('button', { name: 'Create', exact: true }).click(); await dialog().waitFor({ state: 'hidden' });
  const categoryRow = page.locator('tr').filter({ hasText: 'Acceptance content' }); await categoryRow.getByRole('button', { name: 'Edit Acceptance content', exact: true }).click();
  await dialog().getByLabel('Description (optional)', { exact: true }).fill('Content lifecycle'); await dialog().getByRole('button', { name: 'Save', exact: true }).click(); await dialog().waitFor({ state: 'hidden' });
  await check('category create and edit are persisted through actual Core', async () => { const result = await (await page.request.get(origin + '/api/categories')).json(); assert(JSON.stringify(result).includes('Content lifecycle')); });
  await page.getByRole('row').filter({has: page.getByRole('cell',{name:'Blog',exact:true})}).getByRole('button',{name:'Edit Blog',exact:true}).click();
  await check('the starter Blog category is editable like other categories',async()=>{
    assert.equal(await dialog().getByLabel('Name',{exact:true}).isEnabled(),true);
    assert.equal(await dialog().getByLabel('Identifier',{exact:true}).isEnabled(),true);
    await dialog().getByLabel('Description (optional)',{exact:true}).fill('Blog editorial notes');
    await dialog().getByRole('button',{name:'Save',exact:true}).click();
    await dialog().waitFor({state:'hidden'});
    const result=await(await page.request.get(origin+'/api/categories')).json();
    assert(result.items.some(category => category.code === 'blog' && category.description === 'Blog editorial notes'));
  });
  await page.getByRole('button', { name: 'New category', exact: true }).click(); await dialog().getByLabel('Name', { exact: true }).fill('Unused acceptance'); await dialog().getByLabel('Identifier', { exact: true }).fill('unused-acceptance'); await dialog().getByRole('button', { name: 'Create', exact: true }).click(); await dialog().waitFor({ state: 'hidden' });
  const unused = page.locator('tr').filter({ hasText: 'Unused acceptance' }); await unused.getByRole('button', { name: 'Delete Unused acceptance', exact: true }).click(); await dialog().getByRole('textbox', { name: 'Confirm identifier', exact: true }).fill('unused-acceptance'); await dialog().getByRole('button', { name: 'Delete', exact: true }).click(); await dialog().waitFor({ state: 'hidden' });
  await check('an unused category can be deleted with its explicit identifier confirmation', async () => { await unused.waitFor({ state: 'hidden' }); });

  await page.goto(origin + '/articles/editor/new'); await page.locator('#a-title').fill('Content acceptance v1'); await page.locator('#a-slug').fill('content-acceptance'); await page.locator('.ProseMirror[contenteditable=true]').fill('Published v1 body');
  await page.getByRole('combobox', { name: 'Categories', exact: true }).click(); await page.getByRole('option', { name: 'Acceptance content', exact: true }).click(); await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await check('first direct publication enters the saved article editor', async () => { await page.waitForURL(/\/articles\/editor\/\d+$/); await page.getByRole('button', { name: 'Withdraw', exact: true }).waitFor(); });
  const id = new URL(page.url()).pathname.split('/').pop();
  const { createMosaicClient } = createRequire(join(root, 'packages/client-sdk/package.json'))('./dist/index.js');
  const sdk = createMosaicClient({ apiBaseUrl: `http://127.0.0.1:${apiPort}/api`, appId: 'content-acceptance' });
  await check('actual SDK reads the first published body with published state and normalized identity', async () => { const article = await sdk.article.getBySlug('content-acceptance', 'en-US'); assert.equal(article.title, 'Content acceptance v1'); assert.equal(article.status, 'published'); assert.equal(article.id, id); assert(article.content.includes('Published v1 body')); });
  await page.locator('#a-title').fill('Content acceptance v2'); await page.locator('#a-slug').fill('content-acceptance-v2'); await page.locator('.ProseMirror[contenteditable=true]').fill('Private v2 body');
  await page.route('**/api/articles/' + id, route => route.request().method() === 'PUT' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'unavailable' }) }) : route.continue(), { times: 1 }); await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await check('failed article save preserves the new title and body and permits retry', async () => { await page.getByRole('alert').getByText('unavailable', { exact: true }).waitFor(); assert.equal(await page.locator('#a-title').inputValue(), 'Content acceptance v2'); assert((await page.locator('.ProseMirror').innerText()).includes('Private v2 body')); assert.equal(await page.getByRole('button', { name: 'Save draft', exact: true }).isEnabled(), true); });
  await page.route('**/api/articles/' + id, route => route.request().method() === 'PUT' ? route.abort() : route.continue(), { times: 1 }); await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await check('a disconnected save also reports failure and releases its busy state', async () => { await page.getByRole('alert').getByText('Operation failed', { exact: true }).waitFor(); assert.equal(await page.getByRole('button', { name: 'Save draft', exact: true }).isEnabled(), true); });
  const [preview] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('button', { name: 'Authorized preview', exact: true }).click()]);
  await preview.waitForURL(url => url.pathname === `/en-US/preview/${id}`);
  await check('authorized preview saves current edits and renders the actual draft by identity', async () => { await preview.getByText('Private v2 body', { exact: true }).waitFor(); assert.equal(await preview.evaluate(() => window.opener === null), true); assert.match((await preview.locator('meta[name=robots]').getAttribute('content')) || '', /noindex/); });
  await check('SDK keeps v1 public while the authorized preview contains v2 and its new slug', async () => { assert.equal((await sdk.article.getBySlug('content-acceptance', 'en-US')).title, 'Content acceptance v1'); assert.equal(await sdk.article.getBySlug('content-acceptance-v2', 'en-US'), null); assert.equal((await sdk.article.list({ language: 'en-US', keyword: 'Content acceptance v2' })).total, 0); const anonymous = await fetch(portalOrigin + `/en-US/preview/${id}`); assert.equal(anonymous.status, 404); }); await preview.close();
  const docs = await page.context().newPage(); await docs.goto(portalOrigin + '/docs/sdk/articles?locale=en-US');
  await check('the public documentation really consumes the SDK during server rendering', async () => { await docs.getByTestId('sdk-article-results').getByText('Content acceptance v1', { exact: true }).waitFor(); assert.equal(await docs.getByTestId('sdk-article-results').getByText('Content acceptance v2', { exact: true }).count(), 0); });
  await check('reference Portal renders v1 through the SDK while the edited draft remains private',async()=>{const response=await fetch(portalOrigin+'/en-US/blog/content-acceptance');assert.equal(response.status,200);const html=await response.text();assert(html.includes('Published v1 body'));assert(!html.includes('Private v2 body'));assert(html.includes('lang="en-US"'));const list=await(await fetch(portalOrigin+'/en-US/blog?keyword=Content%20acceptance')).text();assert(list.includes('Content acceptance v1'));assert(!list.includes('Content acceptance v2'));});
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await page.getByRole('alert').getByText('Published', { exact: true }).waitFor();
  await check('publishing v2 switches actual SDK reads without a stale completed-response cache', async () => { assert.equal((await sdk.article.getBySlug('content-acceptance-v2', 'en-US')).title, 'Content acceptance v2'); assert.equal(await sdk.article.getBySlug('content-acceptance', 'en-US'), null); await docs.reload(); await docs.getByTestId('sdk-article-results').getByText('Content acceptance v2', { exact: true }).waitFor(); });

  await check('reference Portal and sitemap follow the new published SDK version and actual missing slug',async()=>{const response=await fetch(portalOrigin+'/en-US/blog/content-acceptance-v2');assert.equal(response.status,200);const html=await response.text();assert(html.includes('Private v2 body'));assert(html.includes('rel="canonical"'));const gone=await fetch(portalOrigin+'/en-US/blog/content-acceptance');assert.equal(gone.status,404);const sitemap=await(await fetch(portalOrigin+'/sitemap.xml')).text();assert(sitemap.includes('/en-US/blog/content-acceptance-v2'));assert(!sitemap.includes('/en-US/blog/content-acceptance</loc>'));await docs.goto(portalOrigin+'/en-US/blog/content-acceptance-v2');await docs.screenshot({path:join(artifacts,'portal-reference-article-en.png'),fullPage:true});});
  await page.getByRole('button', { name: 'Create translation', exact: true }).click(); await page.waitForURL(url => /\/articles\/editor\/\d+$/.test(url.pathname) && !url.pathname.endsWith('/' + id));
  const translationId = new URL(page.url()).pathname.split('/').pop();
  await check('a translation starts as a draft and stays out of public language reads', async () => { assert.equal(await sdk.article.getBySlug('content-acceptance-v2', 'zh-CN'), null); });
  await page.locator('#a-title').fill('内容验收中文'); await page.locator('.ProseMirror[contenteditable=true]').fill('独立的中文正文'); await page.getByRole('button', { name: 'Publish', exact: true }).click(); await page.getByRole('button', { name: 'Withdraw', exact: true }).waitFor();
  await check('translation publication preserves the English version and exposes only published peers', async () => { assert.equal((await sdk.article.getById(translationId, 'zh-CN')).title, '内容验收中文'); const english = await sdk.article.getById(id, 'en-US'); assert.equal(english.title, 'Content acceptance v2'); assert(english.translations.some(item => item.language === 'zh-CN')); });
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Continue', exact: true }).click(); await page.getByRole('alert').getByText('Withdrawn', { exact: true }).waitFor();
  await check('withdrawing one language removes it from SDK details and translation links only', async () => { assert.equal(await sdk.article.getById(translationId, 'zh-CN'), null); const english = await sdk.article.getById(id, 'en-US'); assert.equal(english.title, 'Content acceptance v2'); assert.equal(english.translations.some(item => item.language === 'zh-CN'), false); });
  await page.goto(origin+'/articles');await page.getByRole('combobox',{name:'Categories',exact:true}).click();await page.getByRole('option',{name:'Acceptance content',exact:true}).click();await page.getByRole('button',{name:'Search',exact:true}).click();
  await check('article category filtering survives navigation and reads the actual matching rows',async()=>{await page.waitForURL(url=>url.searchParams.get('categoryCode')==='acceptance-content');await page.getByRole('cell',{name:/Content acceptance v2/}).first().waitFor();const result=await(await page.request.get(origin+'/api/articles?categoryCode=blog')).json();assert.equal(result.items.some(article=>article.id===id),false);});
  await page.goto(origin + '/articles/editor/' + id); await page.locator('#a-title').focus(); await page.keyboard.press('Tab');
  await check('editor keyboard focus moves from title into the summary field', async () => { assert.equal(await page.locator(':focus').getAttribute('id'), 'a-summary'); });
  await page.screenshot({ path: join(artifacts, 'content-editor-en.png'), fullPage: true });
  for (const width of [768, 360]) {
    await page.setViewportSize({ width, height: 900 }); await page.evaluate(() => window.scrollTo(0, 0));
    await check(`article editor fits ${width}px without horizontal page overflow`, async () => { const overflow = await page.evaluate(() => [...document.querySelectorAll('main *')].map(element => ({ tag: element.tagName, classes: element.className?.toString().slice(0, 100), right: Math.round(element.getBoundingClientRect().right) })).filter(item => item.right > innerWidth + 1).slice(0, 8)); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), JSON.stringify(overflow)); });
  }
  await chooseLanguage(page, 'zh-CN'); await page.screenshot({ path: join(artifacts, 'content-editor-zh-mobile.png'), fullPage: true }); await page.setViewportSize({ width: 1440, height: 1000 });
  await command({ action: 'prepare' }); await command({ action: 'permissions', perms: ['platform:content:read'] });
  const member = await browser.newContext(); const viewer = await member.newPage(); await viewer.goto(origin + '/login'); await viewer.locator('[name=account]').fill('mosaic-editor'); await viewer.locator('[name=password]').fill(password);  await viewer.getByRole('button', { name: '登录', exact: true }).click(); await viewer.waitForURL(origin + '/'); await viewer.goto(origin + '/articles/editor/' + id);
  await check('read-only content users cannot edit controls or bypass the BFF write gate', async () => { assert.equal(await viewer.getByRole('button', { name: '保存草稿', exact: true }).isEnabled(), false); assert.equal(await viewer.locator('#a-title').isDisabled(), true); assert.equal(await viewer.locator('.ProseMirror').getAttribute('contenteditable'), 'false'); assert.equal(await viewer.evaluate(async id => (await fetch('/api/articles/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Denied' }) })).status, id), 403); });
  await member.close(); await docs.close(); await page.goto(origin + '/i18n?namespace=portal');
}
