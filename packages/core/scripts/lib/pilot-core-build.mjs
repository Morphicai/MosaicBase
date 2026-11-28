import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const coreRoot = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Compile Core into a throwaway runtime directory and return that directory.
 *
 * The output is what a normal install runs: `tsconfig.build.json` (no tests, no declarations),
 * `src/shared/config` copied next to it, and the package's own node_modules linked in.
 * Pilot and experiment scripts start `dist/src/main.js` or require individual modules from it,
 * so they exercise the same compiled code as the running service.
 */
export async function buildPilotCore(run, name = "core") {
    const app = join(run, name);
    await mkdir(app);
    await writeFile(join(app, "package.json"), JSON.stringify({ name: "mosaic-pilot-runtime", private: true, version: "0.0.0" }));
    await symlink(join(coreRoot, "node_modules"), join(app, "node_modules"), "dir");
    const build = spawnSync(process.execPath, [join(coreRoot, "node_modules", "typescript", "bin", "tsc"),
        "-p", join(coreRoot, "tsconfig.build.json"), "--outDir", join(app, "dist"),
        "--incremental", "false", "--declaration", "false"], { cwd: coreRoot, stdio: "inherit" });
    if (build.status !== 0) throw new Error("Pilot Core build failed");
    await cp(join(coreRoot, "src", "shared", "config"), join(app, "dist", "shared", "config"), { recursive: true });
    return app;
}

/** Reserve a loopback port and release it again. */
export async function freePort() {
    const reservation = createServer().listen(0, "127.0.0.1");
    await once(reservation, "listening");
    const { port } = reservation.address();
    await new Promise(resolve => reservation.close(resolve));
    return port;
}
