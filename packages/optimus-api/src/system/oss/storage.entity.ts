import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import { FileStorageProvider } from "./interfaces/config.interface";

export type StorageState = "draft" | "enabled" | "draining" | "disabled";
export type StoragePurpose = "media" | "article-image" | "site-brand" | "client-media";
export type LocationKind = "original" | "thumbnail";
export interface StorageLocator {
    rootId?: string;
    /** Server-assigned mounted-directory identity; not accepted from control-plane input. */
    rootIdentity?: string;
    endpoint?: string;
    region?: string;
    bucket?: string;
    thumbnailBucket?: string;
    prefix: string;
}
export interface StorageRuntimeOptions { forcePathStyle?: boolean; }
export interface StoredObject {
    objectKey: string;
    locationKind: LocationKind;
    contentType: string;
    size: number;
    checksum: string;
}

@Entity("op_storage_connection")
@Index("uq_storage_connection_key", ["key"], { unique: true })
@Index("idx_storage_connection_state", ["state"])
@Index("idx_storage_connection_active", ["activeRevisionId"])
export class StorageConnection {
    @PrimaryColumn({ type: "varchar", length: 36 }) storageId: string;
    @Column({ type: "varchar", length: 64 }) key: string;
    @Column({ type: "varchar", length: 100 }) name: string;
    @Column({ type: "varchar", length: 20 }) provider: FileStorageProvider;
    @Column({ type: "varchar", length: 16 }) state: StorageState;
    @Column({ type: "simple-json" }) locator: StorageLocator;
    @Column({ type: "varchar", length: 36, nullable: true }) activeRevisionId: string | null;
    @Column({ type: "int", default: 0 }) rowRevision: number;
    @Column({ type: "varchar", length: 20, default: "unknown" }) health: string;
    @Column({ type: "bigint", nullable: true }) healthCheckedAt: number | null;
}

@Entity("op_storage_credential")
@Index("idx_storage_credential_connection", ["storageId"])
export class StorageCredential {
    @PrimaryColumn({ type: "varchar", length: 36 }) credentialRef: string;
    @Column({ type: "varchar", length: 36 }) storageId: string;
    @Column({ type: "text", select: false }) ciphertext: string;
    @Column({ type: "varchar", length: 24, select: false }) iv: string;
    @Column({ type: "varchar", length: 24, select: false }) tag: string;
    @Column({ type: "int", default: 1 }) keyVersion: number;
}

@Entity("op_storage_revision")
@Index("idx_storage_revision_connection", ["storageId"])
@Index("idx_storage_revision_credential", ["credentialRef"])
@Index("uq_storage_revision_owner", ["revisionId", "storageId"], { unique: true })
export class StorageRevision {
    @PrimaryColumn({ type: "varchar", length: 36 }) revisionId: string;
    @Column({ type: "varchar", length: 36 }) storageId: string;
    @Column({ type: "simple-json" }) runtimeOptions: StorageRuntimeOptions;
    @Column({ type: "varchar", length: 36, nullable: true }) credentialRef: string | null;
    @Column({ type: "varchar", length: 16, default: "untested" }) validation: "untested" | "passed" | "failed";
    @Column({ type: "varchar", length: 64, nullable: true }) validationFingerprint: string | null;
    @Column({ type: "bigint", nullable: true }) validatedAt: number | null;
    @Column({ type: "varchar", length: 36 }) createdBy: string;
}

@Entity("op_storage_policy")
@Index("idx_storage_policy_default", ["defaultStorageId"])
export class StoragePolicy {
    @PrimaryColumn({ type: "varchar", length: 16 }) id: string;
    @Column({ type: "int", default: 0 }) configRevision: number;
    @Column({ type: "varchar", length: 36 }) writeGate: string;
    @Column({ type: "varchar", length: 36, nullable: true }) defaultStorageId: string | null;
    @Column({ type: "simple-json" }) rules: Partial<Record<StoragePurpose, string>>;
}

@Entity("op_media_object")
@Index("uq_media_object_variant", ["fileId", "variant"], { unique: true })
@Index("uq_media_object_digest", ["lookupDigest"], { unique: true })
export class MediaObject implements StoredObject {
    @PrimaryColumn({ type: "varchar", length: 36 }) objectId: string;
    @Column({ type: "bigint" }) fileId: number;
    @Column({ type: "varchar", length: 16 }) variant: LocationKind;
    @Column({ type: "varchar", length: 1024 }) fileKey: string;
    @Column({ type: "varchar", length: 64 }) lookupDigest: string;
    @Column({ type: "varchar", length: 1024 }) objectKey: string;
    @Column({ type: "varchar", length: 16 }) locationKind: LocationKind;
    @Column({ type: "varchar", length: 100 }) contentType: string;
    @Column({ type: "bigint" }) size: number;
    @Column({ type: "varchar", length: 64 }) checksum: string;
}

export type OperationStatus = "running" | "pending_cleanup" | "attention" | "complete";
@Entity("op_storage_operation")
@Index("uq_storage_operation_client", ["actorScope", "clientOperationId"], { unique: true })
@Index("idx_storage_operation_connection", ["storageId"])
@Index("idx_storage_operation_revision", ["revisionId"])
@Index("idx_storage_operation_recovery", ["status", "nextAttemptAt"])
@Index("idx_storage_operation_file", ["fileId"])
@Index("idx_storage_operation_retention", ["storageId", "kind", "status", "completedAt"])
export class StorageOperation {
    @PrimaryColumn({ type: "varchar", length: 36 }) operationId: string;
    @Column({ type: "varchar", length: 16 }) kind: "upload" | "delete" | "probe";
    @Column({ type: "varchar", length: 180 }) actorScope: string;
    @Column({ type: "varchar", length: 36 }) clientOperationId: string;
    @Column({ type: "varchar", length: 64 }) fingerprint: string;
    @Column({ type: "varchar", length: 36 }) storageId: string;
    @Column({ type: "varchar", length: 36 }) revisionId: string;
    @Column({ type: "bigint", nullable: true }) fileId: number | null;
    @Column({ type: "simple-json" }) objects: StoredObject[];
    @Column({ type: "varchar", length: 20 }) status: OperationStatus;
    @Column({ type: "varchar", length: 36, nullable: true }) leaseToken: string | null;
    @Column({ type: "bigint", nullable: true }) leaseUntil: number | null;
    @Column({ type: "bigint" }) nextAttemptAt: number;
    @Column({ type: "int", default: 0 }) attempts: number;
    @Column({ type: "varchar", length: 64, nullable: true }) errorCode: string | null;
    @Column({ type: "bigint" }) createdAt: number;
    @Column({ type: "bigint", name: "completed_at", nullable: true }) completedAt: number | null;
}

export const STORAGE_ENTITIES = [StorageConnection, StorageCredential, StorageRevision, StoragePolicy, MediaObject, StorageOperation];
