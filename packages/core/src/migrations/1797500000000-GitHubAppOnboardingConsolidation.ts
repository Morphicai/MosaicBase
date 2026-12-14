import { createHash, randomUUID } from "node:crypto";
import { DefaultNamingStrategy, MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";
import { selectAll } from "./schema/portable-data";

const OLD = "op_repo_github_app";
const DETAIL = "op_repo_github_app_detail";
const FLOW = "op_onboarding_flow";
const TICKET = "op_onboarding_callback_ticket";
const ENROLLMENT = "op_onboarding_secret_enrollment";
const varchar = (name: string, length: number, nullable = false) => ({ name, type: "varchar", length: String(length), isNullable: nullable });
const date = (name: string, nullable = false) => ({ name, type: "datetime", isNullable: nullable });
const record = () => [
    { ...varchar("id", 36), isPrimary: true }, { ...date("created_at"), default: "CURRENT_TIMESTAMP(6)" },
    { ...date("updated_at"), default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
];
const DETAIL_TABLE: PortableTableDefinition = {
    name: DETAIL,
    columns: [...record(), varchar("app_id", 32, true), varchar("app_slug", 128, true), varchar("client_id", 128, true),
        varchar("private_key_ref", 128, true), varchar("webhook_secret_ref", 128, true), varchar("client_secret_ref", 128, true),
        varchar("installation_id", 32, true), varchar("connection_id", 36, true), date("converted_at", true), date("installed_at", true)],
    indices: [
        { name: "uq_repo_github_detail_installation", columnNames: ["installation_id"], isUnique: true },
        { name: "uq_repo_github_detail_connection", columnNames: ["connection_id"], isUnique: true },
    ],
    foreignKeys: [{
        name: new DefaultNamingStrategy().foreignKeyName(DETAIL, ["connection_id"], "op_repo_connection", ["id"]),
        columnNames: ["connection_id"], referencedTableName: "op_repo_connection", referencedColumnNames: ["id"], onDelete: "RESTRICT",
    }],
};
const OLD_TABLE: PortableTableDefinition = {
    name: OLD,
    columns: [...record(), varchar("name", 64), varchar("organization", 255), varchar("public_api_url", 1024), varchar("admin_origin", 512),
        { name: "operators_json", type: "text" }, { name: "webhook_enabled", type: "boolean" }, varchar("webhook_url", 1024),
        varchar("create_state_hash", 64), varchar("setup_state_hash", 64), varchar("state", 24), varchar("app_id", 32, true),
        varchar("app_slug", 128, true), varchar("client_id", 128, true), varchar("private_key_ref", 128, true),
        varchar("webhook_secret_ref", 128, true), varchar("client_secret_ref", 128, true), varchar("installation_id", 32, true),
        varchar("connection_id", 36, true), varchar("last_error", 64, true), date("expires_at"), date("converted_at", true),
        date("installed_at", true), varchar("created_by", 64)],
    indices: [
        { name: "uq_repo_github_create_state", columnNames: ["create_state_hash"], isUnique: true },
        { name: "uq_repo_github_setup_state", columnNames: ["setup_state_hash"], isUnique: true },
        { name: "uq_repo_github_installation", columnNames: ["installation_id"], isUnique: true },
        { name: "uq_repo_github_connection", columnNames: ["connection_id"], isUnique: true },
    ],
    foreignKeys: [{
        name: new DefaultNamingStrategy().foreignKeyName(OLD, ["connection_id"], "op_repo_connection", ["id"]),
        columnNames: ["connection_id"], referencedTableName: "op_repo_connection", referencedColumnNames: ["id"], onDelete: "RESTRICT",
    }],
};
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export class GitHubAppOnboardingConsolidation1797500000000 implements MigrationInterface {
    name = "GitHubAppOnboardingConsolidation1797500000000";
    async up(runner: QueryRunner): Promise<void> {
        if (!await runner.hasTable(OLD)) {
            if (!await runner.hasTable(DETAIL)) throw new Error("Expected legacy GitHub App table or consolidated detail table");
            return;
        }
        if (!await runner.hasTable(FLOW) || !await runner.hasTable(TICKET) || !await runner.hasTable(ENROLLMENT))
            throw new Error("Onboarding flow migration must run before GitHub App consolidation");
        await createPortableTables(runner, [DETAIL_TABLE], { Table, TableIndex, TableForeignKey });
        const rows = await selectAll(runner, OLD);
        const connections = await selectAll(runner, "op_repo_connection");
        for (const row of rows) {
            const connection = connections.find(item => item.id === row.connection_id);
            const mapped = mapState(row);
            const instanceId = connection?.instance_id ?? randomUUID();
            const options = {
                name: row.name, organization: row.organization, operatorIds: JSON.parse(row.operators_json), webhookEnabled: Boolean(row.webhook_enabled),
            };
            const context = { publicApiUrl: row.public_api_url, adminOrigin: row.admin_origin, webhookUrl: row.webhook_url };
            await insert(runner, FLOW, {
                id: row.id, resource_type: "repository", provider_kind: "github", driver_key: null, strategy: "github-app-manifest",
                instance_id: instanceId, catalog_revision: digest("github-app-manifest-v1"), flow_version: 1, revision: 0,
                state: mapped.state, resume_state: mapped.resumeState, failure_code: mapped.failureCode, retryable: mapped.retryable,
                options_json: JSON.stringify(options), context_json: JSON.stringify(context),
                descriptor_snapshot_json: JSON.stringify({ kind: "github", strategy: "github-app-manifest",
                    schema: "github-app-manifest-v1", flowVersion: 1 }), remote_identity_json: row.app_id ? JSON.stringify({ appId: row.app_id,
                    installationId: row.installation_id }) : null, capabilities_json: row.state === "installed" ? JSON.stringify({ organization: true }) : null,
                created_by: row.created_by, client_id: `admin:${row.created_by}`, connection_id: row.connection_id, target_id: null,
                target_finalized_at: null, target_probed_at: null, unconfirmed_action: mapped.unconfirmedAction, expires_at: row.expires_at,
            });
            await insert(runner, DETAIL, {
                id: row.id, app_id: row.app_id, app_slug: row.app_slug, client_id: row.client_id, private_key_ref: row.private_key_ref,
                webhook_secret_ref: row.webhook_secret_ref, client_secret_ref: row.client_secret_ref, installation_id: row.installation_id,
                connection_id: row.connection_id, converted_at: row.converted_at, installed_at: row.installed_at,
            });
            for (const [kind, ref] of [["private-key", row.private_key_ref], ["client-secret", row.client_secret_ref],
                ["webhook-secret", row.webhook_secret_ref]] as const) if (ref) await insert(runner, ENROLLMENT, {
                id: randomUUID(), flow_id: row.id, kind, secret_ref: ref, state: row.state === "revoked" ? "revoked" : "stored",
                stored_at: row.converted_at ?? row.created_at,
            });
            for (const [action, hash] of [["github-create", row.create_state_hash], ["github-install", row.setup_state_hash]] as const) {
                const terminal = row.state === "installed" || row.state === "revoked";
                await insert(runner, TICKET, {
                    id: randomUUID(), flow_id: row.id, action, actor_id: row.created_by, strategy: "github-app-manifest", instance_id: instanceId,
                    token_hash: hash, fingerprint: digest({ flowId: row.id, action }), state: terminal ? "consumed" : row.state === "expired" ? "expired" : "active",
                    result_json: terminal ? JSON.stringify({ flowId: row.id }) : null, expires_at: row.expires_at,
                    consumed_at: terminal ? row.installed_at ?? row.updated_at : null,
                });
            }
        }
        await runner.dropTable(OLD, true, true, true);
    }

    async down(runner: QueryRunner): Promise<void> {
        if (!await runner.hasTable(DETAIL)) return;
        await createPortableTables(runner, [OLD_TABLE], { Table, TableIndex, TableForeignKey });
        const details = await selectAll(runner, DETAIL);
        const flows = await selectAll(runner, FLOW);
        const tickets = await selectAll(runner, TICKET);
        for (const detail of details) {
            const flow = flows.find(item => item.id === detail.id);
            if (!flow || flow.provider_kind !== "github") throw new Error("GITHUB_APP_FLOW_NOT_FOUND");
            const options = JSON.parse(flow.options_json);
            const context = JSON.parse(flow.context_json);
            const create = tickets.find(item => item.flow_id === flow.id && item.action === "github-create");
            const install = tickets.find(item => item.flow_id === flow.id && item.action === "github-install");
            if (!create || !install) throw new Error("GITHUB_APP_CALLBACK_NOT_FOUND");
            await insert(runner, OLD, {
                id: detail.id, name: options.name, organization: options.organization, public_api_url: context.publicApiUrl,
                admin_origin: context.adminOrigin, operators_json: JSON.stringify(options.operatorIds), webhook_enabled: options.webhookEnabled,
                webhook_url: context.webhookUrl, create_state_hash: create.token_hash, setup_state_hash: install.token_hash,
                state: reverseState(flow), app_id: detail.app_id, app_slug: detail.app_slug, client_id: detail.client_id,
                private_key_ref: detail.private_key_ref, webhook_secret_ref: detail.webhook_secret_ref, client_secret_ref: detail.client_secret_ref,
                installation_id: detail.installation_id, connection_id: detail.connection_id, last_error: flow.failure_code,
                expires_at: flow.expires_at, converted_at: detail.converted_at, installed_at: detail.installed_at, created_by: flow.created_by,
            });
        }
        for (const detail of details) {
            await runner.query(`DELETE FROM ${TICKET} WHERE flow_id = ${placeholder(runner, 1)}`, [detail.id]);
            await runner.query(`DELETE FROM ${ENROLLMENT} WHERE flow_id = ${placeholder(runner, 1)}`, [detail.id]);
            await runner.query(`DELETE FROM ${FLOW} WHERE id = ${placeholder(runner, 1)}`, [detail.id]);
        }
        await dropPortableTables(runner, [DETAIL_TABLE]);
    }
}

function mapState(row: any): { state: string; resumeState: string | null; failureCode: string | null; retryable: boolean; unconfirmedAction: string | null } {
    if (row.state === "creating") return { state: "WAITING_EXTERNAL_AUTHORIZATION", resumeState: null, failureCode: null, retryable: false, unconfirmedAction: null };
    if (row.state === "converting") return { state: "WAITING_EXTERNAL_AUTHORIZATION", resumeState: null, failureCode: "SETUP_OUTCOME_UNCONFIRMED", retryable: true, unconfirmedAction: "credential-stored" };
    if (row.state === "created" || row.state === "installing") return { state: "WAITING_EXTERNAL_AUTHORIZATION", resumeState: null,
        failureCode: row.state === "installing" ? "SETUP_OUTCOME_UNCONFIRMED" : null, retryable: row.state === "installing",
        unconfirmedAction: row.state === "installing" ? "installation-verified" : null };
    if (row.state === "installed") return { state: "READY", resumeState: null, failureCode: null, retryable: false, unconfirmedAction: null };
    if (row.state === "revoked") return { state: "REVOKED", resumeState: "READY", failureCode: "GITHUB_APP_REVOKED", retryable: false, unconfirmedAction: null };
    if (row.state === "expired") return { state: "EXPIRED", resumeState: null, failureCode: "GITHUB_APP_FLOW_EXPIRED", retryable: false, unconfirmedAction: null };
    return { state: "FAILED", resumeState: row.app_id ? "WAITING_EXTERNAL_AUTHORIZATION" : "STARTED", failureCode: "SETUP_OUTCOME_UNCONFIRMED",
        retryable: true, unconfirmedAction: null };
}
function reverseState(flow: any): string {
    if (flow.state === "READY") return "installed";
    if (flow.state === "REVOKED") return "revoked";
    if (flow.state === "EXPIRED") return "expired";
    if (flow.state === "FAILED") return "unconfirmed";
    if (flow.unconfirmed_action === "credential-stored") return "converting";
    if (flow.unconfirmed_action === "installation-verified") return "installing";
    return flow.remote_identity_json ? "created" : "creating";
}
async function insert(runner: QueryRunner, table: string, values: Record<string, unknown>): Promise<void> {
    const columns = Object.keys(values);
    const quoted = columns.map(column => runner.connection.driver.escape(column)).join(", ");
    await runner.query(`INSERT INTO ${table} (${quoted}) VALUES (${columns.map((_, index) => placeholder(runner, index + 1)).join(", ")})`,
        columns.map(column => typeof values[column] === "boolean" && runner.connection.options.type !== "postgres" ? Number(values[column]) : values[column]));
}
function placeholder(runner: QueryRunner, index: number): string { return runner.connection.options.type === "postgres" ? `$${index}` : "?"; }
