import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

// Inputs are this task's independently generated projects and a previously verified,
// immutable platform baseline. Never inspect an existing deployment or its env.
const projects = realpathSync(process.argv[2]);
const baseline = JSON.parse(readFileSync(process.argv[3], 'utf8'));
const root = resolve(import.meta.dirname, '..');
assert(!projects.startsWith(root + '/'), 'Use independently installed projects outside the repository.');
const installation = JSON.parse(readFileSync(join(projects, 'verification.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(projects, 'kit/manifest.json'), 'utf8'));
assert.equal(manifest.sourceDirty, false, 'Freeze the delivery source before image acceptance.');
assert.equal(installation.checks.length, 8);
assert.deepEqual(baseline.patchHashes ?? baseline.hashes, {}, 'This reuse flow requires a committed, unpatched baseline.');
if (!baseline.images) {
  const built = JSON.parse(readFileSync(join(baseline.artifacts, 'build-complete.json'), 'utf8'));
  assert.equal(built.baseCommit, baseline.baseCommit);
  assert.equal(built.imagePrefix, baseline.imagePrefix);
  assert.deepEqual(baseline.sourceDeletions, []);
}
assert.match(baseline.baseCommit, /^[a-f0-9]{40}$/);
assert.match(baseline.imagePrefix, /^mosaic-acceptance-[a-f0-9]{8}$/);
const platformImages = [];
const baseCompose = execFileSync('git', ['show', baseline.baseCommit + ':docker-compose.cms.yml'], { cwd: root, encoding: 'utf8' });
const platformRoles = ['core', 'portal', 'admin', ...(/^  default-site:$/m.test(baseCompose) ? ['default-site'] : [])];
for (const [index, role] of platformRoles.entries()) {
  const actual = execFileSync('docker', ['image', 'inspect', baseline.imagePrefix + '-' + role + ':local', '--format', '{{.Id}}'], { encoding: 'utf8' }).trim();
  if (baseline.images) assert.equal(actual, baseline.images[index], 'The baseline image must match the saved acceptance evidence.');
  platformImages.push(actual);
}
const artifacts = mkdtempSync(join(tmpdir(), 'mosaic-external-images-'));
const context = join(artifacts, 'platform'); mkdirSync(context);
execFileSync('tar', ['-x', '-C', context], { input: execFileSync('git', ['archive', baseline.baseCommit, 'docker-compose.cms.yml'], { cwd: root }) });
const imagePrefix = 'mosaic-external-' + randomUUID().slice(0, 8);
console.log('EXTERNAL_IMAGE_ARTIFACTS ' + artifacts);
const hashes = {};
for (const role of ['journal', 'reader']) {
  for (const file of ['Dockerfile', 'package.json', 'pnpm-lock.yaml']) hashes[role + '/' + file] = createHash('sha256').update(readFileSync(join(projects, role, file))).digest('hex');
}
const updated = join(artifacts, 'journal-v2');
cpSync(join(projects, 'journal'), updated, { recursive: true, filter: path => !/(?:^|\/)(?:node_modules|data|dist|artifacts)(?:\/|$)/.test(path) });
const factory = join(updated, 'sdk/src/index.mjs');
const original = readFileSync(factory, 'utf8');
assert(original.includes('list: async () => (await http.get(path)).items,'));
writeFileSync(factory, original.replace('list: async () => (await http.get(path)).items,', 'list: async () => (await http.get(path)).items.map(item => ({...item,title:item.title+" [MF v2]"})),') );
const sdkPath = join(updated, 'sdk/package.json'), sdk = JSON.parse(readFileSync(sdkPath, 'utf8'));
sdk.version = '0.2.0'; writeFileSync(sdkPath, JSON.stringify(sdk, null, 2) + '\n');
const safeEnv = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'DOCKER_HOST', 'DOCKER_CONTEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
async function build(role, path) {
  const image = imagePrefix + '-' + role + ':local';
  await new Promise((yes, no) => {
    const child = spawn('docker', ['build', '-t', image, path], { env: safeEnv, stdio: 'inherit' });
    child.once('error', no); child.once('exit', code => code === 0 ? yes() : no(Error(role + ' image build failed: ' + code)));
  });
  return { image, id: execFileSync('docker', ['image', 'inspect', image, '--format', '{{.Id}}'], { env: safeEnv, encoding: 'utf8' }).trim() };
}
const images = {};
for (const [role, path] of [['journal', join(projects, 'journal')], ['reader', join(projects, 'reader')], ['journal-v2', updated]]) images[role] = await build(role, path);
const externalApplications = { projects, sourceCommit: manifest.sourceCommit, sourceDirty: false, kitPackages: manifest.packages.map(({ name, sha256 }) => ({ name, sha256 })), toolchain: manifest.toolchain, hashes, images };
const state = { artifacts, context, imagePrefix: baseline.imagePrefix, baseCommit: baseline.baseCommit, hashes: {}, withRedis: false, withNotes: false, withStorage: false, externalApplications, reusedPlatformImages: platformImages, platformImageSource: baseline.images ? 'previous-acceptance' : 'frozen-build' };
writeFileSync(join(artifacts, 'build-complete.json'), JSON.stringify({ reusedPlatformImages: state.reusedPlatformImages, externalImages: images }, null, 2));
writeFileSync(join(artifacts, 'build-state.json'), JSON.stringify(state, null, 2));
console.log('EXTERNAL_BUILD_STATE ' + join(artifacts, 'build-state.json'));
