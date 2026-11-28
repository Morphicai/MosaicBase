// Task 1.3. Preview, publication policy, and media deletion on a disposable content database.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cp, mkdtemp, readFile, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const VERSION = "3.94.2";
const IMAGE = "postgres:15-alpine@sha256:23799e521dee9265a8b388ecf3bc0f1eaa34b95be67f5a76af4f8f6adb44c720";
const libs = fileURLToPath(new URL("./lib/", import.meta.url));
const container = `mosaic-content-consistency-${randomBytes(8).toString("hex")}`;
const password = randomBytes(24).toString("hex");
const depsFlag = process.argv[2]?.match(/^--deps-dir=(.+)$/);
assert.ok(process.argv.length === 2 || (process.argv.length === 3 && depsFlag), "Use --deps-dir=<isolated npm prefix> to reuse installed dependencies");
assert.equal(process.version, "v22.23.5", "Run with the frozen Node version");

const run = await realpath(await mkdtemp(join(tmpdir(), "mosaic-content-consistency-")));
let started = false;
let observer;

function docker(args, env = process.env) {
    return execFileSync("docker", args, { encoding: "utf8", env, timeout: 120000 }).trim();
}

async function prepare() {
    const deps = depsFlag ? resolve(depsFlag[1]) : run;
    const modules = join(deps, "node_modules");
    if (!depsFlag) {
        execFileSync("npm", ["install", "--prefix", deps, "--registry", "https://registry.npmjs.org", "--prefer-offline",
            "--ignore-scripts", "--no-audit", "--no-fund", "--save-exact", `payload@${VERSION}`, `@payloadcms/db-postgres@${VERSION}`, "pg@8.20.0"],
        { stdio: "inherit", timeout: 240000 });
    } else await symlink(modules, join(run, "node_modules"), "dir");
    for (const [dependency, expected] of [["payload", VERSION], ["@payloadcms/db-postgres", VERSION], ["drizzle-orm", "0.45.2"], ["pg", "8.20.0"]]) {
        const { version } = JSON.parse(await readFile(join(modules, dependency, "package.json"), "utf8"));
        assert.equal(version, expected, `${dependency} drifted`);
    }
    for (const file of ["payload-native-content-config.mjs", "payload-native-content.sql", "payload-content-consistency-lab.mjs", "payload-content-consistency-media.mjs", "payload-content-consistency.sql"]) {
        await cp(join(libs, file), join(run, file));
    }
    // Apply production migrations with auto-push off. Ignore project-local database switches.
    process.env.NODE_ENV = "production";
    delete process.env.PAYLOAD_DROP_DATABASE;
    delete process.env.PAYLOAD_MIGRATING;
    const { default: pg } = await import(pathToFileURL(join(modules, "pg", "lib", "index.js")).href);
    return pg.Client;
}

async function startDatabase(Client) {
    docker(["run", "--rm", "-d", "--name", container, "--publish", "127.0.0.1::5432",
        "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_DB=native_content_lab", IMAGE],
    { ...process.env, POSTGRES_PASSWORD: password });
    started = true;
    const port = /^127\.0\.0\.1:(\d+)$/.exec(docker(["port", container, "5432/tcp"]))?.[1];
    assert.ok(port, "The disposable database must use a dynamically allocated loopback port");
    const connectionString = `postgres://postgres:${password}@127.0.0.1:${port}/native_content_lab`;
    for (let attempt = 0; attempt < 45; attempt++) {
        const client = new Client({ connectionString, connectionTimeoutMillis: 1000, statement_timeout: 10000 });
        try {
            await client.connect();
            observer = client;
            return connectionString;
        } catch (error) {
            await client.end().catch(() => {});
            if (attempt === 44) throw error;
            await delay(250);
        }
    }
}

try {
    const Client = await prepare();
    const connectionString = await startDatabase(Client);
    const version = (await observer.query("show server_version_num")).rows[0].server_version_num;
    assert.equal(version, "150020");
    console.log(`Node ${process.version} / Payload and PostgreSQL adapter ${VERSION} / Drizzle 0.45.2 / pg 8.20.0 / PostgreSQL 15.20`);
    const { verifyContentConsistency } = await import(pathToFileURL(join(run, "payload-content-consistency-lab.mjs")).href);
    await verifyContentConsistency({ connectionString, observer, byteRoot: run });
} catch (error) {
    console.error(String(error.stack || error).replaceAll(password, "[redacted]"));
    if (error.cause) console.error(String(error.cause.stack || error.cause).replaceAll(password, "[redacted]"));
    process.exitCode = 1;
} finally {
    try {
        await observer?.end();
    } finally {
        try {
            if (started) docker(["stop", "-t", "3", container]);
        } finally {
            await rm(run, { recursive: true, force: true });
        }
    }
}
