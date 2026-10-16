import { createServer, get, Server } from "http";
import { AddressInfo } from "net";
import { S3StorageService } from "./s3-storage.service";
import { S3StorageConfig, S3_STORAGE_PROVIDERS } from "./interfaces/config.interface";
import { ConfigLoader, ConfigValidator } from "./config";
import { StorageFactory } from "./factory/storage.factory";
import { StorageProviderResolver } from "./services/storage-provider-resolver.service";
import { FileCacheService } from "./services/file-cache.service";
import { Logger } from "@nestjs/common";
import axios from "axios";

describe("S3 storage protocol contract (HTTP fixture, not a cloud account)", () => {
    let server: Server, endpoint: string;
    const objects = new Map<string, { bytes: Buffer; type: string; metadata: Record<string, string> }>();
    const observed: { method: string; authorization: string; acl?: string }[] = [];
    const clients: S3StorageService[] = [];
    const config = (provider: S3StorageConfig["provider"]): S3StorageConfig => ({ provider, endpoint: endpoint + (provider === "supabase" ? "/storage/v1/s3" : ""), region: provider === "r2" ? "auto" : "us-east-1", bucket: "mosaic-media", accessKeyId: "synthetic-access", secretAccessKey: "synthetic-test-secret", forcePathStyle: true, createBucket: false });
    const client = (provider: S3StorageConfig["provider"]) => { const c = new S3StorageService(config(provider)); clients.push(c); return c; };

    beforeAll(async () => {
        server = createServer(async (request, response) => {
            const url = new URL(request.url!, "http://fixture");
            const path = decodeURIComponent(url.pathname).replace(/^\/storage\/v1\/s3/, "");
            const key = path.replace(/^\/mosaic-media\/?/, "");
            observed.push({ method: request.method!, authorization: request.headers.authorization || "", acl: request.headers["x-amz-acl"] as string });
            if (key === "denied") { response.statusCode = 403; response.end(); return; }
            if (url.searchParams.get("list-type") === "2") {
                const all = [...objects].filter(([k]) => k.startsWith(url.searchParams.get("prefix") || ""));
                const offset = Number(url.searchParams.get("continuation-token") || 0), page = all.slice(offset, offset + 1), next = offset + page.length;
                const contents = page.map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.bytes.length}</Size><LastModified>2026-10-16T00:00:00Z</LastModified><ETag>fixture</ETag></Contents>`).join("");
                response.setHeader("Content-Type", "application/xml"); response.end(`<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>${next < all.length}</IsTruncated>${next < all.length ? '<NextContinuationToken>' + next + '</NextContinuationToken>' : ''}${contents}</ListBucketResult>`); return;
            }
            if (!key) { response.end(); return; }
            if (request.method === "PUT") {
                const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
                const metadata = Object.fromEntries(Object.entries(request.headers).filter(([k]) => k.startsWith("x-amz-meta-")).map(([k, v]) => [k.slice(11), String(v)]));
                objects.set(key, { bytes: Buffer.concat(chunks), type: String(request.headers["content-type"] || "application/octet-stream"), metadata });
                response.setHeader("ETag", '"fixture"'); response.end(); return;
            }
            if (request.method === "DELETE") { objects.delete(key); response.statusCode = 204; response.end(); return; }
            const value = objects.get(key);
            if (!value) { response.statusCode = 404; response.end(); return; }
            response.setHeader("Content-Type", value.type); response.setHeader("Content-Length", value.bytes.length); response.setHeader("Last-Modified", "Fri, 16 Oct 2026 00:00:00 GMT");
            for (const [k, v] of Object.entries(value.metadata)) response.setHeader("x-amz-meta-" + k, v);
            response.end(request.method === "HEAD" ? undefined : value.bytes);
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(async () => { clients.forEach(c => c.destroy()); await new Promise<void>(resolve => server.close(() => resolve())); });

    it.each(S3_STORAGE_PROVIDERS)("%s really uploads, reads signed bytes, lists metadata and deletes", async provider => {
        const storage = client(provider), bytes = Buffer.from([0, 255, 128, 13, 10, 42]), key = `${provider}/binary.dat`;
        await storage.initialize(); await storage.uploadBuffer(bytes, key, { purpose: "组合存储" });
        expect(await storage.fileExists(key)).toBe(true);
        const info = await storage.getFileInfo(key); expect(info.size).toBe(bytes.length); expect(info.tags!.purpose).toBe("组合存储");
        const chunks: Buffer[] = []; for await (const chunk of await storage.downloadFile(key)) chunks.push(Buffer.from(chunk));
        expect(Buffer.concat(chunks)).toEqual(bytes);
        const signed = await storage.generateTemporaryUrl(key, { expiresIn: 45 });
        const signedUrl = new URL(signed); expect(signedUrl.searchParams.get("X-Amz-Expires")).toBe("45"); expect(signedUrl.searchParams.has("X-Amz-Signature")).toBe(true);
        const signedBytes = await new Promise<Buffer>((resolve, reject) => {
            get(signed, response => { const chunks: Buffer[] = []; response.on("data", chunk => chunks.push(Buffer.from(chunk))); response.on("end", () => resolve(Buffer.concat(chunks))); response.on("error", reject); }).on("error", reject);
        });
        expect(signedBytes).toEqual(bytes);
        const entries = []; for await (const item of storage.listObjects({ prefix: provider + "/", maxKeys: 1 })) entries.push(item);
        expect(entries).toHaveLength(1); expect(entries[0].name).toBe(key);
        await storage.deleteFile(key); expect(await storage.fileExists(key)).toBe(false);
        expect(observed.filter(r => r.method === "PUT").every(r => r.authorization.startsWith("AWS4-HMAC-SHA256 ") && !r.acl)).toBe(true);
    });

    it("generates and stores a decodable thumbnail behind the platform URL", async () => {
        const sharp = require("sharp"), storage = client("rustfs");
        const bytes = await sharp({ create: { width: 12, height: 12, channels: 3, background: "#3377aa" } }).png().toBuffer();
        const result = await storage.uploadFile({ buffer: bytes, size: bytes.length, originalname: "测试.png", mimetype: "image/png" } as any, { business: "admin-media", generateThumbnail: true });
        expect(result.url).toMatch(/^\/api\/proxy\/file\/.+\?provider=rustfs$/);
        expect(result.thumbnailUrl).toContain(".__thumb.jpg");
        const thumb = objects.get(result.fileKey! + ".__thumb.jpg")!;
        expect((await sharp(thumb.bytes).metadata()).format).toBe("jpeg");
        expect(thumb.type).toBe("image/jpeg");
    });

    it("never turns forbidden into missing and rejects key/bucket escape", async () => {
        const storage = client("r2");
        expect(await storage.fileExists("missing")).toBe(false);
        await expect(storage.fileExists("denied")).rejects.toThrow("HTTP 403");
        await expect(storage.uploadBuffer(Buffer.from("x"), "../escape")).rejects.toThrow();
        await expect(storage.generateTemporaryUrl("x", { bucket: "another-bucket" })).rejects.toThrow();
        await expect(storage.generateTemporaryUrl("x", { expiresIn: 604801 })).rejects.toThrow();
    });

    it("follows continuation tokens and honors the total object limit", async () => {
        const storage = client("s3");
        for (let i = 0; i < 3; i++) await storage.uploadBuffer(Buffer.from([i]), `pages/${i}.bin`);
        const all = []; for await (const item of storage.listObjects({ prefix: "pages/" })) all.push(item);
        expect(all.map(item => item.name)).toEqual(["pages/0.bin", "pages/1.bin", "pages/2.bin"]);
        const limited = []; for await (const item of storage.listObjects({ prefix: "pages/", maxKeys: 2 })) limited.push(item);
        expect(limited).toHaveLength(2);
    });

    it("keeps signed tokens out of proxy failure messages and logs", async () => {
        const token = "synthetic-signed-token", debug = jest.spyOn(Logger.prototype, "debug").mockImplementation(() => {}), error = jest.spyOn(Logger.prototype, "error").mockImplementation(() => {});
        const request = jest.spyOn(axios, "get").mockRejectedValue({ response: { status: 403 }, config: { url: endpoint + "?X-Amz-Signature=" + token } });
        try {
            await expect(new FileCacheService().fetchAndCache("key", "r2", endpoint + "?X-Amz-Signature=" + token, "fixture")).rejects.toThrow("HTTP 403");
            expect(JSON.stringify([...debug.mock.calls, ...error.mock.calls])).not.toContain(token);
        } finally { debug.mockRestore(); error.mockRestore(); request.mockRestore(); }
    });
});

describe("provider configuration and routing", () => {
    const original = { ...process.env };
    beforeEach(() => {
        Object.assign(process.env, { NODE_ENV: "production", MOSAIC_S3_ACCESS_KEY_ID: "synthetic-key", MOSAIC_S3_SECRET_ACCESS_KEY: "synthetic-secret", MOSAIC_S3_BUCKET: "mosaic-media", MOSAIC_S3_REGION: "us-east-1" });
        delete process.env.MOSAIC_S3_FORCE_PATH_STYLE; delete process.env.MOSAIC_S3_CREATE_BUCKET;
    });
    afterEach(() => { for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key]; Object.assign(process.env, original); });
    it.each(S3_STORAGE_PROVIDERS)("loads the %s documented addressing profile", provider => {
        process.env.STORAGE_PROVIDER = provider;
        process.env.MOSAIC_S3_ENDPOINT = provider === "supabase" ? "https://project.storage.supabase.co/storage/v1/s3" : "https://storage.example.com";
        const config = ConfigLoader.loadStorageConfig();
        expect(ConfigValidator.validateStorageConfig(config).errors).toEqual([]);
        expect(config.s3!.forcePathStyle).toBe(["r2", "rustfs", "supabase"].includes(provider));
        if (provider === "r2") expect(config.s3!.region).toBe("auto");
    });
    it("reports field names, rejects MinIO and protects bucket creation scope", () => {
        process.env.STORAGE_PROVIDER = "minio"; expect(() => ConfigLoader.loadStorageConfig()).toThrow("Unsupported STORAGE_PROVIDER");
        process.env.STORAGE_PROVIDER = "r2"; process.env.MOSAIC_S3_ENDPOINT = "https://storage.example.com"; process.env.MOSAIC_S3_CREATE_BUCKET = "true";
        expect(ConfigValidator.validateStorageConfig(ConfigLoader.loadStorageConfig()).errors.join(" ")).toContain("MOSAIC_S3_CREATE_BUCKET");
        delete process.env.MOSAIC_S3_ACCESS_KEY_ID; expect(() => ConfigLoader.loadStorageConfig()).toThrow("MOSAIC_S3_ACCESS_KEY_ID");
    });
    it("rejects a different backend instead of reading a same-key file there", () => {
        const resolver = new StorageProviderResolver({ getStorageProvider: () => "local" } as StorageFactory);
        expect(resolver.resolveProvider()).toBe("local"); expect(() => resolver.resolveProvider("r2")).toThrow();
    });
});
