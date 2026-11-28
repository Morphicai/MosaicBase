import { spawn } from "node:child_process";
import {
    mkdirSync,
    symlinkSync,
    rmSync,
    readFileSync,
    existsSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
import { createApp } from "../.agents/skills/mosaic-app-development/scripts/create-app.mjs";
const root = resolve(import.meta.dirname, "..");
const directory = "packages/audit-skill-" + randomUUID().slice(0, 8);
const run = (args, env = process.env) =>
    new Promise((yes, no) => {
        const processChild = spawn(process.execPath, args, {
            cwd: root,
            env,
            stdio: "inherit",
        });
        processChild.once("error", no);
        processChild.once("exit", (code) =>
            code === 0
                ? yes()
                : no(Error("Generated application acceptance failed: " + code)),
        );
    });
let generated;
try {
    generated = createApp({
        key: "audit-journal",
        scope: "journal",
        out: directory,
    });
    // Same workspace SDK links an install creates. No mocks, copied SDKs or lockfile changes.
    for (const name of [
        "admin-embed",
        "app-build",
        "app-runtime",
        "client-sdk",
        "permission",
        "server-sdk",
        "shell",
        "auth-sdk",
    ]) {
        const location = join(generated.path, "node_modules/@mosaic-base", name);
        mkdirSync(resolve(location, ".."), { recursive: true });
        symlinkSync(join(root, "packages", name), location, "dir");
    }
    const pkg = JSON.parse(
        readFileSync(join(generated.path, "package.json"), "utf8"),
    );
    if (
        pkg.name ===
        JSON.parse(
            readFileSync(
                join(root, "examples/mosaic-notes/package.json"),
                "utf8",
            ),
        ).name
    )
        throw Error("Generated package identity was not independent");
    await run(["--test", join(generated.path, "tests/store.test.mjs")]);
    await run([join(generated.path, "build.mjs")]);
    await run(
        [join(root, "packages/mosaic-admin/scripts/foundation-acceptance.mjs")],
        {
            ...process.env,
            MOSAIC_ACCEPTANCE_PHASE: "app",
            MOSAIC_ACCEPTANCE_APP_PATH: directory,
            MOSAIC_ACCEPTANCE_APP_KEY: generated.key,
            MOSAIC_MF_EXTENSIONS: "true",
            MOSAIC_MF_NODE_EXTENSIONS: "true",
        },
    );
    console.log(
        "PASS Skill-generated journal app completed the real platform/browser workflow",
    );
} finally {
    if (generated && existsSync(generated.path))
        rmSync(generated.path, { recursive: true, force: true });
}
