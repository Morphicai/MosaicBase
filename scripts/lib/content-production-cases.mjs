import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/** Actual candidate images, generated installation identity and owned data only. */
export async function runContentProductionCases({ request, page, origin, portalOrigin, fetch, check }) {
  const input = { commandId: randomUUID(), title: 'Container safe content', slug: 'container-safe-content', language: 'en-US', categoryId: 1, content: '<p>Safe public v1</p>' };
  const one = await request('articles', 'POST', input);
  const published = await request(`articles/${one.id}/publish`, 'POST', { commandId: randomUUID(), expectedRevision: one.editRevision, versionId: one.versionId });
  const save = { commandId: randomUUID(), expectedRevision: published.editRevision, content: '<p>Confirmed snapshot A</p>' };
  const a = await request(`articles/${one.id}`, 'PUT', save);
  const preview = await request('preview-link', 'POST', { articleId: String(one.id), versionId: a.versionId });
  const b = await request(`articles/${one.id}`, 'PUT', { commandId: randomUUID(), expectedRevision: a.editRevision, content: '<p>Confirmed snapshot B</p>' });
  await check('candidate content commands reject missing and stale publication inputs without switching public bytes', async () => {
    const path = origin + `/api/articles/${one.id}/publish`;
    assert.equal((await page.request.post(path, { headers: { Origin: origin }, data: {} })).status(), 400);
    const stale = await page.request.post(path, { headers: { Origin: origin }, data: { commandId: randomUUID(), expectedRevision: a.editRevision, versionId: a.versionId } });
    assert.equal(stale.status(), 409); assert.equal((await stale.json()).failureCode, 'CONTENT_REVISION_CONFLICT');
    const publicPage = await (await fetch(portalOrigin + '/en-US/blog/container-safe-content')).text();
    assert(publicPage.includes('Safe public v1')); assert(!publicPage.includes('Confirmed snapshot B'));
  });
  await check('candidate retries return original creation/save acknowledgements and preserve a newer draft', async () => {
    assert.deepEqual(await request('articles', 'POST', input), one);
    assert.deepEqual(await request(`articles/${one.id}`, 'PUT', save), a);
    assert.equal((await request(`articles/${one.id}`)).versionId, b.versionId);
    const page = await request('articles?keyword=Container%20safe%20content');
    assert.equal(page.items.filter(item => String(item.id) === String(one.id)).length, 1);
  });
  await check('candidate preview binds exact snapshot and language while normal anonymous reads retain their public version', async () => {
    const html = await (await fetch(preview.url)).text(); assert(html.includes('Confirmed snapshot A')); assert(!html.includes('Confirmed snapshot B')); assert(html.includes('noindex'));
    const token = new URL(preview.url).searchParams.get('token');
    const mismatch = await fetch(portalOrigin + `/api/public/articles/preview/${one.id}?language=zh-CN&token=${encodeURIComponent(token)}`);
    assert.equal(mismatch.status, 401);
  });
  const final = await request(`articles/${one.id}/publish`, 'POST', { commandId: randomUUID(), expectedRevision: b.editRevision, versionId: b.versionId });
  await check('candidate explicit publication switches to the confirmed snapshot', async () => {
    assert.equal(final.publishedVersionId, final.versionId);
    assert.equal((await request(`articles/${one.id}`)).publishedVersionId, final.publishedVersionId);
    const html = await (await fetch(portalOrigin + '/en-US/blog/container-safe-content')).text(); assert(html.includes('Confirmed snapshot B')); assert(!html.includes('Safe public v1'));
  });
  await request('articles', 'POST', { commandId: randomUUID(), title: 'Container Chinese slug owner', slug: input.slug, language: 'zh-CN', categoryId: 1, content: '<p>Unrelated slug owner</p>' });
  const translationIntent = { commandId: randomUUID(), sourceVersionId: a.versionId, language: 'zh-CN' };
  const translated = await request(`articles/${one.id}/translations`, 'POST', translationIntent);
  await check('candidate translation creation chooses a slug once and replays the confirmed source snapshot without publishing it', async () => {
    assert.deepEqual(await request(`articles/${one.id}/translations`, 'POST', translationIntent), translated);
    const target = await request(`articles/${translated.id}`);
    assert.equal(target.slug, 'container-safe-content-zh'); assert.equal(target.content, '<p>Confirmed snapshot A</p>');
    assert.equal((await fetch(portalOrigin + '/zh-CN/blog/container-safe-content-zh')).status, 404);
  });
  return { async verifyPersistent() {
    assert.equal((await request(`articles/${one.id}`)).editRevision, final.editRevision);
    assert.deepEqual(await request(`articles/${one.id}`, 'PUT', save), a);
    const html = await (await fetch(preview.url)).text(); assert(html.includes('Confirmed snapshot A')); assert(!html.includes('Confirmed snapshot B'));
    assert.deepEqual(await request(`articles/${one.id}/translations`, 'POST', translationIntent), translated);
  } };
}
