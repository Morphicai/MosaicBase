import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";
import { DefaultNamingStrategy } from "typeorm/naming-strategy/DefaultNamingStrategy";
import { addPortableColumn, dropPortableColumn, findByFields, selectAll, updateBy } from "./schema/portable-data";
import { rootOrigin } from "../system/service-ops/service-registration";

const integration = "op_deploy_integration";
const owned = "directory_service_id";
const declaration = "op_sys_application_declaration";
const index = new DefaultNamingStrategy().indexName(integration, [owned]);

export class ApplicationDeliveryDirectory1797900000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, integration, new TableColumn({ name: owned, type: "int", isNullable: true }));
        if (!(await runner.getTable(integration))?.indices.some(item => item.name === index))
            await runner.createIndex(integration, new TableIndex({ name: index, columnNames: [owned], isUnique: true }));
        await addPortableColumn(runner, declaration, new TableColumn({ name: "active_deployment_attempt", type: "varchar", length: "64", isNullable: true }));
        const dateTime = runner.connection.options.type === "postgres" ? "timestamp" : "datetime";
        for (const [table, name] of [[declaration, "runtime_verified_at"], ["op_deployment", "runtime_invalidated_at"], ["op_deploy_target", "runtime_invalidated_at"]])
            await addPortableColumn(runner, table, new TableColumn({ name, type: dateTime, isNullable: true }));
        await adoptLegacyDirectory(runner);
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropIndex(integration, index);
        for (const [table, name] of [[integration, owned], [declaration, "active_deployment_attempt"], [declaration, "runtime_verified_at"],
            ["op_deployment", "runtime_invalidated_at"], ["op_deploy_target", "runtime_invalidated_at"]]) await dropPortableColumn(runner, table, name);
    }
}

async function adoptLegacyDirectory(runner: QueryRunner) {
    for (const gate of await selectAll(runner, integration)) {
        if (gate.directory_service_id != null || gate.deployed_attempt_id == null) continue;
        const app = await findByFields(runner, "op_deployable_app", { app_id: gate.app_id });
        const deployed = await findByFields(runner, "op_deployment", {
            deployment_id: gate.deployed_attempt_id, app_id: gate.app_id, env_name: gate.env_name,
        });
        if (!app || !deployed || deployed.attempt_phase !== "healthy" || deployed.manifest_digest !== gate.deployed_digest || !deployed.resolved_url) continue;
        const service = await findByFields(runner, "op_sys_service_registry", { key: `deploy-${app.name}-${gate.env_name}` });
        if (!service || service.manifest_version !== 2 || service.declaration_owner_id != null) continue;
        const source = await findByFields(runner, declaration, { service_id: service.id, deployment_attempt: String(deployed.deployment_id) });
        const origin = rootOrigin(/^https?:\/\//i.test(deployed.resolved_url) ? deployed.resolved_url : "http://" + deployed.resolved_url);
        if (!source || !origin || source.origin !== origin || await findByFields(runner, integration, { [owned]: service.id })) continue;
        await updateBy(runner, integration, "integration_id", gate.integration_id, { [owned]: service.id });
        // The latest deployment is insufficient evidence of the historical Portal approval or running version.
    }
}
