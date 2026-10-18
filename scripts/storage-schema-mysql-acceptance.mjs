import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { setTimeout } from "node:timers/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// A throwaway database only. Never loads a dotenv file or connects to an experience database.
const name = `mosaic-storage-schema-${process.pid}`;
const password = randomBytes(32).toString("base64url");
function docker(args, options = {}) {
    const result = spawnSync("docker", args, { encoding: "utf8", ...options });
    if (result.status) throw new Error(`Storage schema Docker command failed: ${args[0]}`);
    return result.stdout.trim();
}
try {
    docker(["run", "-d", "--name", name, "-e", "MYSQL_ROOT_PASSWORD", "-e", "MYSQL_DATABASE=storage_acceptance", "-p", "127.0.0.1::3306", "mysql:8.4"], { env: { ...process.env, MYSQL_ROOT_PASSWORD: password } });
    const port = docker(["port", name, "3306/tcp"]).split(":").at(-1);
    let ready = false;
    for (let i = 0; i < 90; i++) {
        const result = spawnSync("docker", ["exec", name, "mysqladmin", "ping", "--silent"], { encoding: "utf8" });
        if (!result.status) { ready = true; break; }
        await setTimeout(500);
    }
    if (!ready) throw new Error("Temporary MySQL was not ready");
    const voltaPnpm = join(homedir(), ".volta", "bin", "pnpm");
    const result = spawnSync(existsSync(voltaPnpm) ? voltaPnpm : "pnpm", ["--filter", "@mosaic-base/core", "exec", "jest", "--config", "jest.unit.config.js", "--runInBand", "--testPathPattern=storage-connections.migration"], { stdio: "inherit", env: { ...process.env, MOSAIC_STORAGE_TEST_MYSQL_PORT: port, MOSAIC_STORAGE_TEST_MYSQL_PASSWORD: password } });
    if (result.error) throw new Error(`Could not start schema acceptance: ${result.error.code}`);
    if (result.status !== 0) process.exitCode = 1;
    else {
        const gate = spawnSync(existsSync(voltaPnpm) ? voltaPnpm : "pnpm", ["--filter", "@mosaic-base/core", "exec", "jest", "--config", "jest.unit.config.js", "--runInBand", "--testPathPattern=storage-cas-mysql"], { stdio: "inherit", env: { ...process.env, MOSAIC_STORAGE_TEST_MYSQL_PORT: port, MOSAIC_STORAGE_TEST_MYSQL_PASSWORD: password } });
        if (gate.error) throw new Error(`Could not start gate acceptance: ${gate.error.code}`);
        if (gate.status !== 0) process.exitCode = 1;
    }
} finally {
    // -v removes only this invocation's anonymous MySQL volume.
    spawnSync("docker", ["rm", "-fv", name], { stdio: "ignore" });
}
