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
const { validateStorageLocator } = require('./dist/src/system/oss/storage-deployment');
const { FileNotFoundException } = require('./dist/src/system/oss/exceptions/storage.exception');
const locator = validateStorageLocator(config.provider, JSON.parse(JSON.stringify({ endpoint: config.s3.endpoint, region: config.s3.region, bucket: config.s3.bucket, prefix: '' })));
const service = new S3StorageService(locator, { forcePathStyle: config.s3.forcePathStyle }, { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey, sessionToken: config.s3.sessionToken });
const key = 'mosaic-acceptance/' + randomUUID() + '/probe.bin';
const bytes = Buffer.from('Mosaic storage acceptance\n' + randomUUID());
const sha256 = value => createHash('sha256').update(value).digest('hex');
const checks = [];
const address = { objectKey: key, locationKind: 'original' };
let failure = false, cleanup = false, stage = 'upload';
try {
  stage = 'upload';
  await service.put({ ...address, bytes, contentType: 'application/octet-stream' });
  const info = await service.head(address);
  assert.equal(info.size, bytes.length);
  checks.push('upload and confirmed size');
  stage = 'read';
  const chunks = []; for await (const chunk of await service.getStream(address)) chunks.push(chunk);
  assert.equal(sha256(Buffer.concat(chunks)), sha256(bytes));
  const url = await service.presignGet(address, 60);
  const signed = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  assert.equal(signed.status, 200); assert.equal(sha256(Buffer.from(await signed.arrayBuffer())), sha256(bytes));
  checks.push('stream and actual SigV4 signed GET bytes');
  stage = 'anonymous access';
  const anonymousUrl = new URL(url); anonymousUrl.search = '';
  const anonymous = await fetch(anonymousUrl, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  assert([401, 403].includes(anonymous.status), 'Test bucket must deny anonymous reads.');
  checks.push('anonymous object access denied');
} catch {
  failure = true; console.error('Storage acceptance failed during ' + stage + '; no credentials or signed URLs are logged.');
} finally {
  try { await service.delete(address); let missing = false; try { await service.head(address); } catch (error) { if (error instanceof FileNotFoundException) missing = true; else throw error; } assert(missing); cleanup = true; }
  catch { console.error('Cleanup failed for this run’s unique key: ' + key); }
  service.destroy();
  console.log(JSON.stringify({ date: new Date().toISOString(), provider: config.provider, checks, cleanup, passed: !failure && cleanup }));
  if (failure || !cleanup) process.exitCode = 1;
}
