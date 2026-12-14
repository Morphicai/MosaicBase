import { test } from "node:test";
import assert from "node:assert/strict";
import {
    chmodSync,
    mkdtempSync,
    mkdirSync,
    writeFileSync,
    symlinkSync,
    existsSync,
    readFileSync,
    rmSync,
    statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { packageRuntime, packageNotices, packageStandaloneSite } from "./package-cms-runtime.mjs";
import { packageDependencyNotices } from "./package-cms-notices.mjs";
import { deduplicateRuntimeBinaries } from "./deduplicate-cms-runtime.mjs";

test("single-image packaging shares only identical native files with compatible modes", () => {
    const root = mkdtempSync(join(tmpdir(), "mosaic-runtime-binaries-"));
    const binary = Buffer.alloc(1024 * 1024, 42);
    function dependency(role, name, contents, mode) {
        const file = join(root, role, "node_modules/.pnpm/native@1/node_modules/native", name);
        mkdirSync(join(file, ".."), { recursive: true });
        writeFileSync(file, contents);
        chmodSync(file, mode);
        return file;
    }
    try {
        const core = dependency("core", "libnative.so.1", binary, 0o755);
        const portal = dependency("portal", "libnative.so.1", binary, 0o755);
        const different = dependency("site", "libnative.so.1", Buffer.alloc(binary.length, 41), 0o755);
        const differentMode = dependency("blog", "libnative.so.1", binary, 0o644);
        const script = dependency("blog", "runtime.js", binary, 0o755);
        symlinkSync(core, join(core, "../alias.so"));

        assert.deepEqual(deduplicateRuntimeBinaries(root), { files: 1, bytes: binary.length });
        const shared = statSync(core);
        assert.equal(shared.ino, statSync(portal).ino);
        assert.equal(shared.mode & 0o777, 0o555);
        assert.deepEqual(readFileSync(portal), binary);
        assert.notEqual(shared.ino, statSync(different).ino);
        assert.notEqual(shared.ino, statSync(differentMode).ino);
        assert.notEqual(shared.ino, statSync(script).ino);
        assert.deepEqual(deduplicateRuntimeBinaries(root), { files: 0, bytes: 0 });
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("standalone sites retain static assets and runtime externals outside the Next trace", () => {
    const root = mkdtempSync(join(tmpdir(), "mosaic-standalone-source-"));
    const output = mkdtempSync(join(tmpdir(), "mosaic-standalone-output-"));
    const app = "packages/default-site";
    const virtualStore = join(root, "node_modules/.pnpm");
    const packagePath = name => join(virtualStore, name.replace("/", "+"), "node_modules", name);
    const file = (path, content) => {
        mkdirSync(join(path, ".."), { recursive: true });
        writeFileSync(path, content);
    };
    const link = (from, name, target) => {
        const path = join(from, "node_modules", name);
        mkdirSync(join(path, ".."), { recursive: true });
        symlinkSync(target, path, "dir");
    };
    try {
        for (const [name, manifest, code] of [
            ["react", {}, "module.exports = 'react'"],
            ["react-dom", { dependencies: { scheduler: "1" }, peerDependencies: { react: "1" } },
                "module.exports = require('react') + ':' + require('scheduler')"],
            ["scheduler", {}, "module.exports = 'scheduler'"],
            ["sharp", { optionalDependencies: { "@img/native": "1", "@img/unavailable": "1" } },
                "module.exports = require('@img/native')"],
            ["@img/native", {}, "module.exports = 'native'"],
            ["unused-build-tool", {}, "throw Error('must not ship')"],
        ]) {
            file(join(packagePath(name), "package.json"), JSON.stringify({ name, main: "index.js", ...manifest }));
            file(join(packagePath(name), "index.js"), code);
        }
        const source = join(root, app);
        for (const name of ["react", "react-dom", "sharp", "unused-build-tool"]) link(source, name, packagePath(name));
        for (const [owner, dependency] of [["react-dom", "react"], ["react-dom", "scheduler"], ["sharp", "@img/native"]]) {
            link(packagePath(owner), dependency, packagePath(dependency));
        }
        file(join(source, "package.json"), JSON.stringify({ name: "site" }));
        file(join(source, ".next/standalone", app, "server.js"), "module.exports = require('react-dom')");
        file(join(source, ".next/static/site.css"), "body{}");
        file(join(source, "public/logo.svg"), "<svg/>");
        link(join(source, ".next/standalone"), "react", "../missing-react");

        packageStandaloneSite(root, app, output);

        const require = createRequire(join(output, app, "server.js"));
        assert.equal(require("./server.js"), "react:scheduler");
        assert.equal(require("sharp"), "native");
        assert.equal(readFileSync(join(output, app, ".next/static/site.css"), "utf8"), "body{}");
        assert.equal(readFileSync(join(output, app, "public/logo.svg"), "utf8"), "<svg/>");
        assert.equal(existsSync(join(output, "node_modules/.pnpm/unused-build-tool")), false);
        const inventory = JSON.parse(readFileSync(join(output, "runtime-packages.json"), "utf8"));
        assert.deepEqual(inventory.map(item => item.name).sort(), ["@img/native", "react", "react-dom", "scheduler", "sharp"]);
    } finally {
        rmSync(root, { recursive: true, force: true });
        rmSync(output, { recursive: true, force: true });
    }
});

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
