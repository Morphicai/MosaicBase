import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdtempSync,
    mkdirSync,
    writeFileSync,
    symlinkSync,
    existsSync,
    readFileSync,
    rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { packageRuntime, packageNotices } from "./package-cms-runtime.mjs";
import { packageDependencyNotices } from "./package-cms-notices.mjs";

test('standalone notice collection retains exact upstream texts and versionless Next vendored notices', () => {
    const root = mkdtempSync(join(tmpdir(), 'mosaic-original-notices-'));
    const output = mkdtempSync(join(tmpdir(), 'mosaic-traced-notices-'));
    const pkg = (directory, value) => {
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, 'package.json'), JSON.stringify(value));
    };
    try {
        mkdirSync(join(root, 'packages'));
        pkg(root, { name: 'owned-project', private: true });
        const a = 'node_modules/.pnpm/library@1/node_modules/library';
        pkg(join(root, a), { name: 'library', version: '1.0.0', license: 'MIT' });
        writeFileSync(join(root, a, 'LICENSE-MIT'), 'Copyright upstream author; original MIT text');
        writeFileSync(join(root, a, 'README.md'), 'Original upstream attribution');
        pkg(join(output, a), { name: 'library', version: '1.0.0', license: 'MIT' });
        const original = 'node_modules/.pnpm/next@16-original/node_modules/next';
        const traced = 'node_modules/.pnpm/next@16-traced/node_modules/next';
        pkg(join(root, original), { name: 'next', version: '16.3.8' });
        pkg(join(output, traced), { name: 'next', version: '16.3.8' });
        const nested = 'dist/compiled/vendor';
        pkg(join(root, original, nested), { name: 'vendor', license: 'BSD-3-Clause' });
        writeFileSync(join(root, original, nested, 'LICENSE'), 'Original BSD notice');
        pkg(join(output, traced, nested), { name: 'vendor', license: 'BSD-3-Clause' });
        writeFileSync(join(output, 'runtime-packages.json'), JSON.stringify([{ name: 'library', path: a }, { name: 'vendor', path: traced + '/' + nested }]));
        const notices = packageDependencyNotices(root, output);
        assert.equal(notices.length, 2);
        assert.equal(readFileSync(join(output, notices[0].files.find(file => file.endsWith('LICENSE-MIT'))), 'utf8'), 'Copyright upstream author; original MIT text');
        assert.equal(readFileSync(join(output, notices[1].files.find(file => file.endsWith('LICENSE'))), 'utf8'), 'Original BSD notice');
        assert.equal(notices[1].license, 'BSD-3-Clause');
    } finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(output, { recursive: true, force: true });
    }
});

test('every runtime retains owned and shadcn distribution notices', () => {
    const root = mkdtempSync(join(tmpdir(), 'mosaic-notices-source-'));
    const output = mkdtempSync(join(tmpdir(), 'mosaic-notices-output-'));
    try {
        mkdirSync(join(root, 'packages'), { recursive: true });
        writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'owned-app', private: true }));
        writeFileSync(join(output, 'runtime-packages.json'), '[]');
        mkdirSync(join(root, 'licenses/redis-7.4.11'), { recursive: true });
        writeFileSync(join(root, 'licenses/redis-7.4.11/LICENSE.txt'), 'Original Redis license');
        const paths = ['LICENSE', 'THIRD_PARTY_NOTICES.md',
            'packages/mosaic-admin/src/components/ui/LICENSE.md',
            'packages/mosaic-admin/vendor/ALTCHA_LICENSE.txt',
        'packages/mosaic-admin/vendor/SHADCN_LICENSE.md'];
        for (const path of paths) {
            mkdirSync(join(root, path, '..'), { recursive: true });
            writeFileSync(join(root, path), `original notice: ${path}`);
        }
        packageNotices(root, output);
        for (const path of paths)
            assert.equal(readFileSync(join(output, path), 'utf8'), readFileSync(join(root, path), 'utf8'));
    } finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(output, { recursive: true, force: true });
    }
});
test('example application packaging includes executable modules and assets without copying its private database or tests', () => {
    const root = mkdtempSync(join(tmpdir(), 'mosaic-example-package-')), out = mkdtempSync(join(tmpdir(), 'mosaic-example-output-'));
    try {
        const source = join(root, 'examples/app'); mkdirSync(join(source, 'dist'), { recursive: true });
        writeFileSync(join(source, 'package.json'), JSON.stringify({ name: 'example', main: 'index.js' }));
        writeFileSync(join(source, 'index.js'), 'module.exports="Zero-build entry"');
        writeFileSync(join(source, 'server.mjs'), 'export {};'); writeFileSync(join(source, 'runtime.mjs'), 'export {};');
        writeFileSync(join(source, 'private.sqlite'), 'PRIVATE'); writeFileSync(join(source, '.env'), 'SYNTHETIC_PRIVATE_VALUE');
        mkdirSync(join(source, 'tests')); writeFileSync(join(source, 'tests/test.mjs'), 'DO_NOT_SHIP');
        packageRuntime(root, 'examples/app', out);
        for (const file of ['package.json', 'server.mjs', 'runtime.mjs']) assert(existsSync(join(out, 'examples/app', file)));
        for (const file of ['private.sqlite', '.env', 'tests']) assert(!existsSync(join(out, 'examples/app', file)));
        assert.equal(createRequire(join(out, 'examples/app/package.json'))('./'), 'Zero-build entry');
    } finally { rmSync(root, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); }
});
test("runtime packaging follows real production and present peer links, preserves cycles, and excludes orphan tools and source data", () => {
    const root = mkdtempSync(join(tmpdir(), "mosaic-package-"));
    const out = mkdtempSync(join(tmpdir(), "mosaic-runtime-"));
    const pkg = (path, name, dependencies = {}, more = {}) => {
        mkdirSync(path, { recursive: true });
        writeFileSync(
            join(path, "package.json"),
            JSON.stringify({ name, main: "index.js", dependencies, ...more }),
        );
        writeFileSync(
            join(path, "index.js"),
            "module.exports=" + JSON.stringify(name),
        );
    };
    try {
        const app = join(root, "packages/app"),
            a = join(root, "node_modules/.pnpm/a/node_modules/a"),
            b = join(root, "node_modules/.pnpm/b/node_modules/b");
        pkg(app, "app", { a: "1" }, { devDependencies: { jest: "1" } });
        mkdirSync(join(app, "dist"));
        writeFileSync(
            join(app, "dist/index.js"),
            'module.exports=require("a")',
        );
        writeFileSync(join(app, "data.sqlite"), "must not ship");
        pkg(a, "a", { b: "1", punycode: "1" });
        pkg(
            join(root, "node_modules/.pnpm/a/node_modules/punycode"),
            "punycode",
        );
        pkg(
            b,
            "b",
            {},
            {
                peerDependencies: { a: "1" },
                optionalDependencies: { unavailable: "1" },
            },
        );
        pkg(join(root, "node_modules/.pnpm/jest/node_modules/jest"), "jest");
        for (const [source, name, target] of [
            [app, "a", a],
            [a, "b", b],
            [b, "a", a],
        ]) {
            mkdirSync(join(source, "node_modules"), { recursive: true });
            symlinkSync(target, join(source, "node_modules", name), "dir");
        }
        // Native packages resolve shared libraries via sibling package paths, beyond Node's own resolver.
        mkdirSync(join(root,'node_modules/.pnpm/a/node_modules'),{recursive:true});
        symlinkSync(b,join(root,'node_modules/.pnpm/a/node_modules/native-b'),'dir');
        const aManifest=JSON.parse(readFileSync(join(a,'package.json'),'utf8'));aManifest.dependencies['native-b']='1';writeFileSync(join(a,'package.json'),JSON.stringify(aManifest));
        const inventory = packageRuntime(root, "packages/app", out);
        assert.deepEqual(
            inventory.map((x) => x.name),
            ["app", "a", "b", "punycode"],
        );
        assert(!existsSync(join(out, "packages/app/data.sqlite")));
        assert(!existsSync(join(out, "node_modules/.pnpm/jest")));
        assert.equal(readFileSync(join(out,'node_modules/.pnpm/a/node_modules/native-b/index.js'),'utf8'),'module.exports="b"');
        assert.equal(
            createRequire(join(out, "packages/app/package.json"))(
                "./dist/index.js",
            ),
            "a",
        );
        assert.equal(
            readFileSync(join(out, "runtime-packages.json"), "utf8").includes(
                "jest",
            ),
            false,
        );
    } finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(out, { recursive: true, force: true });
    }
});
