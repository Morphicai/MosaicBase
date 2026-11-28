import { Readable } from "stream";
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, HeadBucketCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ObjectAddress, ObjectPut, ObjectStorageDriver, RejectedObjectWrite, UncertainObjectDelete, UncertainObjectWrite, assertObjectKey } from "./object-storage.driver";
import { StorageLocator, StorageRuntimeOptions } from "./storage.entity";
import { StorageSecret } from "./storage-credential.service";
import { FileNotFoundException, StorageException, StorageErrorType } from "./exceptions/storage.exception";

export class S3StorageService implements ObjectStorageDriver {
    private readonly client: S3Client;
    constructor(private readonly locator: StorageLocator, runtime: StorageRuntimeOptions, secret: StorageSecret) {
        this.client = new S3Client({ endpoint: locator.endpoint, region: locator.region, forcePathStyle: runtime.forcePathStyle ?? true,
            credentials: secret, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED", maxAttempts: 1,
            followRegionRedirects: false });
    }
    private address(input: ObjectAddress) { assertObjectKey(input.objectKey); return { Bucket: input.locationKind === "thumbnail" ? this.locator.thumbnailBucket || this.locator.bucket : this.locator.bucket, Key: input.objectKey }; }
    private async send(command: any): Promise<any> {
        try { return await this.client.send(command, { abortSignal: AbortSignal.timeout(15000) }); }
        catch (error) {
            if (command instanceof PutObjectCommand && error?.$metadata?.httpStatusCode >= 400 && error.$metadata.httpStatusCode < 500) throw new RejectedObjectWrite(error.$metadata.httpStatusCode);
            if (error?.$metadata?.httpStatusCode === 404) throw new FileNotFoundException("object");
            if (command instanceof PutObjectCommand && (!error?.$metadata?.httpStatusCode || error.$metadata.httpStatusCode >= 500)) throw new UncertainObjectWrite();
            if (command instanceof DeleteObjectCommand && (!error?.$metadata?.httpStatusCode || error.$metadata.httpStatusCode >= 500)) throw new UncertainObjectDelete();
            throw new StorageException(StorageErrorType.CONNECTION_ERROR, `Object storage request failed (HTTP ${Number(error?.$metadata?.httpStatusCode) || "unavailable"})`);
        }
    }
    async put(input: ObjectPut): Promise<void> { await this.send(new PutObjectCommand({ ...this.address(input), Body: input.bytes, ContentLength: input.bytes.length, ContentType: input.contentType, Metadata: input.metadata })); }
    async head(input: ObjectAddress) { const value = await this.send(new HeadObjectCommand(this.address(input))); return { size: Number(value.ContentLength), contentType: value.ContentType || "application/octet-stream" }; }
    async getStream(input: ObjectAddress): Promise<Readable> { const value = await this.send(new GetObjectCommand(this.address(input))); if (!(value.Body instanceof Readable)) throw new Error("Unexpected object body"); return value.Body; }
    async delete(input: ObjectAddress): Promise<void> { await this.send(new DeleteObjectCommand(this.address(input))); }
    async checkHealth(locationKind: ObjectAddress["locationKind"]): Promise<void> { const { Bucket } = this.address({ objectKey: "health", locationKind }); await this.send(new HeadBucketCommand({ Bucket })); }
    async presignGet(input: ObjectAddress, expiresIn: number): Promise<string> { return getSignedUrl(this.client, new GetObjectCommand(this.address(input)), { expiresIn }); }
    destroy(): void { this.client.destroy(); }
}
