import { createServer, Server } from "http";
import { AddressInfo } from "net";
import { S3StorageService } from "./s3-storage.service";
import { streamBytes } from "./test-helpers/storage-fixture";
import { FileNotFoundException } from "./exceptions/storage.exception";
import { RejectedObjectWrite, UncertainObjectDelete, UncertainObjectWrite } from "./object-storage.driver";

describe("S3 object protocol (HTTP fixture, not a cloud account)", () => {
    let server: Server, endpoint: string;
    const objects = new Map<string, { bytes: Buffer; type: string }>();
    const observed: { method: string; authorization: string; acl?: string }[] = [];
    beforeAll(async () => {
        server = createServer(async (request, response) => {
            const url = new URL(request.url!, "http://fixture"), key = decodeURIComponent(url.pathname).replace(/^\/storage\/v1\/s3/, "");
            observed.push({ method: request.method!, authorization: request.headers.authorization || "", acl: request.headers["x-amz-acl"] as string });
            if (key.endsWith("/denied")) { response.statusCode = 403; response.end(); return; }
            if (key.endsWith("/uncertain-result")) { response.statusCode = 500; response.end(); return; }
            if (request.method === "PUT") { const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk)); objects.set(key, { bytes: Buffer.concat(chunks), type: request.headers["content-type"] || "application/octet-stream" }); response.end(); return; }
            if (request.method === "DELETE") { objects.delete(key); response.statusCode = 204; response.end(); return; }
            const object = objects.get(key);
            if (!object) { response.statusCode = 404; response.end(); return; }
            response.setHeader("Content-Length", object.bytes.length); response.setHeader("Content-Type", object.type);
            response.end(request.method === "HEAD" ? undefined : object.bytes);
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
    it.each(["s3", "rustfs", "r2", "supabase", "tos"])("%s profiles use explicit bucket locations and preserve bytes/signatures", async provider => {
        const service = new S3StorageService({ endpoint: endpoint + (provider === "supabase" ? "/storage/v1/s3" : ""), region: provider === "r2" ? "auto" : "us-east-1", bucket: "originals", thumbnailBucket: "thumbnails", prefix: "" }, { forcePathStyle: true }, { accessKeyId: "synthetic-access", secretAccessKey: "synthetic-secret" });
        const original = { objectKey: "same-key", locationKind: "original" as const }, thumbnail = { objectKey: "same-key", locationKind: "thumbnail" as const };
        try {
            await service.put({ ...original, bytes: Buffer.from("original"), contentType: "image/png" });
            await service.put({ ...thumbnail, bytes: Buffer.from("thumbnail"), contentType: "image/jpeg" });
            expect((await service.head(original)).size).toBe(8);
            expect(await streamBytes({ stream: await service.getStream(original) })).toEqual(Buffer.from("original"));
            expect(await streamBytes({ stream: await service.getStream(thumbnail) })).toEqual(Buffer.from("thumbnail"));
            const url = await service.presignGet(thumbnail, 60), response = await fetch(url, { redirect: "error" });
            expect(Buffer.from(await response.arrayBuffer())).toEqual(Buffer.from("thumbnail"));
            expect(url).toContain("X-Amz-Signature=");
            await service.delete(original); await expect(service.head(original)).rejects.toBeInstanceOf(FileNotFoundException);
            expect((await service.head(thumbnail)).size).toBe(9);
            await service.delete(thumbnail);
            await expect(service.head({ ...original, objectKey: "denied" })).rejects.toThrow("HTTP 403");
            await expect(service.put({ ...original, objectKey: "denied", bytes: Buffer.from("data"), contentType: "text/plain" })).rejects.toBeInstanceOf(RejectedObjectWrite);
            expect(observed.every(item => !item.acl)).toBe(true);
            expect(observed.some(item => item.authorization.startsWith("AWS4-HMAC-SHA256"))).toBe(true);
        } finally { service.destroy(); }
    });
    it("does not hide uncertain mutations behind implicit SDK retries", async () => {
        const service = new S3StorageService({ endpoint, region: "us-east-1", bucket: "originals", prefix: "" }, { forcePathStyle: true }, { accessKeyId: "synthetic-access", secretAccessKey: "synthetic-secret" });
        const address = { objectKey: "uncertain-result", locationKind: "original" as const };
        try {
            let before = observed.length;
            await expect(service.put({ ...address, bytes: Buffer.from("data"), contentType: "text/plain" })).rejects.toBeInstanceOf(UncertainObjectWrite);
            expect(observed.length - before).toBe(1);
            before = observed.length;
            await expect(service.delete(address)).rejects.toBeInstanceOf(UncertainObjectDelete);
            expect(observed.length - before).toBe(1);
        } finally { service.destroy(); }
    });
});
