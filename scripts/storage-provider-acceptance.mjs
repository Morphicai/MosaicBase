// Run from the repository root through mx-env with a dedicated private test bucket.
// Only the unique objects created by this process are deleted; buckets are never removed.
import { createRequire } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const require = createRequire(new URL('../packages/optimus-api/package.json', import.meta.url));
const { ConfigLoader, ConfigValidator } = require('./dist/src/system/oss/config');
const { S3StorageService } = require('./dist/src/system/oss/s3-storage.service');
const { isS3StorageProvider } = require('./dist/src/system/oss/interfaces/config.interface');
const config = ConfigLoader.loadStorageConfig();
assert(isS3StorageProvider(config.provider), 'Select an S3 provider for storage acceptance.');
const validation = ConfigValidator.validateStorageConfig(config);
assert(validation.isValid, validation.errors.join('; '));
const service = new S3StorageService({ ...config.s3, createBucket: false });
const key = 'mosaic-acceptance/' + randomUUID() + '/probe.bin';
const bytes = Buffer.from('Mosaic storage acceptance\n' + randomUUID());
const sha256 = value => createHash('sha256').update(value).digest('hex');
const checks = [];
let failure = false, cleanup = false, stage = 'health';
try {
  await service.initialize(); checks.push('private test bucket accessible');
  stage = 'upload';
  await service.uploadBuffer(bytes, key, { purpose: 'Mosaic 验收' });
  assert(await service.fileExists(key));
  const info = await service.getFileInfo(key);
  assert.equal(info.size, bytes.length); assert.equal(info.tags.purpose, 'Mosaic 验收');
  checks.push('upload and metadata round-trip');
  stage = 'read';
  const chunks = []; for await (const chunk of await service.downloadFile(key)) chunks.push(chunk);
  assert.equal(sha256(Buffer.concat(chunks)), sha256(bytes));
  const url = await service.generateTemporaryUrl(key, { expiresIn: 60 });
  const signed = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  assert.equal(signed.status, 200); assert.equal(sha256(Buffer.from(await signed.arrayBuffer())), sha256(bytes));
  checks.push('stream and actual SigV4 signed GET bytes');
  stage = 'anonymous access';
  const anonymousUrl = new URL(url); anonymousUrl.search = '';
  const anonymous = await fetch(anonymousUrl, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  assert([401, 403].includes(anonymous.status), 'Test bucket must deny anonymous reads.');
  checks.push('anonymous object access denied');
  stage = 'list';
  const listed = []; for await (const item of service.listObjects({ prefix: key, maxKeys: 2 })) listed.push(item);
  assert(listed.some(item => item.name === key)); checks.push('object listing');
} catch {
  failure = true; console.error('Storage acceptance failed during ' + stage + '; no credentials or signed URLs are logged.');
} finally {
  try { await service.deleteFile(key); assert.equal(await service.fileExists(key), false); cleanup = true; }
  catch { console.error('Cleanup failed for this run’s unique key: ' + key); }
  service.destroy();
  console.log(JSON.stringify({ date: new Date().toISOString(), provider: config.provider, checks, cleanup, passed: !failure && cleanup }));
  if (failure || !cleanup) process.exitCode = 1;
}
