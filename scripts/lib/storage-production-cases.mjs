import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

/** Current candidate containers only. All credentials, buckets, identities and volumes belong to this run. */
export async function provisionProductionStorage({ root, page, origin, portalOrigin, request, fetch, compose, enable, getCredentials, bytes, check, artifacts }) {
  await enable();
  const credentials = getCredentials();
  const requireCore = createRequire(join(root, 'packages/optimus-api/package.json'));
  const { S3Client, CreateBucketCommand } = requireCore('@aws-sdk/client-s3');
  const port = (await compose(['port', 'rustfs', '9000'])).stdout.trim().split(':').at(-1);
  const client = new S3Client({ endpoint: 'http://127.0.0.1:' + port, region: 'us-east-1', forcePathStyle: true, credentials, maxAttempts: 1 });
  try { for (const Bucket of ['candidate-a', 'candidate-thumbnails', 'candidate-b']) await client.send(new CreateBucketCommand({ Bucket })); }
  finally { client.destroy(); }
  const snapshot = () => request('storage/configuration');
  const initial = await snapshot(), local = initial.connections.find(item => item.storageId === initial.defaultStorageId);
  assert.equal(local.provider, 'local');
  const marker = (await compose(['exec', '-T', 'core', 'node', '-e', "process.stdout.write(require('fs').readFileSync('/data/media/.mosaic-storage-root','utf8'))"])).stdout.trim();
  assert.match(marker, /^[a-f0-9-]{36}$/);
  async function create(key, bucket, thumbnailBucket) {
    const before = await snapshot();
    const value = await request('storage/connections', 'POST', { key: bucket, name: key, provider: 'rustfs', locator: { endpoint: 'http://rustfs:9000', region: 'us-east-1', bucket, ...(thumbnailBucket ? { thumbnailBucket } : {}), prefix: 'images' }, credentials, expectedConfigRevision: before.configRevision });
    const test = await request(`storage/connections/${value.storageId}/revisions/${value.revisionId}/test`, 'POST', {});
    assert.equal(test.passed, true);
    const current = await snapshot();
    await request('storage/configuration/commit', 'POST', { expectedConfigRevision: current.configRevision, defaultStorageId: value.storageId, rules: current.rules, changes: [{ storageId: value.storageId, expectedRowRevision: 0, revisionId: value.revisionId, state: 'enabled' }] });
    return value;
  }
  async function upload(name, accessType = 'public', purpose = 'media') {
    const response = await page.request.post(origin + '/api/media/upload', { headers: { Origin: origin }, multipart: { file: { name, mimeType: 'image/png', buffer: bytes }, accessType, purpose, uploadId: randomUUID(), needThumbnail: 'true' } });
    assert.equal(response.status(), 200); return response.json();
  }
  const one = await create('Candidate RustFS A', 'candidate-a', 'candidate-thumbnails'), a = await upload('Candidate A.png');
  const two = await create('Candidate RustFS B', 'candidate-b'), b = await upload('Candidate B.png'), privateMedia = await upload('Candidate private.png', 'private');
  const current = await snapshot();
  await request('storage/configuration/commit', 'POST', { expectedConfigRevision: current.configRevision, defaultStorageId: two.storageId, rules: { 'article-image': one.storageId, 'site-brand': one.storageId }, changes: [] });
  const logo = await upload('Candidate logo.png', 'public', 'site-brand');
  const sha = value => createHash('sha256').update(value).digest('hex');
  async function read(media) { const response = await fetch(new URL(media.url, portalOrigin)); assert.equal(response.status, 200); assert.equal(sha(Buffer.from(await response.arrayBuffer())), sha(bytes)); }
  await check('current production containers retain Local and two RustFS buckets, route purposes and serve exact image/thumbnail bytes', async () => {
    assert.equal(a.storageId, one.storageId); assert.equal(b.storageId, two.storageId); assert.equal(logo.storageId, one.storageId);
    await read(a); await read(b); await read(logo);
    for (const media of [a, b]) { const response = await fetch(new URL(media.thumbnailUrl, portalOrigin)); assert.equal(response.status, 200); assert.equal((await requireCore('sharp')(Buffer.from(await response.arrayBuffer())).metadata()).format, 'jpeg'); }
    assert.equal((await fetch(new URL(privateMedia.url, portalOrigin))).status, 403);
    assert.equal((await page.request.get(origin + '/api/media/' + privateMedia.id + '/content')).status(), 200);
    const safe = JSON.stringify(await snapshot()); for (const value of Object.values(credentials)) assert(!safe.includes(value));
  });
  await check('production storage disable confirms the affected count and restore reuses existing object locations', async () => {
    const before = await snapshot(), connection = before.connections.find(item => item.storageId === one.storageId);
    await request('storage/configuration/commit', 'POST', { expectedConfigRevision: before.configRevision, defaultStorageId: two.storageId, rules: {}, changes: [{ storageId: one.storageId, expectedRowRevision: connection.rowRevision, state: 'disabled', confirmAffectedFiles: connection.affectedFiles }] });
    assert.equal((await fetch(new URL(a.url, portalOrigin))).status, 503); await read(b);
    const disabled = await snapshot(), saved = disabled.connections.find(item => item.storageId === one.storageId);
    await request('storage/configuration/commit', 'POST', { expectedConfigRevision: disabled.configRevision, defaultStorageId: two.storageId, rules: { 'article-image': one.storageId, 'site-brand': one.storageId }, changes: [{ storageId: one.storageId, expectedRowRevision: saved.rowRevision, state: 'enabled' }] });
    await read(a);
  });
  const policy = await snapshot();
  await page.goto(origin + '/storage'); await page.getByRole('heading', { name: 'Storage', level: 2, exact: true }).waitFor();
  await page.screenshot({ path: join(artifacts, 'container-storage-en.png'), fullPage: true });
  return { remote: a, logo, async verifyPersistent() {
    const after = await snapshot();
    assert.equal(after.configRevision, policy.configRevision); assert.equal(after.defaultStorageId, two.storageId); assert.deepEqual(after.rules, policy.rules);
    const retainedMarker = (await compose(['exec', '-T', 'core', 'node', '-e', "process.stdout.write(require('fs').readFileSync('/data/media/.mosaic-storage-root','utf8'))"])).stdout.trim();
    assert.equal(retainedMarker, marker);
    await read(a); await read(b); await read(logo);
    assert.equal((await fetch(new URL(privateMedia.url, portalOrigin))).status, 403);
    assert.equal((await page.request.get(origin + '/api/media/' + privateMedia.id + '/content')).status(), 200);
    const { SiteSDK, ArticleSDK } = createRequire(join(root, 'packages/client-sdk/package.json'))('./dist/index.js');
    const reader = { get: async (path, options = {}) => {
      const url = new URL('/api' + path, portalOrigin); for (const [key, value] of Object.entries(options.params || {})) url.searchParams.set(key, String(value));
      const response = await fetch(url); assert.equal(response.status, 200); return response.json();
    } };
    assert.equal((await new SiteSDK(reader).getConfig('en-US')).logoUrl, logo.url);
    assert((await new ArticleSDK(reader).getBySlug('container-published', 'en-US')).content.includes(a.url));
  } };
}
