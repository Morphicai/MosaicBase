import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { createConnection } from "typeorm";
import { ApplicationLifecycleMcp1797200000000 } from "../1797200000000-ApplicationLifecycleMcp";
import { DeployControlPlane1793300000000 } from "../1793300000000-DeployControlPlane";
import { DeploymentAttempts1793400000000 } from "../1793400000000-DeploymentAttempts";

it("adds per-user command recovery without changing legacy rows or null-command semantics", async () => {
    const db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false });
    const runner = db.createQueryRunner();
    try {
        expect(process.env.DB_SYNCHRONIZE).not.toBe("true");
        await new DeployControlPlane1793300000000().up(runner);
        await new DeploymentAttempts1793400000000().up(runner);
        await runner.query("INSERT INTO op_deployment (app_id, target_id, env_name, state, started_by) VALUES (1, 1, 'prod', 'healthy', 'user-1')");
        const migration = new ApplicationLifecycleMcp1797200000000();
        await migration.up(runner);
        await migration.up(runner);
        expect(await runner.query("SELECT state, client_command_id, command_fingerprint FROM op_deployment"))
            .toEqual([{ state: "healthy", client_command_id: null, command_fingerprint: null }]);

        await runner.query("INSERT INTO op_deployment (app_id, target_id, env_name, started_by) VALUES (1, 2, 'prod', 'user-1')");
        await runner.query("INSERT INTO op_deployment (app_id, target_id, env_name, started_by) VALUES (1, 3, 'prod', 'user-1')");
        const commandId = randomUUID();
        await runner.query("INSERT INTO op_deployment (app_id, target_id, env_name, started_by, client_command_id, command_fingerprint) VALUES (1, 4, 'prod', 'user-1', ?, ?)", [commandId, "a".repeat(64)]);
        await expect(runner.query("INSERT INTO op_deployment (app_id, target_id, env_name, started_by, client_command_id, command_fingerprint) VALUES (1, 5, 'prod', 'user-1', ?, ?)", [commandId, "a".repeat(64)])).rejects.toThrow();
        await runner.query("INSERT INTO op_deployment (app_id, target_id, env_name, started_by, client_command_id, command_fingerprint) VALUES (1, 6, 'prod', 'user-2', ?, ?)", [commandId, "b".repeat(64)]);

        await runner.query("DELETE FROM op_deployment WHERE client_command_id IS NOT NULL");
        await migration.down(runner);
        await migration.down(runner);
        expect(await runner.hasColumn("op_deployment", "client_command_id")).toBe(false);
        expect(await runner.hasColumn("op_deployment", "command_fingerprint")).toBe(false);
        expect(await runner.query("SELECT state FROM op_deployment WHERE deployment_id = 1")).toEqual([{ state: "healthy" }]);
    } finally {
        await runner.release();
        await db.close();
    }
});
