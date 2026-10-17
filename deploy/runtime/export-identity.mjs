import { hkdfSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function deriveIdentity(master, serviceKey) {
    if (!master || !/^[a-z][a-z0-9-]{0,49}$/.test(serviceKey)) throw new Error('SERVICE_TOKEN_SECRET and a valid service key are required');
    return Buffer.from(hkdfSync('sha256', Buffer.from(master), Buffer.from('optimus-service-token-v1'), Buffer.from(serviceKey), 32)).toString('hex');
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    try {
        const [key, output] = process.argv.slice(2);
        if (!output) throw new Error('Specify service key and a private output file');
        writeFileSync(output, deriveIdentity(process.env.SERVICE_TOKEN_SECRET, key), { flag: 'wx', mode: 0o600 });
        console.log('Dedicated service identity written to the selected private file. No value was printed.');
    } catch { console.error('Identity delivery failed; check service key, protected environment and a new output path.'); process.exitCode = 1; }
}
