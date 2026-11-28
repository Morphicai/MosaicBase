import { test } from "node:test";
import assert from "node:assert/strict";
import {
    mkdtempSync,
    cpSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
    existsSync,
    rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createApp } from "./create-app.mjs";

test("generation creates an independent source package without data, secrets or cache and never overwrites an existing target", () => {
    const repository = mkdtempSync(join(tmpdir(), "mosaic-scaffold-"));
    try {
        const source = join(repository, "examples/mosaic-notes");
        cpSync(
            resolve(import.meta.dirname, "../../../../examples/mosaic-notes"),
            source,
            {
                recursive: true,
                filter: (path) =>
                    !path.includes("node_modules") && !path.includes("/data/"),
            },
        );
        mkdirSync(join(source, "data"), { recursive: true });
        mkdirSync(join(source, "node_modules"), { recursive: true });
        writeFileSync(join(source, ".env"), "SYNTHETIC_SECRET=must-not-copy");
        writeFileSync(join(source, "data/private.sqlite"), "must-not-copy");
        writeFileSync(join(source, "node_modules/private"), "must-not-copy");
        const result = createApp({
            key: "audit-journal",
            scope: "journal",
            out: "packages/journal",
            repository,
        });
        const declaration = readFileSync(join(result.path, "app.mosaic.mjs"), "utf8");
        assert.match(declaration, /appKey: "audit-journal"/);
        assert.match(declaration, /type: 'admin', scope: "journal-admin"/);
        for (const path of [".env", "node_modules", "data", "registration.json", "mosaic-app.json"])
            assert.equal(existsSync(join(result.path, path)), false);
        writeFileSync(join(result.path, "owned.txt"), "preserve");
        assert.throws(
            () =>
                createApp({
                    key: "audit-journal",
                    scope: "journal",
                    out: "packages/journal",
                    repository,
                }),
            /already exists/,
        );
        assert.equal(
            readFileSync(join(result.path, "owned.txt"), "utf8"),
            "preserve",
        );
        assert.throws(
            () =>
                createApp({
                    key: "BAD",
                    scope: "journal",
                    out: "packages/invalid",
                    repository,
                }),
            /slugs/,
        );
        assert.throws(
            () =>
                createApp({
                    key: "audit-journal",
                    scope: "journal",
                    out: "../escape",
                    repository,
                }),
            /direct child/,
        );
        assert.equal(existsSync(join(repository, "packages/invalid")), false);
        assert.equal(
            readFileSync(join(source, ".env"), "utf8"),
            "SYNTHETIC_SECRET=must-not-copy",
        );
    } finally {
        rmSync(repository, { recursive: true, force: true });
    }
});
