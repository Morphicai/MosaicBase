import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { DeployControlPlane1793300000000 } from "../1793300000000-DeployControlPlane";
import { DeploymentAttempts1793400000000 } from "../1793400000000-DeploymentAttempts";

describe("DeployControlPlane1793300000000", () => {
    let connection: Connection;

    beforeEach(async () => {
        connection = await createConnection({
            name: `deploy-control-plane-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [],
            synchronize: false,
        });
    });

    afterEach(async () => { await connection?.close(); });

    it("creates the four deploy tables, idempotent and reversible", async () => {
        const runner = connection.createQueryRunner();
        const migration = new DeployControlPlane1793300000000();
        await migration.up(runner);
        // 幂等:重复 up 不报错
        await migration.up(runner);
        const tables = ["op_deploy_code_source", "op_deploy_target", "op_deployable_app", "op_deployment", "op_deploy_integration"];
        for (const table of tables) {
            expect(await runner.hasTable(table)).toBe(true);
        }

        await runner.query(`INSERT INTO op_deploy_code_source (name, kind, config_json) VALUES (?, 'git-url', '{}')`, ["src"]);
        // 代码源名称唯一
        await expect(runner.query(`INSERT INTO op_deploy_code_source (name, kind, config_json) VALUES (?, 'git-url', '{}')`, ["src"])).rejects.toThrow();

        await runner.query(`INSERT INTO op_deploy_target (name, driver_key, base_url, credential_ref) VALUES (?, 'fake', 'fake://t1', 'g1/TOKEN')`, ["t1"]);
        // 目标名称唯一
        await expect(runner.query(`INSERT INTO op_deploy_target (name, driver_key, base_url, credential_ref) VALUES (?, 'fake', 'fake://t2', 'g1/TOKEN')`, ["t1"])).rejects.toThrow();

        await runner.query(`INSERT INTO op_deployable_app (name, code_source_id, repo_ref, manifest_json, manifest_digest) VALUES (?, 1, 'org/repo', '{}', 'd1')`, ["notes"]);
        // 应用名称唯一
        await expect(runner.query(`INSERT INTO op_deployable_app (name, code_source_id, repo_ref, manifest_json, manifest_digest) VALUES (?, 1, 'org/repo2', '{}', 'd2')`, ["notes"])).rejects.toThrow();

        await runner.query(`INSERT INTO op_deployment (app_id, target_id, env_name) VALUES (1, 1, 'prod')`);
        // (app_id, target_id, env_name) 唯一:同一应用同一目标同一环境只有一条投影
        await expect(runner.query(`INSERT INTO op_deployment (app_id, target_id, env_name) VALUES (1, 1, 'prod')`)).rejects.toThrow();
        // 不同环境允许另建投影
        await runner.query(`INSERT INTO op_deployment (app_id, target_id, env_name) VALUES (1, 1, 'staging')`);

        await runner.query(`INSERT INTO op_deploy_integration (app_id, env_name) VALUES (1, 'prod')`);
        expect(await runner.query("SELECT grants_approved, domains_approved FROM op_deploy_integration"))
            .toEqual([{ grants_approved: "[]", domains_approved: "{}" }]);
        // 集成闸粒度 = 应用 × 环境,唯一
        await expect(runner.query(`INSERT INTO op_deploy_integration (app_id, env_name) VALUES (1, 'prod')`)).rejects.toThrow();
        await runner.query(`INSERT INTO op_deploy_integration (app_id, env_name) VALUES (1, 'staging')`);

        await migration.down(runner);
        for (const table of tables) {
            expect(await runner.hasTable(table)).toBe(false);
        }
        await migration.up(runner);
        expect(await runner.hasTable("op_deployment")).toBe(true);
        await runner.release();
    });

    it("preserves legacy projections and serializes active attempts across targets", async () => {
        const runner = connection.createQueryRunner();
        await new DeployControlPlane1793300000000().up(runner);
        await runner.query("INSERT INTO op_deployment (app_id, target_id, env_name, state) VALUES (1, 1, 'prod', 'healthy')");
        const migration = new DeploymentAttempts1793400000000();
        await migration.up(runner);
        await migration.up(runner);
        expect(await runner.query("SELECT attempt_phase, state, manifest_digest FROM op_deployment"))
            .toEqual([{ attempt_phase: "legacy", state: "healthy", manifest_digest: null }]);
        await runner.query("INSERT INTO op_deployment (app_id, target_id, env_name, attempt_phase, active_key) VALUES (1, 1, 'prod', 'queued', '1:prod')");
        await expect(runner.query("INSERT INTO op_deployment (app_id, target_id, env_name, attempt_phase, active_key) VALUES (1, 2, 'prod', 'queued', '1:prod')")).rejects.toThrow();
        await runner.query("UPDATE op_deployment SET active_key = NULL WHERE active_key = '1:prod'");
        await runner.query("INSERT INTO op_deployment (app_id, target_id, env_name, attempt_phase, active_key) VALUES (1, 1, 'prod', 'queued', '1:prod')");
        await expect(migration.down(runner)).rejects.toThrow("after recording new deployments");
        await runner.release();
    });
});
