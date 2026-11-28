import { BadRequestException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "crypto";
import { EntityManager } from "typeorm";
import { StorageCredential } from "./storage.entity";

export interface StorageSecret { accessKeyId: string; secretAccessKey: string; sessionToken?: string; }
@Injectable()
export class StorageCredentialService {
    assertConfigured(): void { this.key(); }
    private key(): Buffer {
        const value = process.env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY;
        if (!value || !/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new ServiceUnavailableException("STORAGE_SECRET_KEY_REQUIRED");
        const key = Buffer.from(value, "base64");
        if (key.length !== 32) throw new ServiceUnavailableException("STORAGE_SECRET_KEY_REQUIRED");
        return key;
    }
    async create(manager: EntityManager, storageId: string, secret: StorageSecret): Promise<string> {
        if (!secret || Object.keys(secret).some(key => !["accessKeyId", "secretAccessKey", "sessionToken"].includes(key)) || ![secret.accessKeyId, secret.secretAccessKey].every(value => typeof value === "string" && value.length > 0 && value.length <= 4096 && !/[\r\n\0]/.test(value)) || (secret.sessionToken !== undefined && (typeof secret.sessionToken !== "string" || secret.sessionToken.length > 8192))) throw new BadRequestException("INVALID_STORAGE_CREDENTIAL");
        const credentialRef = randomUUID(), iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", this.key(), iv);
        cipher.setAAD(Buffer.from(`${storageId}:${credentialRef}:1`));
        const ciphertext = Buffer.concat([cipher.update(JSON.stringify(secret), "utf8"), cipher.final()]);
        await manager.getRepository(StorageCredential).insert({ credentialRef, storageId, ciphertext: ciphertext.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), keyVersion: 1 });
        return credentialRef;
    }
    async read(manager: EntityManager, storageId: string, credentialRef: string): Promise<StorageSecret> {
        const record = await manager.getRepository(StorageCredential).createQueryBuilder("secret").addSelect(["secret.ciphertext", "secret.iv", "secret.tag"]).where("secret.credentialRef = :credentialRef AND secret.storageId = :storageId", { credentialRef, storageId }).getOne();
        if (!record || record.keyVersion !== 1) throw new ServiceUnavailableException("STORAGE_CREDENTIAL_UNAVAILABLE");
        try {
            const decipher = createDecipheriv("aes-256-gcm", this.key(), Buffer.from(record.iv, "base64"));
            decipher.setAAD(Buffer.from(`${storageId}:${credentialRef}:1`));
            decipher.setAuthTag(Buffer.from(record.tag, "base64"));
            return JSON.parse(Buffer.concat([decipher.update(Buffer.from(record.ciphertext, "base64")), decipher.final()]).toString("utf8"));
        } catch { throw new ServiceUnavailableException("STORAGE_CREDENTIAL_UNAVAILABLE"); }
    }
}
