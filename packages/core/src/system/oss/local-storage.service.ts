import { constants } from "fs";
import * as fs from "fs/promises";
import { dirname, join, resolve, sep } from "path";
import { randomUUID } from "crypto";
import { ObjectAddress, ObjectHead, ObjectPut, ObjectStorageDriver, assertObjectKey } from "./object-storage.driver";
import { FileNotFoundException } from "./exceptions/storage.exception";
import { assertLocalRoot, LOCAL_ROOT_MARKER } from "./local-root";

/** No URL decoding, global environment, thumbnail generation or authorization in an object driver. */
export class LocalStorageService implements ObjectStorageDriver {
    private readonly root: string;
    constructor(root: string, private readonly rootIdentity: string) { this.root = resolve(root); }

    async checkHealth(): Promise<void> {
        await assertLocalRoot(this.root, this.rootIdentity);
        await fs.access(this.root, constants.R_OK | constants.W_OK | constants.X_OK);
    }

    private async path(key: string, create: boolean): Promise<string> {
        assertObjectKey(key);
        if (key.split("/")[0] === LOCAL_ROOT_MARKER) throw new Error("Reserved storage metadata path");
        await assertLocalRoot(this.root, this.rootIdentity);
        // Reject a linked root and linked descendants. Deployment owns the root's parent directory.
        if ((await fs.lstat(this.root)).isSymbolicLink() || await fs.realpath(this.root) !== this.root) throw new Error("Unsafe local storage root");
        const target = resolve(this.root, key);
        if (!target.startsWith(this.root + sep)) throw new Error("Unsafe object path");
        let current = this.root;
        const segments = key.split("/");
        for (const part of segments.slice(0, -1)) {
            current = join(current, part);
            if (create) { try { await fs.mkdir(current); } catch (error) { if (error.code !== "EEXIST") throw error; } }
            const stat = await fs.lstat(current);
            if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Unsafe object path");
        }
        try { if ((await fs.lstat(target)).isSymbolicLink()) throw new Error("Unsafe object path"); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
        return target;
    }
    async put(input: ObjectPut): Promise<void> {
        const target = await this.path(input.objectKey, true), tmp = join(dirname(target), `.mosaic-${randomUUID()}.tmp`);
        try {
            await fs.writeFile(tmp, input.bytes, { flag: "wx", mode: 0o600 });
            await this.path(input.objectKey, false);
            await fs.rename(tmp, target);
        } finally { await fs.rm(tmp, { force: true }); }
    }
    async head(input: ObjectAddress): Promise<ObjectHead> {
        try {
            const stat = await fs.stat(await this.path(input.objectKey, false));
            if (!stat.isFile()) throw new FileNotFoundException(input.objectKey);
            return { size: stat.size, contentType: "application/octet-stream" };
        } catch (error) { if (error.code === "ENOENT") throw new FileNotFoundException(input.objectKey); throw error; }
    }
    async getStream(input: ObjectAddress) {
        try {
            const handle = await fs.open(await this.path(input.objectKey, false), constants.O_RDONLY | constants.O_NOFOLLOW);
            if (!(await handle.stat()).isFile()) { await handle.close(); throw new FileNotFoundException(input.objectKey); }
            return handle.createReadStream({ autoClose: true });
        } catch (error) { if (error.code === "ENOENT") throw new FileNotFoundException(input.objectKey); throw error; }
    }
    async delete(input: ObjectAddress): Promise<void> {
        try { await fs.unlink(await this.path(input.objectKey, false)); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
    }
}
