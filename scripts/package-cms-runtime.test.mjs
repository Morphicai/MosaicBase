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

test('every runtime retains owned and shadcn distribution notices', () => {
    const root = mkdtempSync(join(tmpdir(), 'mosaic-notices-source-'));
    const output = mkdtempSync(join(tmpdir(), 'mosaic-notices-output-'));
    try {
        const paths = ['LICENSE', 'THIRD_PARTY_NOTICES.md',
            'packages/mosaic-admin/src/components/ui/LICENSE.md',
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
