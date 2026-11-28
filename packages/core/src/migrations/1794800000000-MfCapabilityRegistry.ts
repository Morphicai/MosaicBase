import { MigrationInterface, QueryRunner, Table, TableColumnOptions, TableIndex } from "typeorm";

const key = (name: string, length: number, isPrimary = false): TableColumnOptions =>
    ({ name, type: "varchar", length: String(length), isPrimary });
const int = (name: string, isPrimary = false): TableColumnOptions => ({ name, type: "int", isPrimary });
const json = (name: string, isNullable = false): TableColumnOptions => ({ name, type: "text", isNullable });
const schema: [string, TableColumnOptions[]][] = [
    ["op_sys_mf_producer", [key("key", 100, true), key("owner", 80), { name: "official", type: "boolean" }]],
    ["op_sys_mf_capability", [key("key", 150, true), key("producer", 100), json("contract", true)]],
    ["op_sys_mf_release", [key("producer", 100, true), key("version", 100, true), key("fingerprint", 64), json("declaration"), json("approval", true), { name: "published", type: "boolean", default: false }]],
    ["op_sys_mf_head", [int("id", true), int("revision")]],
    ["op_sys_mf_snapshot", [int("revision", true), json("selected"), json("event")]],
    ["op_sys_mf_published_asset", [key("target", 8, true), key("digest", 64, true), key("producer", 100), json("capabilities")]],
    ["op_sys_mf_identity", [int("serviceId", true), { ...key("publisherKey", 50), isNullable: true }, { ...key("hash", 64), isNullable: true }, json("nodeCapabilities"), { name: "canPublish", type: "boolean", default: false }]],
];

export class MfCapabilityRegistry1794800000000 implements MigrationInterface {
    name = "MfCapabilityRegistry1794800000000";

    async up(runner: QueryRunner): Promise<void> {
        for (const [name, columns] of schema) await runner.createTable(new Table({ name, columns }));
        await runner.createIndex("op_sys_mf_capability", new TableIndex({ name: "ix_mf_capability_producer", columnNames: ["producer"] }));
        await runner.createIndex("op_sys_mf_identity", new TableIndex({ name: "uq_mf_publisher_key", columnNames: ["publisherKey"], isUnique: true }));
        await runner.createIndex("op_sys_mf_identity", new TableIndex({ name: "uq_mf_credential", columnNames: ["hash"], isUnique: true }));
        await runner.manager.createQueryBuilder().insert().into("op_sys_mf_head").values({ id: 1, revision: 0 }).execute();
    }

    async down(runner: QueryRunner): Promise<void> {
        for (const [name] of [...schema].reverse()) await runner.dropTable(name);
    }
}
