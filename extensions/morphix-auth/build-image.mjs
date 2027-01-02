import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const revision = '6aef14629c8151463683f6749cbbe3d01c8fd461';
const [checkout, role, tag] = process.argv.slice(2);
if (!checkout || !['core', 'default-site', 'single'].includes(role) || !tag) {
  throw new Error('Usage: node build-image.mjs WEB_CHECKOUT core|default-site|single IMAGE_TAG|--check');
}
const web = resolve(checkout);
const esbuild = join(web, 'node_modules/.bin/esbuild');
const run = (file, args, cwd) => execFileSync(file, args, { cwd, encoding: 'utf8' }).trim();
if (run(esbuild, ['--version'], web) !== '0.27.3') throw new Error('Install the locked Web dependencies first');
for (const file of ['tsconfig.json', 'components/auth/mosaic-login-provider.tsx',
  'components/auth/embedded-login-contract.ts', 'components/auth/embedded-login-frame.tsx']) {
  const expected = run('git', ['rev-parse', revision + ':' + file], web);
  if (run('git', ['hash-object', '--', file], web) !== expected) throw new Error('Web source differs from pinned revision: ' + file);
}

const context = mkdtempSync(join(tmpdir(), 'morphix-login-'));
try {
  const provider = join(context, 'provider.mjs');
  run(esbuild, ['components/auth/mosaic-login-provider.tsx', '--bundle', '--platform=browser', '--format=esm',
    '--jsx=automatic', '--external:react', '--minify-whitespace', '--outfile=' + provider], web);
  const digest = createHash('sha256').update(readFileSync(provider)).digest('hex');
  if (!readFileSync(join(root, 'packages/default-site/next.config.ts'), 'utf8').includes("'" + digest + "'")) {
    throw new Error('Web artifact differs from trusted build');
  }
  run(esbuild, ['extensions/morphix-auth/registration.ts', '--bundle', '--platform=node',
    '--outfile=' + join(context, 'driver.cjs')], root);
  const base = readFileSync(join(root, 'Dockerfile.' + role), 'utf8');
  const marker = '    && pnpm --filter @mosaic-base/core run build';
  if (base.split(marker).length !== 2 || base.split('COPY . .\n').length !== 2) {
    throw new Error('Review updated Mosaic image build steps');
  }
  const dockerfile = base.replace('COPY . .\n', [
    'COPY . .',
    'COPY --from=login-artifacts /provider.mjs packages/default-site/.morphix-login-provider.mjs',
    'COPY --from=login-artifacts /driver.cjs /tmp/morphix-auth.cjs',
    'ENV MORPHIX_MOSAIC_LOGIN_ENABLED=1',
    '',
  ].join('\n')).replace(marker, marker + ' && mkdir -p packages/core/dist/extensions && cp /tmp/morphix-auth.cjs packages/core/dist/extensions/morphix-auth.cjs');
  console.log('Verified', revision, digest, role);
  if (tag !== '--check') {
    execFileSync('docker', ['buildx', 'build', '--load', '--build-context', 'login-artifacts=' + context,
      '--tag', tag, '--file', '-', '.'], { cwd: root, input: dockerfile, stdio: ['pipe', 'inherit', 'inherit'] });
  }
} finally {
  rmSync(context, { recursive: true, force: true });
}
