import OSS from "ali-oss";
import { Readable } from "stream";
import { ObjectAddress, ObjectPut, ObjectStorageDriver, RejectedObjectWrite, UncertainObjectDelete, UncertainObjectWrite, assertObjectKey } from "./object-storage.driver";
import { StorageLocator } from "./storage.entity";
import { StorageSecret } from "./storage-credential.service";
import { FileNotFoundException, StorageException, StorageErrorType } from "./exceptions/storage.exception";

/** Both buckets use the same explicit address protocol; never infer a thumbnail's bucket from its name. */
export class AliyunOssService implements ObjectStorageDriver {
    private readonly clients: Record<string, OSS> = {};
    constructor(private readonly locator: StorageLocator, private readonly secret: StorageSecret) {}
    private client(input: ObjectAddress): OSS {
        assertObjectKey(input.objectKey);
        const bucket = input.locationKind === "thumbnail" ? this.locator.thumbnailBucket || this.locator.bucket : this.locator.bucket;
        return this.clients[bucket] || (this.clients[bucket] = new OSS({ region: this.locator.region, endpoint: this.locator.endpoint, bucket, accessKeyId: this.secret.accessKeyId, accessKeySecret: this.secret.secretAccessKey, stsToken: this.secret.sessionToken, secure: true, timeout: 15000, retryMax: 0 }));
    }
    private async perform<T>(work: () => Promise<T>, mutation?: "put" | "delete"): Promise<T> {
        try { return await work(); }
        catch (error) { if (mutation === "put" && error?.status >= 400 && error.status < 500) throw new RejectedObjectWrite(error.status); if (error?.status === 404) throw new FileNotFoundException("object"); if (mutation && (!error?.status || error.status >= 500)) throw mutation === "delete" ? new UncertainObjectDelete() : new UncertainObjectWrite(); throw new StorageException(StorageErrorType.CONNECTION_ERROR, `Object storage request failed (HTTP ${Number(error?.status) || "unavailable"})`); }
    }
    async put(input: ObjectPut): Promise<void> { await this.perform(() => this.client(input).put(input.objectKey, input.bytes, { headers: { "Content-Type": input.contentType }, followRedirect: false } as any), "put"); }
    async head(input: ObjectAddress) { const value: any = await this.perform(() => this.client(input).head(input.objectKey, { followRedirect: false } as any)); return { size: Number(value.res.headers["content-length"]), contentType: value.res.headers["content-type"] || "application/octet-stream" }; }
    async getStream(input: ObjectAddress): Promise<Readable> { const value: any = await this.perform(() => this.client(input).getStream(input.objectKey, { followRedirect: false } as any)); return value.stream; }
    async delete(input: ObjectAddress): Promise<void> { await this.perform(() => this.client(input).delete(input.objectKey, { followRedirect: false } as any), "delete"); }
    async checkHealth(locationKind: ObjectAddress["locationKind"]): Promise<void> { const bucket = locationKind === "thumbnail" ? this.locator.thumbnailBucket || this.locator.bucket : this.locator.bucket; await this.perform(() => this.client({ objectKey: "health", locationKind }).getBucketInfo(bucket)); }
    async presignGet(input: ObjectAddress, expiresIn: number): Promise<string> { return this.client(input).signatureUrl(input.objectKey, { expires: expiresIn }); }
}
