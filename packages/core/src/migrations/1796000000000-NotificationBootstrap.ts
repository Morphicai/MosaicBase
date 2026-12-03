import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import type { TableColumnOptions } from "typeorm/schema-builder/options/TableColumnOptions";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";
import { insertIgnore } from "./schema/portable-data";

const SCENE = "op_msg_scene";
const TEMPLATE = "op_msg_template_revision";
const varchar = (name: string, length: number, isNullable = false): TableColumnOptions =>
    ({ name, type: "varchar", length: String(length), isNullable });

// Keep the versioned schema and seed copy independent of live Entity metadata.
const TABLES: PortableTableDefinition[] = [
    {
        name: SCENE,
        columns: [
            { ...varchar("scene_key", 64), isPrimary: true },
            varchar("name", 100), varchar("channel", 12), varchar("purpose", 24), varchar("default_locale", 63),
            { name: "built_in", type: "boolean", default: false },
            { name: "enabled", type: "boolean", default: false },
            varchar("auth_slot", 24, true),
        ],
    },
    {
        name: TEMPLATE,
        columns: [
            { ...varchar("id", 64), isPrimary: true }, varchar("template_key", 64),
            { name: "revision", type: "int" }, { name: "variants_json", type: "text" },
        ],
        indices: [{ name: "uq_msg_template_version", columnNames: ["template_key", "revision"], isUnique: true }],
    },
];

const INVITATION_SCENES = [
    {
        key: "admin-invitation",
        name: "Administrator invitation",
        slot: "invitation-link",
        variants: {
            "en-US": { subject: "Your admin console invitation", body: "You have been invited to the admin console. Use the invitation link to accept." },
            "zh-CN": { subject: "管理后台邀请", body: "你已受邀加入管理后台。请使用下方邀请链接完成接受。" },
        },
    },
    {
        key: "admin-invitation-verification",
        name: "Administrator invitation email verification",
        slot: "verification-code",
        variants: {
            "en-US": { subject: "Verify your email address", body: "Enter the verification code below to continue accepting your invitation." },
            "zh-CN": { subject: "验证受邀邮箱", body: "请输入下方验证码，继续接受邀请。" },
        },
    },
];

export class NotificationBootstrap1796000000000 implements MigrationInterface {
    name = "NotificationBootstrap1796000000000";

    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, TABLES, { Table, TableIndex, TableForeignKey });
        // Omitting enabled uses the disabled default. PostgreSQL accepts the text
        // boolean parameter; portable-data maps native booleans to integers.
        const postgres = runner.connection.options.type === "postgres";
        for (const scene of INVITATION_SCENES) {
            await insertIgnore(runner, SCENE, {
                scene_key: scene.key, name: scene.name, channel: "email", purpose: "authentication",
                default_locale: "en-US", built_in: postgres ? "true" : true, auth_slot: scene.slot,
            });
            await insertIgnore(runner, TEMPLATE, {
                id: `${scene.key}:1`, template_key: scene.key, revision: 1, variants_json: JSON.stringify(scene.variants),
            });
        }
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableTables(runner, TABLES);
    }
}
