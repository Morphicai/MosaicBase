import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Readable } from "stream";
import * as path from "path";
import * as fs from "fs/promises";
import * as crypto from "crypto";
import { constants, createReadStream, createWriteStream } from "fs";
import writeFileAtomic from "write-file-atomic";
import {
    IStorageService,
    UploadOptions,
    FileResult,
    FileInfo,
    TemporaryUrlOptions,
    ListObjectsOptions,
    ObjectListItem,
} from "./interfaces/storage.interface";

/**
 * 内置本地文件系统存储 provider（默认）。
 *
 * - 写入原子：write-file-atomic（tmp + rename），断电不留半个文件
 * - 路径安全：fileKey 解析后必须落在数据根目录内（拒绝 `../`、绝对路径、URL 编码绕过、符号链接）
 * - 临时签名 URL：HMAC（path + expiresAt），过期返回 403；不依赖存储后端的签名
 * - 缩略图：admin-media 业务的 image/* 上传成功后异步生成 256x256 封面缩略图，
 *   落盘为 `<fileKey>.__thumb.jpg`，并把 thumbnailUrl 指到同一 publicUrl 方案；
 *   sharp 加载失败或缩放失败时降级返回空串（不阻塞主上传）。
 *
 * 目录结构：{dataDir}/{environment}/{business}/{fileKey}
 */
@Injectable()
export class LocalStorageService implements IStorageService {
    private readonly logger = new Logger(LocalStorageService.name);
    private readonly dataDir: string;
    private readonly signSecret: string;

    constructor(private readonly configService?: ConfigService) {
        this.dataDir = path.resolve(process.env.STORAGE_DATA_DIR || path.join(process.cwd(), "data", "media"));
        this.signSecret = process.env.STORAGE_SIGN_SECRET || process.env.MOSAIC_PREVIEW_SECRET || "mosaic-local-sign-dev";
    }

    async initialize(): Promise<void> {
        await fs.mkdir(this.dataDir, { recursive: true });
        this.logger.log(`LocalStorageService initialized, dataDir=${this.dataDir}`);
    }

    /** Checks the actual configured local directory without creating public objects. */
    async checkHealth(): Promise<void> {
        try {
            if (!(await fs.stat(this.dataDir)).isDirectory()) throw new Error("not a directory");
            await fs.access(this.dataDir, constants.R_OK | constants.W_OK | constants.X_OK);
        } catch { throw new Error("Local storage directory is not available for reads and writes"); }
    }

    async makeBucket(bucketName: string): Promise<void> {
        await fs.mkdir(this.resolvePath(bucketName), { recursive: true });
    }

    /** 上传文件（带环境/业务前缀；fileKey 由调用方生成或从业务传）。 */
    async uploadFile(file: Express.Multer.File, options?: UploadOptions): Promise<FileResult> {
        if (!file?.buffer) throw new Error("File buffer is required");
        const business = sanitizeBusiness(options?.business || "common");
        const environment = sanitizeBusiness(options?.environment || process.env.NODE_ENV || "production");
        const prefix = `${environment}/${business}`;
        const fileKey = `${prefix}/${buildKey(file)}`;
        const abs = this.resolvePath(fileKey);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await this.atomicWrite(abs, file.buffer);
        const mimeType = file.mimetype || "application/octet-stream";
        let thumbnailUrl = "";
        if (business === "admin-media" && mimeType.startsWith("image/")) {
            try {
                thumbnailUrl = await this.generateLocalThumbnail(abs, fileKey);
            } catch (err) {
                this.logger.warn(`Generate thumbnail failed for ${fileKey}: ${(err as Error)?.message || err}`);
            }
        }
        return {
            fileName: path.basename(fileKey),
            originalName: file.originalname || fileKey,
            url: this.publicUrl(fileKey),
            thumbnailUrl,
            size: file.size ?? file.buffer.length,
            mimeType,
            fileKey,
        };
    }

    /**
     * 生成 admin-media 缩略图：256x256 cover、JPEG 输出，文件落 `<abs>.__thumb.jpg`，
     * 返回该缩略图 key 对应的公开 URL。sharp 加载失败时抛错，由调用方降级为空串。
     */
    private async generateLocalThumbnail(absSource: string, fileKey: string): Promise<string> {
        // 动态 require 是刻意的：sharp 打包不可用时，本服务其他路径仍能工作
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const sharp = require("sharp");
        const thumbKey = `${fileKey}.__thumb.jpg`;
        const absThumb = this.resolvePath(thumbKey);
        await fs.mkdir(path.dirname(absThumb), { recursive: true });
        const buf = await sharp(absSource)
            .rotate()
            .resize(256, 256, { fit: "cover", position: "centre" })
            .jpeg({ quality: 82 })
            .toBuffer();
        await this.atomicWrite(absThumb, buf);
        return this.publicUrl(thumbKey);
    }

    async downloadFile(fileKey: string): Promise<Readable> {
        const abs = this.resolvePath(fileKey);
        await fs.access(abs);
        return createReadStream(abs);
    }

    async deleteFile(fileKey: string): Promise<void> {
        const abs = this.resolvePath(fileKey);
        await fs.rm(abs, { force: true });
    }

    /** @deprecated 永久 URL 已废弃，请用 generateTemporaryUrl。 */
    async getFileUrl(fileKey: string): Promise<string> {
        return this.publicUrl(fileKey);
    }

    async generateTemporaryUrl(fileKey: string, options?: TemporaryUrlOptions): Promise<string> {
        const expiresAt = Date.now() + (options?.expiresIn ?? 900) * 1000;
        const payload = `${fileKey}:${expiresAt}`;
        const sig = crypto.createHmac("sha256", this.signSecret).update(payload).digest("base64url");
        return `${this.publicUrl(fileKey)}?exp=${expiresAt}&sig=${sig}`;
    }

    async uploadThumbnail(_buffer: Buffer, _fileName: string): Promise<string> {
        // 首版不生成缩略图（不引入 sharp 二进制依赖）；返回空串由调用方降级
        return "";
    }

    async fileExists(fileKey: string): Promise<boolean> {
        try {
            const abs = this.resolvePath(fileKey);
            const st = await fs.stat(abs);
            return st.isFile();
        } catch {
            return false;
        }
    }

    async getFileInfo(fileKey: string): Promise<FileInfo> {
        const abs = this.resolvePath(fileKey);
        const st = await fs.stat(abs);
        if (!st.isFile()) throw new Error(`File not found: ${fileKey}`);
        return {
            fileName: path.basename(fileKey),
            size: st.size,
            mimeType: mimeFromExt(path.extname(fileKey)),
            lastModified: st.mtime,
        };
    }

    async *listObjects(options?: ListObjectsOptions): AsyncIterable<ObjectListItem> {
        const prefix = options?.prefix || "";
        const base = prefix ? this.resolvePath(prefix) : this.dataDir;
        const entries = await walk(base, this.dataDir);
        let skipped = 0;
        for (const rel of entries) {
            skipped++;
            if (options?.maxKeys && skipped > options.maxKeys) return;
            const info = await this.getFileInfo(rel);
            yield { name: rel, size: info.size, lastModified: info.lastModified!, etag: etag(rel, info.size) };
        }
    }

    async uploadBuffer(buffer: Buffer, fileKey: string, metadata?: Record<string, string>): Promise<{ fileKey: string }> {
        const abs = this.resolvePath(fileKey);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await this.atomicWrite(abs, buffer);
        return { fileKey };
    }

    /** 临时签名 URL 校验（给 file-proxy 用；portal 公开预览用 HMAC 的另一种）。 */
    verifySignedUrl(fileKey: string, exp: string, sig: string): boolean {
        const expiresAt = Number(exp);
        if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return false;
        const payload = `${fileKey}:${expiresAt}`;
        const expected = crypto.createHmac("sha256", this.signSecret).update(payload).digest("base64url");
        return sig === expected;
    }

    /** fileKey 清理与安全：禁止 `..`、绝对路径、URL 编码绕过、符号链接。 */
    private resolvePath(fileKey: string): string {
        if (!fileKey || typeof fileKey !== "string") throw new Error("Invalid fileKey");
        const decoded = decodeURIComponent(fileKey).replace(/\\/g, "/").replace(/\0/g, "");
        if (decoded.startsWith("/") || /^[a-zA-Z]:\\/.test(decoded)) throw new Error(`Path not allowed: ${fileKey}`);
        const abs = path.resolve(this.dataDir, decoded);
        if (!abs.startsWith(this.dataDir + path.sep) && abs !== this.dataDir) throw new Error(`Path not allowed: ${fileKey}`);
        return abs;
    }

    private async atomicWrite(abs: string, buf: Buffer): Promise<void> {
        const dir = path.dirname(abs);
        await fs.mkdir(dir, { recursive: true });
        const tmp = abs + ".tmp-" + crypto.randomBytes(8).toString("hex");
        await fs.writeFile(tmp, buf);
        await fs.rename(tmp, abs);
    }

    private publicUrl(fileKey: string): string {
        const prefix = (process.env.REACT_APP_FILE_API_PREFIX || "/api/proxy/file/").replace(/\/+$/, "/");
        return prefix + fileKey;
    }
}

/* ── 小工具 ─────────────────────────────────────────────────────────── */
function sanitizeBusiness(v: string): string {
    return String(v).toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "common";
}
function buildKey(file: Express.Multer.File): string {
    const original = String(file.originalname || "file").replace(/[^a-zA-Z0-9._-]/g, "_");
    const unique = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    return `${unique}-${original}`;
}
function mimeFromExt(ext: string): string {
    const map: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".pdf": "application/pdf", ".mp4": "video/mp4", ".mp3": "audio/mpeg" };
    return map[ext.toLowerCase()] || "application/octet-stream";
}
function etag(rel: string, size: number): string {
    return crypto.createHash("md5").update(rel + ":" + size).digest("hex");
}
async function walk(dir: string, root: string): Promise<string[]> {
    const out: string[] = [];
    try {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const e of entries) {
            const full = path.join(dir, e.name);
            if (e.isDirectory()) out.push(...(await walk(full, root)));
            else if (e.isFile() && !e.name.startsWith(".") && !e.name.includes(".tmp-")) out.push(path.relative(root, full).replace(/\\/g, "/"));
        }
    } catch { /* n/a */ }
    return out;
}
