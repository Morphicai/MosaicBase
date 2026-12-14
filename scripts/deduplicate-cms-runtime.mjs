import { createHash } from 'node:crypto';
import { chmodSync, chownSync, linkSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

function* nativeFiles(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            yield* nativeFiles(path);
        } else if (entry.isFile() && (
            /(?:\.node|\.so(?:\.\d+)*)$/.test(entry.name) ||
            (entry.name === 'esbuild' && basename(directory) === 'bin')
        )) {
            yield path;
        }
    }
}

/** Keep Node and native loader paths while storing identical runtime binaries once. */
export function deduplicateRuntimeBinaries(appsDirectory) {
    const seen = new Map();
    let files = 0;
    let bytes = 0;
    for (const role of readdirSync(appsDirectory)) {
        const store = join(appsDirectory, role, 'node_modules/.pnpm');
        if (!statSync(store, { throwIfNoEntry: false })?.isDirectory()) continue;
        for (const file of nativeFiles(store)) {
            const { mode, size, nlink } = statSync(file);
            if (size < 1024 * 1024 || nlink > 1 || (mode & 0o7444) !== 0o444) continue;
            const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
            const key = `${mode & 0o777}:${digest}`;
            const match = seen.get(key);
            if (!match) {
                seen.set(key, { file, shared: false });
                continue;
            }
            if (!match.shared) {
                // The image builder owns shared files. A role may replace its directory
                // entry, but cannot modify the inode used by another role.
                chownSync(match.file, process.getuid(), process.getgid());
                chmodSync(match.file, mode & 0o555);
                match.shared = true;
            }
            unlinkSync(file);
            linkSync(match.file, file);
            files += 1;
            bytes += size;
        }
    }
    return { files, bytes };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    const { files, bytes } = deduplicateRuntimeBinaries(process.argv[2]);
    console.log(`Shared ${files} duplicate native files (${bytes} bytes)`);
}
