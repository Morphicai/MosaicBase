import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [role, tag] = process.argv.slice(2);
if (!['core', 'single'].includes(role) || !tag) {
  throw new Error('Usage: node build-image.mjs core|single IMAGE_TAG|--check');
}
const esbuild = join(root, 'node_modules/.bin/esbuild');
const run = (file, args, cwd) => execFileSync(file, args, { cwd, encoding: 'utf8' }).trim();
const context = mkdtempSync(join(tmpdir(), 'morphix-login-'));
try {
  run(esbuild, ['extensions/morphix-auth/registration.ts', '--bundle', '--platform=node',
    '--outfile=' + join(context, 'driver.cjs')], root);
  const base = readFileSync(join(root, 'Dockerfile.' + role), 'utf8');
  const marker = '    && pnpm --filter @mosaic-base/core run build';
  if (base.split(marker).length !== 2 || base.split('COPY . .\n').length !== 2) {
    throw new Error('Review updated Mosaic image build steps');
  }
  const dockerfile = base.replace('COPY . .\n', [
    'COPY . .',
    'COPY --from=login-artifacts /driver.cjs /tmp/morphix-auth.cjs',
    '',
  ].join('\n')).replace(marker, marker + ' && mkdir -p packages/core/dist/extensions && cp /tmp/morphix-auth.cjs packages/core/dist/extensions/morphix-auth.cjs');
  console.log('Verified', role);
  if (tag !== '--check') {
    execFileSync('docker', ['buildx', 'build', '--load', '--build-context', 'login-artifacts=' + context,
      '--tag', tag, '--file', '-', '.'], { cwd: root, input: dockerfile, stdio: ['pipe', 'inherit', 'inherit'] });
  }
} finally {
  rmSync(context, { recursive: true, force: true });
}
