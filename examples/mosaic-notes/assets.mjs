import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve, extname, sep } from "node:path";
const require = createRequire(import.meta.url);
const root = import.meta.dirname;
const producers = { shell: "@mosaic-base/shell", auth: "@mosaic-base/auth-sdk", content: "@mosaic-base/client-sdk" };

/** Only the browser distribution is addressable through a public Zone. */
export async function readAsset(path) {
    let base, name;
    if (path.startsWith("/assets/")) { base = resolve(root, "dist/app"); name = path.slice(8); }
    else {
        const match = /^\/mf\/(shell|auth|content|notes)\/(.+)$/.exec(path);
        if (!match) return null;
        base = match[1] === "notes" ? resolve(root, "dist/mf/browser") : resolve(dirname(require.resolve(`${producers[match[1]]}/package.json`)), "dist/mf/browser");
        name = match[2];
    }
    const file = resolve(base, decodeURIComponent(name));
    if (!file.startsWith(base + sep) || ![".js", ".json"].includes(extname(file))) return null;
    try { return { body: await readFile(file), type: extname(file) === ".json" ? "application/json" : "text/javascript" }; }
    catch { return null; }
}
