import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
    out: { type: 'string' }, rehearsal: { type: 'boolean' }, browser: { type: 'boolean' },
} });
assert.ok(values.out, 'Usage: node scripts/verify-internal-delivery.mjs --out NEW_DIRECTORY [--rehearsal] [--browser]');
const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const out = join(realpathSync(dirname(resolve(values.out))), resolve(values.out).split(sep).at(-1));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const commit = git('rev-parse', 'HEAD');
const status = () => git('status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none');
const before = status();
assert.ok(values.rehearsal || !before, 'Internal candidate requires a clean commit. Use --rehearsal for local evidence only.');
if (out.startsWith(root + sep)) git('check-ignore', '--quiet', '--', relative(root, out) + '/');
assert.notEqual(out, root);
const ensureSource = () => {
    assert.equal(git('rev-parse', 'HEAD'), commit, 'Source commit changed during verification');
    if (status() !== before) throw new Error('Worktree changed during verification; discard this run and retry.');
};
mkdirSync(out);
const kit = join(out, 'kit');
const evidence = join(out, 'compose-evidence.json');
const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const voltaPnpm = join(homedir(), '.volta/bin/pnpm');
const pnpm = existsSync(voltaPnpm) ? voltaPnpm : 'pnpm';
env.PATH = [dirname(process.execPath), ...(pnpm === voltaPnpm ? [dirname(pnpm)] : []), env.PATH || ''].join(delimiter);
const node = (args, extra = {}) => execFileSync(process.execPath, args, { cwd: root, env: { ...env, ...extra }, stdio: 'inherit' });
const mode = values.rehearsal ? 'local-rehearsal' : 'internal-candidate';
console.log(`Mosaic ${mode}, source HEAD ${commit}`);
// The host-side Blog registrar imports compiled route helpers that are not part of the public Kit.
execFileSync(pnpm, ['--filter', '@mosaic-base/common', 'run', 'build'], { cwd: root, env, stdio: 'inherit' });
node(['scripts/build-developer-kit.mjs', '--out', kit]);
const manifestBytes = readFileSync(join(kit, 'manifest.json'));
const manifest = JSON.parse(manifestBytes);
assert.equal(manifest.buildPerformed, true);
assert.equal(manifest.sourceCommit, commit);
assert.ok(values.rehearsal || !manifest.sourceDirty, 'Kit source must be clean for candidate delivery');
ensureSource();
node(['scripts/payload-content-compose-acceptance.mjs', '--blog', '--metadata'], {
    MOSAIC_PAYLOAD_DEVELOPER_KIT: kit,
    MOSAIC_PAYLOAD_EVIDENCE_PATH: evidence,
    ...(values.browser ? { MOSAIC_PAYLOAD_BROWSER: '1', ...(process.env.MOSAIC_EDGE_CHANNEL ? { MOSAIC_EDGE_CHANNEL: '1' } : {}) } : {}),
});
ensureSource();
writeFileSync(join(out, 'verification.json'), JSON.stringify({
    mode, sourceCommit: commit, sourceDirty: Boolean(before),
    developerKit: { manifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
        packages: manifest.packages.map(({ name, version, sha256 }) => ({ name, version, sha256 })) },
    ...JSON.parse(readFileSync(evidence, 'utf8')),
}, null, 2) + '\n', { flag: 'wx' });
console.log(`PASS Mosaic ${mode}: ${join(out, 'verification.json')}`);
