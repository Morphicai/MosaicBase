import { createHash } from "crypto";
import { BadRequestException } from "@nestjs/common";

/** HTTP routers decode a path parameter once. Never decode it again at the catalog/driver boundary. */
export function fileKeyDigest(fileKey: string): string {
    if (typeof fileKey !== "string" || !fileKey || fileKey === "." || fileKey === ".." || fileKey.length > 1024 || /[\x00-\x1f\x7f]/.test(fileKey) || Buffer.from(fileKey, "utf8").toString("utf8") !== fileKey) throw new BadRequestException("Invalid file key");
    return createHash("sha256").update(fileKey, "utf8").digest("hex");
}
export function publicFileUrl(fileKey: string): string { fileKeyDigest(fileKey); return `/api/proxy/file/${encodeURIComponent(fileKey)}`; }
export function keyFromPublicUrl(value: string): string | null {
    if (typeof value !== "string" || !(value.startsWith("/api/proxy/file/") || /^https?:\/\//i.test(value))) return null;
    try {
        const pathname = new URL(value, "https://mosaic.invalid").pathname;
        if (!pathname.startsWith("/api/proxy/file/")) return null;
        const key = decodeURIComponent(pathname.slice("/api/proxy/file/".length));
        fileKeyDigest(key); return key;
    } catch { throw new BadRequestException("Invalid media URL"); }
}
