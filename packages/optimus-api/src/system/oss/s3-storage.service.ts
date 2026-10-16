import { Readable } from "stream";
import { randomUUID } from "crypto";
import { extname } from "path";
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, HeadBucketCommand, CreateBucketCommand, DeleteObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { IStorageService, UploadOptions, FileResult, FileInfo, TemporaryUrlOptions, ListObjectsOptions, ObjectListItem } from "./interfaces/storage.interface";
import { S3StorageConfig } from "./interfaces/config.interface";
import { ConfigurationException, FileNotFoundException, StorageException, StorageErrorType } from "./exceptions/storage.exception";
import { jpegThumbnail } from "./utils/jpeg-thumbnail";

/** The five S3 profiles share data operations; authorization stays in the platform. */
export class S3StorageService implements IStorageService {
    private readonly client: S3Client;
    constructor(private readonly config: S3StorageConfig) {
        this.client = new S3Client({
            endpoint: config.endpoint, region: config.region, forcePathStyle: config.forcePathStyle,
            credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, sessionToken: config.sessionToken },
            requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED", maxAttempts: 2,
        });
    }

    async initialize(): Promise<void> {
        try { await this.headBucket(); }
        catch (error) {
            if (!this.config.createBucket || this.config.provider !== "rustfs" || status(error) !== 404) throw objectError(error, "configured bucket");
            try { await this.client.send(new CreateBucketCommand({ Bucket: this.config.bucket })); }
            catch (createError) { throw objectError(createError, "configured bucket"); }
            await this.checkHealth();
        }
    }

    async checkHealth(): Promise<void> {
        try { await this.headBucket(); }
        catch (error) { throw objectError(error, "configured bucket"); }
    }

    private async headBucket(): Promise<void> {
        await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket }), { abortSignal: AbortSignal.timeout(10000) });
    }

    async uploadFile(file: Express.Multer.File, options: UploadOptions = {}): Promise<FileResult> {
        if (!Buffer.isBuffer(file?.buffer)) throw new ConfigurationException("File buffer is required");
        const segment = (value: string) => { if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new ConfigurationException("Invalid storage path segment"); return value; };
        const suffix = extname(file.originalname || "").toLowerCase();
        const extension = /^\.[a-z0-9]{1,10}$/.test(suffix) ? suffix : "";
        const fileKey = `${segment(options.environment || process.env.NODE_ENV || "production")}/${segment(options.business || "common")}/${randomUUID()}${extension}`;
        await this.put(fileKey, file.buffer, file.mimetype || "application/octet-stream");
        let thumbnailUrl = "";
        if ((options.generateThumbnail || options.business === "admin-media") && /^image\/(png|jpe?g|webp|gif)$/.test(file.mimetype)) {
            try { thumbnailUrl = await this.uploadThumbnail(await jpegThumbnail(file.buffer, options.thumbnailOptions), fileKey); }
            catch { /* An unavailable image codec must not make a saved original disappear. */ }
        }
        return { fileName: fileKey, originalName: file.originalname, url: await this.getFileUrl(fileKey), thumbnailUrl, size: file.buffer.length, mimeType: file.mimetype, fileKey };
    }

    async downloadFile(fileKey: string): Promise<Readable> {
        validateKey(fileKey);
        try {
            const result = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: fileKey }));
            if (!(result.Body instanceof Readable)) throw new Error("Unexpected storage body");
            return result.Body;
        } catch (error) { throw objectError(error, fileKey); }
    }

    async deleteFile(fileKey: string): Promise<void> {
        validateKey(fileKey);
        try { await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: fileKey })); }
        catch (error) { throw objectError(error, fileKey); }
    }

    async getFileUrl(fileKey: string): Promise<string> {
        validateKey(fileKey);
        return `/api/proxy/file/${encodeURIComponent(fileKey)}?provider=${this.config.provider}`;
    }

    async generateTemporaryUrl(fileKey: string, options: TemporaryUrlOptions = {}): Promise<string> {
        validateKey(fileKey);
        if (options.bucket && options.bucket !== this.config.bucket) throw new ConfigurationException("Storage bucket does not match configured bucket");
        const expiresIn = options.expiresIn ?? 900;
        if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 604800) throw new ConfigurationException("Invalid signed URL expiry");
        return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.config.bucket, Key: fileKey }), { expiresIn });
    }

    async uploadThumbnail(buffer: Buffer, fileKey: string): Promise<string> {
        const key = fileKey + ".__thumb.jpg";
        await this.put(key, buffer, "image/jpeg");
        return this.getFileUrl(key);
    }

    async fileExists(fileKey: string): Promise<boolean> {
        validateKey(fileKey);
        try { await this.client.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: fileKey })); return true; }
        catch (error) { if (status(error) === 404) return false; throw objectError(error, fileKey); }
    }

    async getFileInfo(fileKey: string): Promise<FileInfo> {
        validateKey(fileKey);
        try {
            const item = await this.client.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: fileKey }));
            const tags = Object.fromEntries(Object.entries(item.Metadata || {}).map(([key, value]) => { try { return [key, decodeURIComponent(value)]; } catch { return [key, value]; } }));
            return { fileName: fileKey, size: item.ContentLength ?? 0, mimeType: item.ContentType || "application/octet-stream", lastModified: item.LastModified, tags };
        } catch (error) { throw objectError(error, fileKey); }
    }

    async *listObjects(options: ListObjectsOptions = {}): AsyncIterable<ObjectListItem> {
        const max = options.maxKeys ?? Number.MAX_SAFE_INTEGER;
        if (!Number.isInteger(max) || max < 1) throw new ConfigurationException("Invalid object list limit");
        if (options.prefix) validateKey(options.prefix.replace(/\/$/, ""));
        let continuation: string | undefined, emitted = 0;
        do {
            const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.config.bucket, Prefix: options.prefix, Delimiter: options.recursive === false ? "/" : undefined, MaxKeys: Math.min(1000, max - emitted), ContinuationToken: continuation }));
            for (const item of page.Contents || []) {
                if (!item.Key) continue;
                yield { name: item.Key, size: item.Size ?? 0, lastModified: item.LastModified || new Date(0), etag: item.ETag };
                if (++emitted >= max) return;
            }
            continuation = page.IsTruncated ? page.NextContinuationToken : undefined;
        } while (continuation);
    }

    async uploadBuffer(buffer: Buffer, fileKey: string, metadata?: Record<string, string>): Promise<{ fileKey: string }> {
        await this.put(fileKey, buffer, metadata?.["content-type"] || "application/octet-stream", metadata);
        return { fileKey };
    }

    destroy(): void { this.client.destroy(); }

    private async put(fileKey: string, buffer: Buffer, contentType: string, metadata: Record<string, string> = {}): Promise<void> {
        validateKey(fileKey);
        if (Object.keys(metadata).some(key => !/^[a-zA-Z0-9_.-]+$/.test(key))) throw new ConfigurationException("Invalid storage metadata key");
        const Metadata = Object.fromEntries(Object.entries(metadata).map(([key, value]) => [key, encodeURIComponent(value)]));
        try { await this.client.send(new PutObjectCommand({ Bucket: this.config.bucket, Key: fileKey, Body: buffer, ContentLength: buffer.length, ContentType: contentType, Metadata })); }
        catch (error) { throw objectError(error, fileKey); }
    }
}

function validateKey(key: string): void {
    if (typeof key !== "string" || !key || key.length > 1024 || key.startsWith("/") || key.split("/").some(part => !part || part === "." || part === "..") || /[\\\x00-\x1f\x7f]/.test(key)) throw new ConfigurationException("Invalid storage file key");
}
function status(error: any): number | undefined { return error?.$metadata?.httpStatusCode; }
function objectError(error: any, key: string): Error {
    if (status(error) === 404) return new FileNotFoundException(key);
    // Upstream exceptions can include signed request URLs; keep them out of public errors/logs.
    return new StorageException(StorageErrorType.CONNECTION_ERROR, `Object storage request failed (HTTP ${status(error) || "unavailable"})`);
}
