import { randomUUID } from "crypto";
import * as fs from "fs/promises";
import { join } from "path";
import { ServiceUnavailableException } from "@nestjs/common";

export const LOCAL_ROOT_MARKER = ".mosaic-storage-root";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
async function readIdentity(root: string): Promise<string> {
    if ((await fs.lstat(root)).isSymbolicLink() || !(await fs.stat(root)).isDirectory() || await fs.realpath(root) !== root) throw new Error("Unsafe root");
    const marker = join(root, LOCAL_ROOT_MARKER), stat = await fs.lstat(marker);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== 36) throw new Error("Invalid root identity");
    const value = await fs.readFile(marker, "utf8");
    if (!uuid.test(value)) throw new Error("Invalid root identity");
    return value;
}
/** First explicit connection creation may initialize its deployment-allowed root, never a normal read/write. */
export async function bindLocalRoot(root: string): Promise<string> {
    try {
        await fs.mkdir(root, { recursive: true });
        if ((await fs.lstat(root)).isSymbolicLink() || await fs.realpath(root) !== root) throw new Error("Unsafe root");
        try { await fs.writeFile(join(root, LOCAL_ROOT_MARKER), randomUUID(), { flag: "wx", mode: 0o600 }); }
        catch (error) { if (error.code !== "EEXIST") throw error; }
        return await readIdentity(root);
    } catch { throw new ServiceUnavailableException("STORAGE_LOCAL_ROOT_UNAVAILABLE"); }
}
export async function assertLocalRoot(root: string, identity: string): Promise<void> {
    try { if (!identity || await readIdentity(root) !== identity) throw new Error("Root changed"); }
    catch { throw new ServiceUnavailableException("STORAGE_LOCAL_ROOT_UNAVAILABLE"); }
}
