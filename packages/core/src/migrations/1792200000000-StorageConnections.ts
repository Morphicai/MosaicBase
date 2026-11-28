import { MigrationInterface, QueryRunner, Table, TableColumn, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";
import { addPortableColumn } from "./schema/portable-data";

// Frozen migration snapshot. Deliberately does not import runtime entities or read environment/data files.
const varchar = (name: string, length: number, nullable = false) => ({ name, type: "varchar", length: String(length), isNullable: nullable });
const primary = (name: string, length = 36) => ({ ...varchar(name, length), isPrimary: true });
const number = (name: string, nullable = false) => ({ name, type: "bigint", isNullable: nullable });
const json = (name: string) => ({ name, type: "text" });
const foreign = (name: string, column: string, table: string, target: string) => ({ name, columnNames: [column], referencedTableName: table, referencedColumnNames: [target], onDelete: "RESTRICT", onUpdate: "RESTRICT" });
const definitions: PortableTableDefinition[] = [
    { name: "op_storage_connection", columns: [primary("storageId"), varchar("key", 64), varchar("name", 100), varchar("provider", 20), varchar("state", 16), json("locator"), varchar("activeRevisionId", 36, true), { name: "rowRevision", type: "int", default: 0 }, { ...varchar("health", 20), default: "'unknown'" }, number("healthCheckedAt", true)],
        indices: [ { name: "uq_storage_connection_key", columnNames: ["key"], isUnique: true }, { name: "idx_storage_connection_state", columnNames: ["state"] }, { name: "idx_storage_connection_active", columnNames: ["activeRevisionId"] } ],
        foreignKeys: [{ name: "fk_storage_active_revision", columnNames: ["activeRevisionId", "storageId"], referencedTableName: "op_storage_revision", referencedColumnNames: ["revisionId", "storageId"], onDelete: "RESTRICT", onUpdate: "RESTRICT" }] },
    { name: "op_storage_credential", columns: [primary("credentialRef"), varchar("storageId", 36), json("ciphertext"), varchar("iv", 24), varchar("tag", 24), { name: "keyVersion", type: "int", default: 1 }], indices: [{ name: "idx_storage_credential_connection", columnNames: ["storageId"] }], foreignKeys: [foreign("fk_storage_credential_connection", "storageId", "op_storage_connection", "storageId")] },
    { name: "op_storage_revision", columns: [primary("revisionId"), varchar("storageId", 36), json("runtimeOptions"), varchar("credentialRef", 36, true), { ...varchar("validation", 16), default: "'untested'" }, varchar("validationFingerprint", 64, true), number("validatedAt", true), varchar("createdBy", 36)],
        indices: [{ name: "idx_storage_revision_connection", columnNames: ["storageId"] }, { name: "idx_storage_revision_credential", columnNames: ["credentialRef"] }, { name: "uq_storage_revision_owner", columnNames: ["revisionId", "storageId"], isUnique: true }],
        foreignKeys: [foreign("fk_storage_revision_connection", "storageId", "op_storage_connection", "storageId"), foreign("fk_storage_revision_credential", "credentialRef", "op_storage_credential", "credentialRef")] },
    { name: "op_storage_policy", columns: [primary("id", 16), { name: "configRevision", type: "int", default: 0 }, varchar("writeGate", 36), varchar("defaultStorageId", 36, true), json("rules")], indices: [{ name: "idx_storage_policy_default", columnNames: ["defaultStorageId"] }], foreignKeys: [foreign("fk_storage_policy_default", "defaultStorageId", "op_storage_connection", "storageId")] },
    { name: "op_media_object", columns: [primary("objectId"), number("fileId"), varchar("variant", 16), varchar("fileKey", 1024), varchar("lookupDigest", 64), varchar("objectKey", 1024), varchar("locationKind", 16), varchar("contentType", 100), number("size"), varchar("checksum", 64)],
        indices: [{ name: "uq_media_object_variant", columnNames: ["fileId", "variant"], isUnique: true }, { name: "uq_media_object_digest", columnNames: ["lookupDigest"], isUnique: true }], foreignKeys: [foreign("fk_media_object_file", "fileId", "op_sys_oss", "id")] },
    { name: "op_storage_operation", columns: [primary("operationId"), varchar("kind", 16), varchar("actorScope", 180), varchar("clientOperationId", 36), varchar("fingerprint", 64), varchar("storageId", 36), varchar("revisionId", 36), number("fileId", true), json("objects"), varchar("status", 20), varchar("leaseToken", 36, true), number("leaseUntil", true), number("nextAttemptAt"), { name: "attempts", type: "int", default: 0 }, varchar("errorCode", 64, true), number("createdAt")],
        indices: [{ name: "uq_storage_operation_client", columnNames: ["actorScope", "clientOperationId"], isUnique: true }, { name: "idx_storage_operation_connection", columnNames: ["storageId"] }, { name: "idx_storage_operation_revision", columnNames: ["revisionId"] }, { name: "idx_storage_operation_file", columnNames: ["fileId"] }, { name: "idx_storage_operation_recovery", columnNames: ["status", "nextAttemptAt"] }],
        foreignKeys: [foreign("fk_storage_operation_connection", "storageId", "op_storage_connection", "storageId"), foreign("fk_storage_operation_revision", "revisionId", "op_storage_revision", "revisionId"), foreign("fk_storage_operation_file", "fileId", "op_sys_oss", "id")] },
];

export class StorageConnections1792200000000 implements MigrationInterface {
    name = "StorageConnections1792200000000";
    async up(runner: QueryRunner): Promise<void> {
        // MySQL requires the composite referenced index before creating the circular active FK.
        await createPortableTables(runner, definitions.map(definition => ({ ...definition, foreignKeys: [] })), { Table, TableIndex, TableForeignKey });
        await createPortableTables(runner, definitions, { Table, TableIndex, TableForeignKey });
        for (const column of [varchar("storage_id", 36, true), { ...varchar("status", 16), default: "'unbound'" }, varchar("owner_kind", 16, true), varchar("owner_realm", 64, true)]) {
            await addPortableColumn(runner, "op_sys_oss", new TableColumn(column));
        }
        const table = await runner.getTable("op_sys_oss");
        for (const index of [{ name: "idx_oss_storage_status", columnNames: ["storage_id", "status"] }, { name: "idx_oss_owner", columnNames: ["owner_kind", "owner_realm", "user_id"] }]) {
            if (!table.indices.some(item => item.name === index.name)) await runner.createIndex(table.name, new TableIndex(index));
        }
        if (!table.foreignKeys.some(item => item.name === "fk_oss_storage_connection")) await runner.createForeignKey(table.name, new TableForeignKey(foreign("fk_oss_storage_connection", "storage_id", "op_storage_connection", "storageId")));
    }
    async down(): Promise<void> { throw new Error("Storage ownership and operation history require an explicit forward migration"); }
}
