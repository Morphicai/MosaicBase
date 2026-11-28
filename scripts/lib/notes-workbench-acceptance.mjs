import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

/** Build a real external consumer from the delivered Kit and Notes' actual SDK contract. */
export async function buildNotesWorkbench({ kit, directory, notes, env }) {
    const sdk = join(directory, 'workbench-sdk'), workbench = join(directory, 'workbench');
    const volta = join(homedir(), '.volta/bin/pnpm');
    const pnpm = existsSync(volta) ? volta : 'pnpm';
    env = { ...env, PATH: [dirname(process.execPath), dirname(volta), env.PATH].filter(Boolean).join(delimiter) };
    await mkdir(sdk);
    const manifest = JSON.parse(await readFile(join(kit, 'manifest.json'), 'utf8'));
    const version = name => manifest.packages.find(pkg => pkg.name === name).version;
    const name = '@mosaic-base/notes-workbench-sdk';
    await writeFile(join(sdk, 'package.json'), JSON.stringify({
        name, version: '1.0.0', type: 'module', main: 'index.mjs', types: 'index.d.ts',
        mosaic: { capability: 'app.mosaic-notes.personal' },
        peerDependencies: {
            '@mosaic-base/shell': version('@mosaic-base/shell'),
            '@mosaic-base/app-runtime': version('@mosaic-base/app-runtime'),
        },
    }));
    await writeFile(join(sdk, 'index.mjs'), await readFile(join(notes, 'sdk.mjs')));
    await writeFile(join(sdk, 'index.d.ts'), await readFile(join(notes, 'contracts.d.ts'), 'utf8') +
        '\nexport type RecordsSdk = PersonalNotesSdk;\nexport type RecordItem = PersonalNote;\n');
    execFileSync(pnpm, ['pack'], { cwd: sdk, env, stdio: 'pipe' });
    const archive = (await readdir(sdk)).find(file => file.endsWith('.tgz'));
    execFileSync(process.execPath, [join(kit, 'create-consumer.mjs'), '--key', 'notes-workbench', '--scope', 'workbench',
        '--business-scope', 'notes', '--sdk', join(sdk, archive), '--out', workbench], { env, stdio: 'pipe' });
    execFileSync(pnpm, ['install', '--prod=false', '--ignore-scripts', '--registry=https://registry.npmjs.org/'], {
        cwd: workbench, env: { ...env, NPM_CONFIG_USERCONFIG: join(workbench, '.npmrc') }, stdio: 'pipe',
    });
    execFileSync(pnpm, ['build'], { cwd: workbench, env: { ...env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' }, stdio: 'pipe' });
    return workbench;
}
