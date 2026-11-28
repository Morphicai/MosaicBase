import { Response } from "express";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { inlinePublicMedia } from "./utils/upload-validation";

export async function serveMedia(file: { stream: Readable; contentType: string; size: number; name: string; private: boolean }, response: Response) {
    response.setHeader("Cache-Control", file.private ? "private, no-store" : "public, max-age=0, must-revalidate");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Type", file.contentType);
    response.setHeader("Content-Length", String(file.size));
    const inline = file.private ? /^image\/(png|jpeg|gif|webp)$/.test(file.contentType) : inlinePublicMedia(file.contentType);
    response.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name || "file").replace(/['()*]/g, char => "%" + char.charCodeAt(0).toString(16))}`);
    try { await pipeline(file.stream, response); }
    catch (error) { file.stream.destroy(); if (!response.headersSent && !response.destroyed) throw error; }
}
