import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';

// Own disposable MySQL only. Does not load dotenv or the experience database.
const name = `mosaic-configuration-db-${process.pid}`, password = randomBytes(32).toString('base64url');
const environment = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
function docker(args, extra = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', env: { ...environment, ...extra } });
  if (result.error || result.status) throw new Error(`Disposable configuration database command failed: ${args[0]}`);
  return result.stdout.trim();
}
try {
  docker(['run', '-d', '--pull=never', '--name', name, '-e', 'MYSQL_ROOT_PASSWORD', '-e', 'MYSQL_DATABASE=configuration_acceptance', '-p', '127.0.0.1::3306', 'mysql:8.4'], { MYSQL_ROOT_PASSWORD: password });
  const port = docker(['port', name, '3306/tcp']).split(':').at(-1);
  let ready = false;
  for (let count = 0; count < 90; count++) {
    const probe = spawnSync('docker', ['exec', name, 'mysqladmin', 'ping', '--silent'], { stdio: 'ignore', env: environment });
    if (!probe.status) { ready = true; break; }
    await pause(500);
  }
  if (!ready) throw new Error('Disposable configuration database startup timed out');
  const pnpm = join(homedir(), '.volta/bin/pnpm');
  const result = spawnSync(existsSync(pnpm) ? pnpm : 'pnpm', ['--filter', '@mosaic-base/core', 'exec', 'jest', '--config', 'jest.unit.config.js', '--runInBand', '--testPathPattern=configuration-concurrency'], {
    stdio: 'inherit', env: { ...environment, MOSAIC_CONFIGURATION_TEST_MYSQL_PORT: port, MOSAIC_CONFIGURATION_TEST_MYSQL_PASSWORD: password },
  });
  if (result.error) throw new Error(`Could not start configuration database acceptance: ${result.error.code}`);
  if (result.status) process.exitCode = 1;
} finally {
  spawnSync('docker', ['rm', '-fv', name], { stdio: 'ignore', env: environment });
}
