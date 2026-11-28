import { Inject, Injectable, OnModuleDestroy, ServiceUnavailableException } from "@nestjs/common";
import { Connection } from "typeorm";
import { ObjectStorageDriver } from "./object-storage.driver";
import { LocationKind, StorageConnection, StorageRevision } from "./storage.entity";
import { StorageCredentialService } from "./storage-credential.service";
import { localRoots, validateStorageLocator } from "./storage-deployment";
import { LocalStorageService } from "./local-storage.service";
import { S3StorageService } from "./s3-storage.service";
import { AliyunOssService } from "./aliyun-oss.service";
import { MEDIA_DATABASE } from "./media-database";

interface Entry { driver: Promise<ObjectStorageDriver>; users: number; retired: boolean; }
export interface StorageLease { driver: ObjectStorageDriver; release(): void; }
@Injectable()
export class StorageRegistry implements OnModuleDestroy {
    private readonly entries = new Map<string, Entry>();
    constructor(@Inject(MEDIA_DATABASE) private readonly db: Connection, private readonly credentials: StorageCredentialService) {}
    async acquire(connection: StorageConnection, revision: StorageRevision, location: LocationKind): Promise<StorageLease> {
        if (!revision || revision.storageId !== connection.storageId) throw new ServiceUnavailableException("STORAGE_REVISION_UNAVAILABLE");
        const key = `${connection.storageId}:${revision.revisionId}:${location}`;
        let entry = this.entries.get(key);
        if (!entry) {
            entry = { users: 0, retired: false, driver: this.create(connection, revision) };
            this.entries.set(key, entry);
        }
        entry.users++;
        let driver: ObjectStorageDriver;
        try { driver = await entry.driver; } catch (error) { if (this.entries.get(key) === entry) this.entries.delete(key); entry.users--; throw error; }
        let released = false;
        return { driver, release: () => { if (released) return; released = true; entry.users--; this.collect(key, entry); } };
    }
    retire(storageId: string, activeRevisionId: string | null): void {
        for (const [key, entry] of this.entries) if (key.startsWith(`${storageId}:`) && !key.startsWith(`${storageId}:${activeRevisionId}:`)) { entry.retired = true; this.collect(key, entry); }
    }
    hasLeases(storageId: string): boolean { return [...this.entries].some(([key, entry]) => key.startsWith(`${storageId}:`) && entry.users > 0); }
    private collect(key: string, entry: Entry): void { if (entry.retired && entry.users === 0) { if (this.entries.get(key) === entry) this.entries.delete(key); void entry.driver.then(driver => driver.destroy?.(), () => undefined); } }
    private async create(connection: StorageConnection, revision: StorageRevision): Promise<ObjectStorageDriver> {
        let locator;
        try { locator = validateStorageLocator(connection.provider, connection.locator, true); }
        catch { throw new ServiceUnavailableException("STORAGE_DEPLOYMENT_CONFIGURATION_UNAVAILABLE"); }
        if (connection.provider === "local") {
            const root = localRoots()[locator.rootId];
            if (!root) throw new ServiceUnavailableException("STORAGE_ROOT_UNAVAILABLE");
            return new LocalStorageService(root, locator.rootIdentity);
        }
        if (!revision.credentialRef) throw new ServiceUnavailableException("STORAGE_CREDENTIAL_UNAVAILABLE");
        const secret = await this.credentials.read(this.db.manager, connection.storageId, revision.credentialRef);
        return connection.provider === "aliyun" ? new AliyunOssService(locator, secret) : new S3StorageService(locator, { forcePathStyle: ["rustfs", "r2", "supabase"].includes(connection.provider), ...revision.runtimeOptions }, secret);
    }
    onModuleDestroy(): void { for (const [key, entry] of this.entries) { entry.retired = true; this.collect(key, entry); } }
}
