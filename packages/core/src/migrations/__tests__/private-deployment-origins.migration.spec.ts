import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { createConnection } from "typeorm";
import { DeployControlPlane1793300000000 } from "../1793300000000-DeployControlPlane";
import { PrivateDeploymentOrigins1798000000000 } from "../1798000000000-PrivateDeploymentOrigins";

it("adds nullable origin metadata and rolls back without changing a legacy deployment", async () => {
    const db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false });
    const runner = db.createQueryRunner();
    try {
        await new DeployControlPlane1793300000000().up(runner);
        await runner.query("INSERT INTO op_deployment (app_id, target_id, env_name, state, resolved_url) VALUES (1, 1, 'prod', 'healthy', 'https://legacy.test')");
        const migration = new PrivateDeploymentOrigins1798000000000();
        await migration.up(runner);
        expect(await runner.hasColumn("op_deploy_target", "private_origins_json")).toBe(true);
        expect(await runner.hasColumn("op_deployable_app", "private_origin_bindings_json")).toBe(true);
        expect(await runner.query("SELECT state, resolved_url, private_origin_url FROM op_deployment"))
            .toEqual([{ state: "healthy", resolved_url: "https://legacy.test", private_origin_url: null }]);
        await migration.down(runner);
        expect(await runner.hasColumn("op_deployment", "private_origin_url")).toBe(false);
        expect(await runner.query("SELECT state, resolved_url FROM op_deployment"))
            .toEqual([{ state: "healthy", resolved_url: "https://legacy.test" }]);
        await migration.up(runner);
        expect(await runner.hasColumn("op_deployment", "private_origin_url")).toBe(true);
    } finally {
        await runner.release();
        await db.close();
    }
});
