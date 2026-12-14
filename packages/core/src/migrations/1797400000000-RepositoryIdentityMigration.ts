import { randomUUID } from "node:crypto";
import { MigrationInterface, QueryRunner, Table, TableColumn, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";
import { addPortableColumn, dropPortableColumn, selectAll, updateBy } from "./schema/portable-data";
import {
    RepositoryIdentityReverifier, reverifyConnectionIdentity, VerifiedConnectionIdentity,
} from "./schema/repository-identity-reverify";

const CONNECTION = "op_repo_connection";
const REPOSITORY = "op_managed_repository";
const RECONCILIATION = "op_repo_identity_reconciliation";
const INSTANCE_INDEX = "uq_repo_connection_instance";
const TABLES: PortableTableDefinition[] = [{
    name: RECONCILIATION,
    columns: [
        { name: "id", type: "varchar", length: "36", isPrimary: true },
        { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
        { name: "resource_type", type: "varchar", length: "16" }, { name: "resource_id", type: "varchar", length: "36" },
        { name: "code", type: "varchar", length: "64" }, { name: "state", type: "varchar", length: "16", default: "'open'" },
    ],
}];

export class RepositoryIdentityMigration1797400000000 implements MigrationInterface {
    name = "RepositoryIdentityMigration1797400000000";
    // A failed reverify must retain its governed reconciliation row. TypeORM's
    // default migration transaction would roll that row back with the failure.
    transaction = false;
    constructor(private readonly reverify: RepositoryIdentityReverifier = (runner, connection, repositories) =>
        reverifyConnectionIdentity(runner, connection, repositories)) {}

    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, TABLES, { Table, TableIndex, TableForeignKey });
        const connectionTable = await runner.getTable(CONNECTION);
        if (!connectionTable || !await runner.hasTable(REPOSITORY)) throw new Error("Repository access migrations must run first");
        if (connectionTable.indices.some(row => row.name === INSTANCE_INDEX)) return;

        const connections = await selectAll(runner, CONNECTION);
        const repositories = await selectAll(runner, REPOSITORY);
        const plans: VerifiedConnectionIdentity[] = [];
        for (const connection of connections) {
            try {
                const plan = await this.reverify(runner, connection, repositories.filter(row => row.connection_id === connection.id));
                if (plan.connectionId !== connection.id || !/^[a-f0-9]{64}$/.test(plan.instanceKey)) throw new Error("REPO_INSTANCE_REVERIFY_FAILED");
                plans.push(plan);
            } catch {
                await this.reconcile(runner, "connection", connection.id, "REPO_CONNECTION_REVERIFY_FAILED");
                throw new Error(`REPO_CONNECTION_REVERIFY_FAILED:${connection.id}`);
            }
        }
        const instanceKeys = new Map<string, string>();
        for (const plan of plans) {
            const previous = instanceKeys.get(plan.instanceKey);
            if (previous && previous !== plan.connectionId) {
                await this.reconcile(runner, "connection", previous, "REPO_INSTANCE_IDENTITY_CONFLICT");
                await this.reconcile(runner, "connection", plan.connectionId, "REPO_INSTANCE_IDENTITY_CONFLICT");
                throw new Error("REPO_INSTANCE_IDENTITY_CONFLICT");
            }
            instanceKeys.set(plan.instanceKey, plan.connectionId);
        }
        const repositoryKeys = new Set<string>();
        for (const plan of plans) for (const repository of plan.repositories) {
            const key = `${plan.instanceKey}:${repository.remote.id}`;
            if (repositoryKeys.has(key)) {
                await this.reconcile(runner, "repository", repository.managedRepositoryId, "REPO_REMOTE_IDENTITY_CONFLICT");
                throw new Error("REPO_REMOTE_IDENTITY_CONFLICT");
            }
            repositoryKeys.add(key);
        }

        for (const [table, column] of [
            [CONNECTION, new TableColumn({ name: "instance_id", type: "varchar", length: "36", isNullable: true })],
            [REPOSITORY, new TableColumn({ name: "namespace_kind", type: "varchar", length: "32", isNullable: true })],
            [REPOSITORY, new TableColumn({ name: "namespace_parent_id", type: "varchar", length: "64", isNullable: true })],
            [REPOSITORY, new TableColumn({ name: "namespace_depth", type: "int", isNullable: true })],
        ] as const) await addPortableColumn(runner, table, column);

        for (const plan of plans) {
            const instanceId = randomUUID();
            const namespaces = plan.namespaces.map(namespace => ({ ...namespace, instanceId }));
            await updateBy(runner, CONNECTION, "id", plan.connectionId, {
                instance_id: instanceId, instance_key: plan.instanceKey, identity_id: plan.identityId, identity_name: plan.identityName,
                namespaces_json: JSON.stringify(namespaces), last_checked_at: new Date(), last_check_code: "IDENTITY_VERIFIED",
            });
            for (const verified of plan.repositories) {
                const remote = verified.remote;
                const namespace = namespaces.find(item => item.id === remote.namespace.id);
                if (!namespace || remote.namespace.kind !== namespace.kind || remote.namespace.parentId !== namespace.parentId ||
                    remote.namespace.depth !== namespace.depth) throw new Error("REPO_REPOSITORY_REVERIFY_FAILED");
                await updateBy(runner, REPOSITORY, "id", verified.managedRepositoryId, {
                    instance_key: plan.instanceKey, namespace_id: namespace.id, namespace_path: namespace.path,
                    namespace_kind: namespace.kind, namespace_parent_id: namespace.parentId, namespace_depth: namespace.depth,
                    name: remote.name, path: remote.path, description: remote.description, visibility: remote.visibility,
                    ssh_url: remote.sshUrl, web_url: remote.webUrl, default_branch: remote.defaultBranch, archived: remote.archived,
                    last_checked_at: new Date(),
                });
            }
        }
        const missing = await runner.query(`SELECT id FROM ${CONNECTION} WHERE instance_id IS NULL UNION ALL SELECT id FROM ${REPOSITORY} WHERE namespace_kind IS NULL OR namespace_depth IS NULL`);
        if (missing.length) throw new Error("REPO_IDENTITY_BACKFILL_INCOMPLETE");
        const updated = await runner.getTable(CONNECTION);
        if (!updated?.indices.some(row => row.name === INSTANCE_INDEX))
            await runner.createIndex(CONNECTION, new TableIndex({ name: INSTANCE_INDEX, columnNames: ["provider", "instance_key"], isUnique: true }));
    }

    async down(runner: QueryRunner): Promise<void> {
        const table = await runner.getTable(CONNECTION);
        if (table?.indices.some(row => row.name === INSTANCE_INDEX)) await runner.dropIndex(CONNECTION, INSTANCE_INDEX);
        for (const column of ["namespace_depth", "namespace_parent_id", "namespace_kind"]) await dropPortableColumn(runner, REPOSITORY, column);
        await dropPortableColumn(runner, CONNECTION, "instance_id");
        await dropPortableTables(runner, TABLES);
    }

    private async reconcile(runner: QueryRunner, resourceType: "connection" | "repository", resourceId: string, code: string): Promise<void> {
        await runner.query(`INSERT INTO ${RECONCILIATION} (id, resource_type, resource_id, code, state) VALUES (${placeholder(runner, 1)}, ${placeholder(runner, 2)}, ${placeholder(runner, 3)}, ${placeholder(runner, 4)}, 'open')`,
            [randomUUID(), resourceType, resourceId, code]);
    }
}
function placeholder(runner: QueryRunner, index: number): string { return runner.connection.options.type === "postgres" ? `$${index}` : "?"; }
