import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { createConnection } from "typeorm";
import { DeployControlPlane1793300000000 } from "../1793300000000-DeployControlPlane";
import { ApplicationDisplayNameOverride1798200000000 } from "../1798200000000-ApplicationDisplayNameOverride";

it("adds a nullable display name override and rolls back without changing a registered application", async () => {
    const db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false });
    const runner = db.createQueryRunner();
    try {
        await new DeployControlPlane1793300000000().up(runner);
        await runner.query("INSERT INTO op_deployable_app " +
            "(name, code_source_id, repo_ref, manifest_json, manifest_digest, created_at, updated_at) " +
            "VALUES ('sample', 1, 'git@invalid:org/sample.git', '{\"name\":\"sample\"}', '" + "a".repeat(64) + "', '2026-12-13 00:00:00', '2026-12-13 00:00:00')");
        const migration = new ApplicationDisplayNameOverride1798200000000();
        await migration.up(runner);
        expect(await runner.hasColumn("op_deployable_app", "display_name_override")).toBe(true);
        expect(await runner.query("SELECT name, manifest_digest, display_name_override FROM op_deployable_app"))
            .toEqual([{ name: "sample", manifest_digest: "a".repeat(64), display_name_override: null }]);
        await runner.query("UPDATE op_deployable_app SET display_name_override = 'Sample App'");
        await migration.down(runner);
        expect(await runner.hasColumn("op_deployable_app", "display_name_override")).toBe(false);
        expect(await runner.query("SELECT name, manifest_digest FROM op_deployable_app"))
            .toEqual([{ name: "sample", manifest_digest: "a".repeat(64) }]);
        await migration.up(runner);
        expect(await runner.query("SELECT display_name_override FROM op_deployable_app")).toEqual([{ display_name_override: null }]);
    } finally {
        await runner.release();
        await db.close();
    }
});
