import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const metadata = directory => JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
const identity = pkg => pkg.name + '@' + (pkg.version || '');
const noticeName = /^(?:licen[sc]es?|copying|notices?|copyright|authors|third[-_]party)(?:$|[._-])/i;

/** Next standalone traces omit legal files. Preserve upstream texts from the exact installed packages. */
export function packageDependencyNotices(root, destination) {
    const sourcePackages = new Map(), owned = new Set();
    for (const entry of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
        const directory = join(root, 'packages', entry.name);
        if (entry.isDirectory() && existsSync(join(directory, 'package.json'))) owned.add(metadata(directory).name);
    }
    owned.add(metadata(root).name);
    const pnpm = join(root, 'node_modules/.pnpm');
    if (existsSync(pnpm)) for (const entry of readdirSync(pnpm, { withFileTypes: true })) {
        const modules = join(pnpm, entry.name, 'node_modules');
        if (!entry.isDirectory() || !existsSync(modules)) continue;
        for (const item of readdirSync(modules, { withFileTypes: true })) {
            const candidates = item.name.startsWith('@') && item.isDirectory()
                ? readdirSync(join(modules, item.name)).map(name => join(modules, item.name, name))
                : [join(modules, item.name)];
            for (const directory of candidates) if (existsSync(join(directory, 'package.json')))
                sourcePackages.set(identity(metadata(directory)), directory);
        }
    }
    const inventory = JSON.parse(readFileSync(join(destination, 'runtime-packages.json'), 'utf8'));
    const manifest = [];
    for (const [index, row] of inventory.entries()) {
        const runtime = join(destination, row.path), pkg = metadata(runtime);
        if (owned.has(pkg.name)) continue; // Covered by the owned-source root LICENSE.
        let source = join(root, row.path);
        if (!existsSync(join(source, 'package.json')) || identity(metadata(source)) !== identity(pkg)) {
            source = sourcePackages.get(identity(pkg));
            // Next also includes versionless vendored subpackages within its own distribution.
            for (let parent = dirname(runtime); !source && parent.startsWith(resolve(destination) + '/'); parent = dirname(parent)) {
                if (!existsSync(join(parent, 'package.json'))) continue;
                const original = sourcePackages.get(identity(metadata(parent)));
                const nested = original && join(original, relative(parent, runtime));
                if (nested && existsSync(join(nested, 'package.json')) && identity(metadata(nested)) === identity(pkg)) source = nested;
            }
        }
        if (!source) throw Error('Missing original notices source for ' + identity(pkg));
        source = realpathSync(source);
        const output = join(destination, 'third-party/notices', String(index)), files = [], readmes = [];
        let legalFiles = 0;
        function preserve(path) {
            const real = realpathSync(path);
            if (!real.startsWith(source + '/')) throw Error('Notice symlink escaped package: ' + pkg.name);
            const target = join(output, relative(source, path));
            mkdirSync(dirname(target), { recursive: true });
            cpSync(real, target);
            files.push(relative(destination, target));
        }
        function copy(directory, legalDirectory = false) {
            for (const entry of readdirSync(directory, { withFileTypes: true })) {
                if (entry.name === 'node_modules') continue;
                const path = join(directory, entry.name), notice = legalDirectory || noticeName.test(entry.name);
                if (entry.isDirectory()) copy(path, notice);
                else if (directory === source && /^readme(?:[._-]|$)/i.test(entry.name)) readmes.push(path);
                else if ((notice || directory === source && entry.name === 'package.json') && statSync(path).isFile()) {
                    preserve(path);
                    if (notice) legalFiles++;
                }
            }
        }
        copy(source);
        if (!legalFiles) for (const readme of readmes) preserve(readme);
        manifest.push({ name: pkg.name, version: pkg.version || null, license: pkg.license || null, files });
    }
    mkdirSync(join(destination, 'third-party'), { recursive: true });
    writeFileSync(join(destination, 'third-party/notices.json'), JSON.stringify(manifest, null, 2));
    return manifest;
}
