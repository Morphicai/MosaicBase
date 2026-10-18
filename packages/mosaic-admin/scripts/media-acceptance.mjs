import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function runMediaAcceptance({ page, browser, origin, portalOrigin, apiPort, root, artifacts, password, check, chooseLanguage, command }) {
  page.setDefaultTimeout(20000);
  const sharp = createRequire(join(root, 'packages/optimus-api/package.json'))('sharp');
  const red = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 220, g: 38, b: 38 } } }).png().toBuffer();
  const blue = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 37, g: 99, b: 235 } } }).png().toBuffer();
  const diskObject = (inventory, item, variant = 'original') => { const object = inventory.objects.find(object => String(object.fileId) === String(item.id) && object.variant === variant); return object ? inventory.files.find(file => file.key === object.objectKey) : undefined; };
  const anonymousPath = item => '/api/proxy/file/' + encodeURIComponent(item.fileKey);
  const hash = value => createHash('sha256').update(value).digest('hex');
  const absolute = (base, path) => new URL(path, base).toString();
  const privateName = 'Mosaic private.png', publicName = 'Mosaic 蓝色图片.png';
  const dialog = () => page.getByRole('dialog');
  const card = name => page.locator('[data-slot=card]').filter({ hasText: name });
  const media = async name => { const result = await (await page.request.get(origin + '/api/media?keyword=' + encodeURIComponent(name))).json(); const item = result.items.find(item => item.originalName === name); assert(item, 'Uploaded media record is missing'); return item; };
  const visibility = async value => { await page.getByRole('combobox', { name: 'Upload visibility', exact: true }).click(); await page.getByRole('option', { name: value === 'public' ? 'Public' : 'Private', exact: true }).click(); };
  const upload = async (name, buffer, mimeType = 'image/png') => {
    const [response] = await Promise.all([page.waitForResponse(response => response.url().endsWith('/api/media/upload') && response.request().method() === 'POST'), page.getByLabel('Choose files', { exact: true }).setInputFiles({ name, mimeType, buffer })]);
    assert.equal(response.status(), 200); await page.getByRole('button', { name: 'Upload', exact: true }).waitFor(); await card(name).waitFor(); return media(name);
  };
  await chooseLanguage(page, 'en-US'); await page.goto(origin + '/media');
  await page.route('**/api/media/upload', route => route.abort(), { times: 1 }); await page.getByLabel('Choose files', { exact: true }).setInputFiles({ name: privateName, mimeType: 'image/png', buffer: red });
  await check('an interrupted upload reports failure and permits the same file to be selected again', async () => { await page.getByRole('button', { name: 'Upload', exact: true }).waitFor(); assert.equal(await page.getByRole('button', { name: 'Upload', exact: true }).isEnabled(), true); await page.getByText('Could not upload Mosaic private.png. Check the connection and try again.', {exact:true}).waitFor(); });
  const own = await upload(privateName, red);
  await check('new uploads default to private and their real image is visible to the owner', async () => { assert.equal(own.accessType, 'private'); await page.waitForFunction(name => [...document.querySelectorAll('img')].some(image => image.alt === name && image.complete && image.naturalWidth === 64), privateName); });
  await visibility('public'); const shared = await upload(publicName, blue);
  await check('explicit public upload preserves its Unicode original name and exact anonymous bytes', async () => { assert.equal(shared.accessType, 'public'); assert.equal(shared.originalName, publicName); const response = await fetch(absolute(origin, shared.url)); assert.equal(response.status, 200); assert.equal(hash(Buffer.from(await response.arrayBuffer())), hash(blue)); });
  await check('HTTP media search, visibility and pagination retain their validated query values', async () => {
    const list = async query => { const response = await page.request.get(origin + '/api/media?' + query); assert.equal(response.status(), 200); return response.json(); };
    assert.equal((await list('keyword=does-not-exist')).total, 0);
    assert.equal((await list('keyword=' + encodeURIComponent(publicName))).total, 1);
    const visible = await list('accessType=public'); assert.equal(visible.total, 1); assert.equal(visible.items[0].id, shared.id);
    const privateFiles = await list('accessType=private'); assert.equal(privateFiles.total, 1); assert.equal(privateFiles.items[0].id, own.id);
    const second = await list('page=2&pageSize=1&accessType=all'); assert.equal(second.page, 2); assert.equal(second.pageSize, 1); assert.equal(second.items.length, 1); assert.equal(second.items[0].id, own.id);
  });
  await page.screenshot({ path: join(artifacts, 'media-en.png'), fullPage: true });
  await check('the actual local provider creates a real JPEG thumbnail and matching disk objects', async () => { assert(shared.thumbnailUrl); const response = await fetch(absolute(origin, shared.thumbnailUrl)); assert.equal(response.status, 200); const bytes = Buffer.from(await response.arrayBuffer()); const metadata = await sharp(bytes).metadata(); assert.equal(metadata.width, 200); assert.equal(metadata.height, 200); const inventory = await command({ action: 'media-inventory' }); assert.equal(inventory.provider, 'LocalStorageService'); assert.equal(diskObject(inventory, shared).sha256, hash(blue)); assert.equal(diskObject(inventory, shared, 'thumbnail').sha256, hash(bytes)); });
  const ownPath = '/api/media/' + own.id + '/content';
  await check('private originals and derived thumbnails reject anonymous reads while the owner gets uncached bytes', async () => { assert.equal((await fetch(absolute(origin, anonymousPath(own)))).status, 403); if (own.thumbnailUrl) assert.equal((await fetch(absolute(origin, own.thumbnailUrl))).status, 403); assert.equal((await fetch(origin + ownPath)).status, 401); const response = await page.request.get(origin + ownPath); assert.equal(response.status(), 200); assert.equal(hash(await response.body()), hash(red)); assert.match(response.headers()['cache-control'], /private.*no-store/); });
  await card(privateName).getByRole('button', { name: 'Preview ' + privateName, exact: true }).first().click();
  await check('private preview and opening a real new tab use the authenticated registered-ID route', async () => { await dialog().getByRole('heading', { name: privateName, exact: true }).waitFor(); await page.waitForFunction(() => { const image = document.querySelector('[role=dialog] img'); return image?.complete && image.naturalWidth === 64; }); const [tab] = await Promise.all([page.context().waitForEvent('page'), dialog().getByRole('link', { name: 'Open in new window', exact: true }).click()]); await tab.waitForFunction(() => document.querySelector('img')?.naturalWidth === 64); assert.equal(new URL(tab.url()).pathname, ownPath); await tab.close(); });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await dialog().getByRole('button', { name: 'Copy path', exact: true }).click();
  await check('copying a private path gives the authenticated path and visible dialog feedback', async () => { assert.equal(await page.evaluate(() => navigator.clipboard.readText()), ownPath); await dialog().getByRole('status').getByText('Path copied', { exact: true }).waitFor(); });
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: () => Promise.reject(new Error('Forced clipboard fallback')) }));
  await dialog().getByRole('button', { name: 'Copy full URL', exact: true }).click();
  await check('clipboard fallback works inside the focus-trapped preview dialog', async () => { assert.equal(await page.evaluate(() => navigator.clipboard.readText()), origin + ownPath); await page.evaluate(() => { delete navigator.clipboard.writeText; }); });
  await page.screenshot({ path: join(artifacts, 'media-private-preview.png'), fullPage: true });
  await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'hidden' });
  await check('closing media preview restores focus to its actual card trigger', async () => { assert.equal(await page.locator(':focus').getAttribute('aria-label'), 'Preview ' + privateName); });

  await command({ action: 'prepare' }); await command({ action: 'permissions', perms: ['platform:file:read'] });
  const reader = await browser.newContext(); const viewer = await reader.newPage(); const viewerErrors = []; viewer.on('pageerror', error => viewerErrors.push(error.message));
  await viewer.goto(origin + '/login'); await viewer.locator('[name=account]').fill('mosaic-editor'); await viewer.locator('[name=password]').fill(password);  await viewer.getByRole('button', { name: '登录', exact: true }).click(); await viewer.waitForURL(origin + '/'); await chooseLanguage(viewer, 'en-US'); await viewer.goto(origin + '/media');
  await check('another read-only operator cannot read private bytes or upload through the BFF', async () => { assert.equal((await viewer.request.get(origin + ownPath)).status(), 403); assert.equal(await viewer.getByRole('button', { name: 'Upload', exact: true }).isEnabled(), false); assert.equal((await viewer.request.post(origin + '/api/media/upload', { headers: { Origin: origin }, multipart: { file: { name: 'denied.png', mimeType: 'image/png', buffer: red } } })).status(), 403); });

  const ownerCookie = (await page.context().cookies()).find(cookie => cookie.name === 'mosaic_admin_session'); const ownerToken = decodeURIComponent(ownerCookie.value);
  const portalContext = await browser.newContext();
  await check('the real C-end proxy preserves binary multipart bytes through to local storage', async () => { const response = await portalContext.request.post(portalOrigin + '/api/files/upload', { headers: { Authorization: 'Bearer ' + ownerToken }, multipart: { business: 'admin-media', accessType: 'private', purpose: 'media', uploadId: randomUUID(), file: { name: 'Portal bytes.png', mimeType: 'image/png', buffer: blue } } }); assert.equal(response.status(), 200); const body = await response.json(); assert.equal(body.code, 200); const saved = await media('Portal bytes.png'); const inventory = await command({ action: 'media-inventory' }); assert.equal(diskObject(inventory, saved).sha256, hash(blue)); });
  await visibility('private');
  const audioFile = join(artifacts, 'sample.mp3'), videoFile = join(artifacts, 'sample.webm');
  const audio = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5', '-q:a', '9', '-y', audioFile], { timeout: 15000 }); assert.equal(audio.status, 0, 'Audio fixture generation failed');
  const video = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=48x32:d=0.5', '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-y', videoFile], { timeout: 15000 }); assert.equal(video.status, 0, 'Video fixture generation failed');
  for (const [name, bytes, mime, tag] of [['Mosaic sample.mp3', readFileSync(audioFile), 'audio/mpeg', 'audio'], ['Mosaic sample.webm', readFileSync(videoFile), 'video/webm', 'video']]) {
    await upload(name, bytes, mime); await card(name).getByRole('button', { name: 'Preview ' + name, exact: true }).first().click();
    await check(`private ${tag} previews load actual metadata and play`, async () => { await page.waitForFunction(tag => { const element = document.querySelector('[role=dialog] ' + tag); return element?.readyState >= 1 && element.duration > 0; }, tag); await dialog().locator(tag).evaluate(async element => { await element.play(); element.pause(); }); });
    await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'hidden' });
  }
  await visibility('public');
  await page.getByLabel('Choose files', { exact: true }).setInputFiles([{ name: 'Batch good.png', mimeType: 'image/png', buffer: blue }, { name: 'Batch bad.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg onload="alert(1)"></svg>') }]);
  await check('partial batch failure keeps successful files and exposes the rejected-file error', async () => { await card('Batch good.png').waitFor(); await page.getByRole('alert').getByText(/File rejected/).waitFor(); assert.equal(await page.getByRole('button', { name: 'Upload', exact: true }).isEnabled(), true); const result = await (await page.request.get(origin + '/api/media?keyword=Batch%20bad.svg')).json(); assert.equal(result.total, 0); });
  await page.getByLabel('Choose files', { exact: true }).setInputFiles({ name: 'Too large.png', mimeType: 'image/png', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
  await check('oversized files give actionable feedback and leave upload available', async () => { await page.getByRole('alert').getByText('Too large.png exceeds the 10 MB limit.', { exact: true }).waitFor(); assert.equal(await page.getByRole('button', { name: 'Upload', exact: true }).isEnabled(), true); });
  const unused = await media('Batch good.png'), unusedObjects = (await command({ action: 'media-inventory' })).objects.filter(object => String(object.fileId) === String(unused.id)).map(object => object.objectKey); await card('Batch good.png').getByRole('button', { name: 'Delete Batch good.png', exact: true }).click(); await dialog().getByLabel('Confirm filename', { exact: true }).fill('Batch good.png'); await dialog().getByRole('button', { name: 'Delete', exact: true }).click();
  await check('deleting unused media removes the record, original and derived thumbnail', async () => { await card('Batch good.png').waitFor({ state: 'hidden' }); const inventory = await command({ action: 'media-inventory' }); assert.equal(inventory.files.some(file => unusedObjects.includes(file.key)), false); assert([403, 404].includes((await fetch(absolute(origin, unused.url))).status)); });

  await page.goto(origin + '/articles/editor/new'); await page.locator('#a-title').fill('Media acceptance article'); await page.locator('#a-slug').fill('media-acceptance'); await page.locator('.ProseMirror[contenteditable=true]').fill('Before after'); await page.locator('.ProseMirror').focus(); await page.keyboard.press('Home'); for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  let pickerRequests = 0;
  const countPickerRequest = request => { if (request.url().includes('/api/media?')) pickerRequests++; }; page.on('request', countPickerRequest);
  await page.route('**/api/media?*', route => route.abort(), { times: 1 }); await page.getByRole('button', { name: 'Insert image', exact: true }).click();
  await check('the media picker holds its failed-query state and retries only on demand', async () => { await dialog().getByRole('button', { name: 'Retry', exact: true }).waitFor(); assert.equal(pickerRequests, 1); await dialog().getByRole('button', { name: 'Retry', exact: true }).click(); await dialog().getByRole('button', { name: publicName }).waitFor(); assert.equal(pickerRequests, 2); assert.equal(await dialog().getByRole('button', { name: privateName }).isEnabled(), false); });
  page.off('request', countPickerRequest);
  await page.screenshot({ path: join(artifacts, 'media-picker-en.png'), fullPage: true });
  await page.setViewportSize({ width: 360, height: 780 });
  await check('the media picker fits a narrow viewport and exposes a localized close control', async () => { assert(await dialog().evaluate(element => element.getBoundingClientRect().right <= innerWidth && element.scrollWidth <= element.clientWidth)); await dialog().getByRole('button', { name: 'Close', exact: true }).waitFor(); await page.screenshot({ path: join(artifacts, 'media-picker-mobile.png'), fullPage: true }); });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await dialog().getByRole('button', { name: publicName }).click(); await dialog().waitFor({ state: 'hidden' }); await page.keyboard.type('Continued ');
  await check('selecting a public image preserves cursor placement and typing after the image', async () => { const html = await page.locator('.ProseMirror').innerHTML(); assert(html.includes('<img')); assert(html.indexOf('Before') < html.indexOf('<img')); assert(html.indexOf('Continued') > html.indexOf('<img')); });
  await page.getByRole('button', { name: /Choose or upload cover images/ }).click(); await dialog().getByRole('button', { name: publicName }).click(); await dialog().waitFor({ state: 'hidden' });
  await page.getByRole('combobox', { name: 'Categories', exact: true }).click(); await page.getByRole('option', { name: 'News', exact: true }).click(); await page.getByRole('button', { name: 'Publish', exact: true }).click(); await page.waitForURL(/\/articles\/editor\/\d+$/);
  const { createOptimusClient } = createRequire(join(root, 'packages/client-sdk/package.json'))('./dist/index.js');
  const sdk = createOptimusClient({ apiBaseUrl: `http://127.0.0.1:${apiPort}/api`, appId: 'media-acceptance' });
  await check('published article SDK output contains real public body and cover media', async () => { const article = await sdk.article.getBySlug('media-acceptance', 'en-US'); assert(article.content.includes(shared.url)); assert(article.coverImages.includes(shared.url)); const response = await fetch(absolute(portalOrigin, shared.url)); assert.equal(response.status, 200); assert.equal(hash(Buffer.from(await response.arrayBuffer())), hash(blue)); });
  const visitor = await portalContext.newPage(); await visitor.goto(portalOrigin + '/en-US/blog/media-acceptance');
  await check('an anonymous C-end article renders its actual uploaded images', async () => { const images = visitor.locator('article img'); assert((await images.count()) > 0); for (const image of await images.all()) { await image.scrollIntoViewIfNeeded(); await image.evaluate(image => image.decode()); assert((await image.evaluate(image => image.naturalWidth)) > 0); } });
  await page.goto(origin + '/media'); await card(publicName).getByRole('button', { name: 'Delete ' + publicName, exact: true }).click(); await dialog().getByLabel('Confirm filename', { exact: true }).fill(publicName); await dialog().getByRole('button', { name: 'Delete', exact: true }).click();
  await check('referenced image deletion is blocked with localized, retryable feedback', async () => { await dialog().getByText('This file is referenced by a content version or site settings and cannot be deleted.', { exact: true }).waitFor(); assert.equal(await dialog().getByRole('button', { name: 'Delete', exact: true }).isEnabled(), true); assert.equal((await fetch(absolute(origin, shared.url))).status, 200); await dialog().getByRole('button', { name: 'Cancel', exact: true }).click(); });
  const before = await command({ action: 'media-inventory' }); await command({ action: 'restart' });
  await check('complete Core restart preserves actual local originals, thumbnails and authorization', async () => { const after = await command({ action: 'media-inventory' }); assert.equal(after.provider, 'LocalStorageService'); assert.deepEqual(after.files.sort((a,b) => a.key.localeCompare(b.key)), before.files.sort((a,b) => a.key.localeCompare(b.key))); assert.equal(hash(Buffer.from(await (await fetch(absolute(origin, shared.url))).arrayBuffer())), hash(blue)); assert.equal(hash(await (await page.request.get(origin + ownPath)).body()), hash(red)); assert.equal((await viewer.request.get(origin + ownPath)).status(), 403); assert.equal((await fetch(absolute(origin, anonymousPath(own)))).status, 403); writeFileSync(join(artifacts, 'media-storage.json'), JSON.stringify(after, null, 2)); });
  await page.reload(); await page.getByRole('button', { name: 'Toggle theme', exact: true }).click();
  await check('media remains readable in the dark theme after color transitions settle', async () => {
    await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
    await page.evaluate(async () => { await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame); await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))); });
    const colors = await card(publicName).getByRole('button', { name: 'Preview ' + publicName, exact: true }).last().evaluate(button => ({ control: getComputedStyle(button).color, body: getComputedStyle(document.body).color })); assert.equal(colors.control, colors.body);
    await page.screenshot({ path: join(artifacts, 'media-dark.png'), fullPage: true });
  });
  await page.getByRole('button', { name: 'Toggle theme', exact: true }).click(); await page.setViewportSize({ width: 360, height: 780 }); await chooseLanguage(page, 'zh-CN');
  await check('the bilingual media library fits a narrow viewport', async () => { assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await page.screenshot({ path: join(artifacts, 'media-zh-mobile.png'), fullPage: true }); });
  assert.deepEqual(viewerErrors, []); await reader.close(); await portalContext.close(); await page.goto(origin + '/i18n?namespace=portal');
}
