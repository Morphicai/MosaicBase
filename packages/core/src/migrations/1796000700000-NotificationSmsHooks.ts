import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";
import { insertIgnore } from "./schema/portable-data";

const sceneKey = "supabase-sms-verification";
const tables: PortableTableDefinition[] = [
    {
        name: "op_msg_hook",
        columns: [
            { name: "id", type: "varchar", length: "36", isPrimary: true },
            { name: "name", type: "varchar", length: "100" },
            { name: "project_label", type: "varchar", length: "100" },
            { name: "scene_key", type: "varchar", length: "64" },
            { name: "enabled", type: "boolean", default: false },
            { name: "legacy_login", type: "boolean", default: false },
            { name: "secret_ref", type: "varchar", length: "128", isNullable: true },
            { name: "revision", type: "int" },
            { name: "last_verified_at_ms", type: "bigint", isNullable: true },
            { name: "last_result", type: "varchar", length: "20", isNullable: true },
        ],
        foreignKeys: [{
            name: "fk_msg_hook_scene", columnNames: ["scene_key"], referencedTableName: "op_msg_scene",
            referencedColumnNames: ["scene_key"],
        }],
    },
    {
        name: "op_msg_hook_signing_owner",
        columns: [
            { name: "digest", type: "varchar", length: "64", isPrimary: true },
            { name: "hook_id", type: "varchar", length: "36" },
        ],
        foreignKeys: [{
            name: "fk_msg_hook_key_owner", columnNames: ["hook_id"], referencedTableName: "op_msg_hook",
            referencedColumnNames: ["id"],
        }],
        indices: [{ name: "idx_msg_hook_key_owner", columnNames: ["hook_id"] }],
    },
];

export class NotificationSmsHooks1796000700000 implements MigrationInterface {
    name = "NotificationSmsHooks1796000700000";

    async up(runner: QueryRunner) {
        await createPortableTables(runner, tables, { Table, TableForeignKey, TableIndex });
        await insertIgnore(runner, "op_msg_scene", {
            scene_key: sceneKey, name: "Supabase SMS verification", channel: "sms", purpose: "authentication",
            default_locale: "en-US", built_in: runner.connection.options.type === "postgres" ? "true" : true,
            auth_slot: "verification-code",
        });
        await insertIgnore(runner, "op_msg_template_revision", {
            id: `${sceneKey}:1`, template_key: sceneKey, revision: 1, variants_json: JSON.stringify({
                "en-US": { subject: "", body: "Your verification code follows. Never share it." },
                "zh-CN": { subject: "", body: "以下是你的验证码，请勿向他人透露。" },
            }),
        });
    }

    async down(runner: QueryRunner) {
        await dropPortableTables(runner, tables);
        await runner.manager.createQueryBuilder().delete().from("op_msg_template_revision").where("template_key = :sceneKey", { sceneKey }).execute();
        await runner.manager.createQueryBuilder().delete().from("op_msg_scene").where("scene_key = :sceneKey", { sceneKey }).execute();
    }
}
