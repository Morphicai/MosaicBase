import { createHash } from "node:crypto";
import { readFile, mkdir, copyFile } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, resolve } from "node:path";
import { createApp, checkManifest } from "@norejs/esmapp/app";
import { renderAdminContent } from "./views.mjs";

const directory = resolve(import.meta.dirname, "dist/admin-workspace");
const base = new URL("http://notes-workspace.invalid/manage/");
const assetName = /^assets\/notes-([a-f0-9]{64})\.(js|css)$/;

export async function openAdminWorkspace({ databasePath, readNotes, authorize }) {
    const manifest = JSON.parse(await readFile(resolve(directory, "manifest.json"), "utf8"));
    const files = checkManifest(manifest);
    const assetStore = resolve(dirname(databasePath), "notes-admin-assets");
    await mkdir(resolve(assetStore, "assets"), { recursive: true });
    for (const file of files) {
        if (!assetName.test(file)) throw new Error("Unexpected Notes asset path");
        try {
            await copyFile(resolve(directory, file), resolve(assetStore, file), constants.COPYFILE_EXCL);
        } catch (error) {
            if (error.code !== "EEXIST") throw error;
        }
    }
    async function readAsset(file) {
        const match = assetName.exec(file);
        if (!match) return null;
        try {
            const bytes = await readFile(resolve(assetStore, file));
            return createHash("sha256").update(bytes).digest("hex") === match[1] ? bytes : null;
        } catch (error) {
            if (error.code === "ENOENT") return null;
            throw error;
        }
    }
    const app = createApp({
        base, manifest, readAsset, authorize,
        render({ target, principal, identifierPrefix }) {
            if (target.address.pathname !== "/") return { kind: "not-found" };
            const { locale, account, canWrite } = principal.claims;
            const items = readNotes();
            return { kind: "rendered", html: renderAdminContent({ locale, rows: items, account, prefix: identifierPrefix }),
                snapshot: { locale, account, canWrite, items } };
        },
    });
    return {
        clientEntry: manifest.clientEntry,
        async fetch(path, headers, method) {
            const url = new URL(path, base);
            const assetPath = url.pathname.slice("/manage/_esmapp/assets/".length);
            if (url.pathname.startsWith("/manage/_esmapp/assets/") && !files.has(assetPath) && ["GET", "HEAD"].includes(method)) {
                const bytes = await readAsset(assetPath);
                if (!bytes) return new Response(null, { status: 404 });
                return new Response(method === "HEAD" ? null : bytes, { headers: {
                    "Content-Type": assetPath.endsWith(".js") ? "text/javascript" : "text/css",
                    "Cache-Control": "public, max-age=31536000, immutable",
                } });
            }
            return app.fetch(new Request(url, { headers, method }));
        },
    };
}
