import { readFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
const root = import.meta.dirname;

/** Only the browser distribution is addressable through a public Zone. */
export async function readAsset(path) {
    if (!path.startsWith("/assets/")) return null;
    const base = resolve(root, "dist/app"), name = path.slice(8);
    const file = resolve(base, decodeURIComponent(name));
    if (!file.startsWith(base + sep) || ![".js", ".json"].includes(extname(file))) return null;
    try { return { body: await readFile(file), type: extname(file) === ".json" ? "application/json" : "text/javascript" }; }
    catch { return null; }
}
