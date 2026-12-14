import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import type { TableColumnOptions } from "typeorm/schema-builder/options/TableColumnOptions";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const varchar = (name: string, length: number, nullable = false): TableColumnOptions =>
    ({ name, type: "varchar", length: String(length), isNullable: nullable });
const date = (name: string, nullable = false): TableColumnOptions => ({ name, type: "datetime", isNullable: nullable });
const json = (name: string, nullable = false): TableColumnOptions => ({ name, type: "text", isNullable: nullable });
const record = (): TableColumnOptions[] => [
    { ...varchar("id", 36), isPrimary: true },
    { ...date("created_at"), default: "CURRENT_TIMESTAMP(6)" },
    { ...date("updated_at"), default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
];
const index = (name: string, columnNames: string[], isUnique = false) => ({ name, columnNames, isUnique });

const ONBOARDING_TABLES: PortableTableDefinition[] = [
    {
        name: "op_onboarding_flow",
        columns: [...record(), varchar("resource_type", 16), varchar("provider_kind", 16, true), varchar("driver_key", 64, true),
            varchar("strategy", 32), varchar("instance_id", 36), varchar("catalog_revision", 64),
            { name: "flow_version", type: "int" }, { name: "revision", type: "int" }, varchar("state", 40), varchar("resume_state", 40, true),
            varchar("failure_code", 64, true), { name: "retryable", type: "boolean", default: false }, json("options_json"),
            json("context_json", true), json("descriptor_snapshot_json"), json("remote_identity_json", true), json("capabilities_json", true), varchar("created_by", 64),
            varchar("client_id", 256), varchar("connection_id", 36, true), varchar("target_id", 36, true), date("target_finalized_at", true),
            date("target_probed_at", true), varchar("unconfirmed_action", 40, true), date("expires_at")],
        indices: [index("idx_onboarding_actor_client", ["created_by", "client_id"]),
            index("uq_onboarding_repository_connection", ["connection_id"], true), index("uq_onboarding_target", ["target_id"], true)],
    },
    {
        name: "op_onboarding_command",
        columns: [...record(), varchar("actor_id", 64), varchar("client_id", 256), varchar("command_scope", 36), varchar("command_id", 36),
            varchar("flow_id", 36, true), varchar("command_type", 16), varchar("fingerprint", 64), varchar("state", 16),
            json("result_json", true), varchar("failure_code", 64, true), date("completed_at", true)],
        indices: [index("uq_onboarding_command", ["actor_id", "client_id", "command_scope", "command_id"], true),
            index("idx_onboarding_command_flow", ["flow_id"])],
    },
    {
        name: "op_onboarding_secret_enrollment",
        columns: [...record(), varchar("flow_id", 36), varchar("kind", 32), varchar("secret_ref", 128), varchar("state", 16), date("stored_at")],
        indices: [index("uq_onboarding_secret_kind", ["flow_id", "kind"], true)],
    },
    {
        name: "op_onboarding_callback_ticket",
        columns: [...record(), varchar("flow_id", 36), varchar("action", 40), varchar("actor_id", 64), varchar("strategy", 32),
            varchar("instance_id", 36), varchar("token_hash", 64), varchar("fingerprint", 64), varchar("state", 16), json("result_json", true),
            date("expires_at"), date("consumed_at", true)],
        indices: [index("uq_onboarding_callback_hash", ["token_hash"], true), index("idx_onboarding_callback_flow", ["flow_id", "action"])],
    },
    {
        name: "op_onboarding_rate_limit_bucket",
        columns: [{ ...varchar("key_hash", 64), isPrimary: true }, date("window_started_at"), { name: "count", type: "int" }, date("expires_at")],
    },
    {
        name: "op_onboarding_bind_receipt",
        columns: [...record(), varchar("actor_id", 64), varchar("client_id", 256), varchar("command_id", 36), varchar("connection_id", 36),
            varchar("remote_id", 64), varchar("expected_namespace_id", 64), varchar("instance_key", 64), varchar("repository_id", 36, true),
            varchar("fingerprint", 64), varchar("state", 16), varchar("failure_code", 64, true)],
        indices: [index("uq_onboarding_bind_actor_command", ["actor_id", "client_id", "command_id"], true),
            index("uq_onboarding_bind_remote", ["instance_key", "remote_id"], true)],
    },
];

export class RepositoryProviderOnboardingMcp1797300000000 implements MigrationInterface {
    name = "RepositoryProviderOnboardingMcp1797300000000";
    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, ONBOARDING_TABLES, { Table, TableIndex, TableForeignKey });
    }
    async down(runner: QueryRunner): Promise<void> {
        await dropPortableTables(runner, ONBOARDING_TABLES);
    }
}
