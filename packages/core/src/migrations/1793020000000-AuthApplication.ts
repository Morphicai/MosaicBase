import { DefaultNamingStrategy, MigrationInterface, QueryRunner, Table, TableColumn, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables } from "@mosaic-base/database-config";
import { addPortableColumn, dropPortableColumn, findBy, insertIgnore, selectAll, updateBy } from "./schema/portable-data";
import { TABLES } from "./schema/1793020000000-AuthApplication.schema";

/**
 * P2/D1/D9：Application 一等公民——建 op_auth_application 并播种内置 client-app/admin-app。
 * Realm（应用内入口）增加标量 application_key 并按 entry_domain 映射内置应用；
 * Connection（方式）不持标量归属——其 entry_domain 存量经发布关系表达：孤儿管理端方式
 * 补一条指向首个管理端 Realm 的停用发布记录，随后两表删 entry_domain 列。
 * 幂等：列存在性判断 + insertIgnore + 发布记录查重 + 映射更新可重放。
 */
export class AuthApplication1793020000000 implements MigrationInterface {
    name = "AuthApplication1793020000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await createPortableTables(queryRunner, TABLES, { Table, TableIndex, TableForeignKey });
        for (const [key, name, sessionIssuerRef, completionPolicyRef] of [
            ["client-app", "站点应用（C 端）", "client-session", "client-jit"],
            ["admin-app", "管理后台", "admin-ticket", "admin-prebind"],
        ] as const) {
            await insertIgnore(queryRunner, "op_auth_application", {
                application_key: key, name, session_issuer_ref: sessionIssuerRef, completion_policy_ref: completionPolicyRef, enabled: 1,
            });
        }

        // Realm：标量归属 + 存量映射
        await addPortableColumn(queryRunner, "op_auth_realm", new TableColumn({
            name: "application_key", type: "varchar", length: "64", isNullable: false, default: "'client-app'",
        }));
        for (const row of await selectAll(queryRunner, "op_auth_realm")) {
            if (row["entry_domain"] === "admin" && row["application_key"] !== "admin-app") {
                await updateBy(queryRunner, "op_auth_realm", "realm_id", row["realm_id"], { application_key: "admin-app" });
            }
        }

        // Connection：孤儿管理端方式的归属经发布记录保留（D9），再行删列
        const adminRealms = (await selectAll(queryRunner, "op_auth_realm")).filter((row) => row["application_key"] === "admin-app");
        const adminRealm = adminRealms[0];
        const bindings = await selectAll(queryRunner, "op_auth_realm_connection").catch(() => [] as Array<Record<string, unknown>>);
        for (const row of await selectAll(queryRunner, "op_auth_connection")) {
            if (row["entry_domain"] !== "admin" || !adminRealm) continue;
            const bound = bindings.some((binding) => String(binding["connection_id"]) === String(row["connection_id"])
                && String(binding["realm_id"]) === String(adminRealm["realm_id"]));
            if (!bound) {
                await insertIgnore(queryRunner, "op_auth_realm_connection", {
                    realm_id: adminRealm["realm_id"], connection_id: row["connection_id"],
                    enabled: 0, is_default: 0, display_order: 0,
                });
            }
        }

        // 删列放最后：映射完成前 entry_domain 仍是事实源。
        // SQLite 不允许删除被索引引用的列——先删历史迁移建立的索引。
        const legacyIndex = new DefaultNamingStrategy().indexName("op_auth_connection", ["entry_domain"]);
        const tableWithLegacyIndex = await queryRunner.getTable("op_auth_connection");
        if (tableWithLegacyIndex?.indices.some((index) => index.name === legacyIndex)) {
            await queryRunner.dropIndex("op_auth_connection", legacyIndex);
        }
        await dropPortableColumn(queryRunner, "op_auth_realm", "entry_domain");
        await dropPortableColumn(queryRunner, "op_auth_connection", "entry_domain");
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await addPortableColumn(queryRunner, "op_auth_realm", new TableColumn({
            name: "entry_domain", type: "varchar", length: "16", isNullable: false, default: "'client'",
        }));
        await addPortableColumn(queryRunner, "op_auth_connection", new TableColumn({
            name: "entry_domain", type: "varchar", length: "16", isNullable: false, default: "'client'",
        }));
        for (const row of await selectAll(queryRunner, "op_auth_realm")) {
            if (row["application_key"] === "admin-app") {
                await updateBy(queryRunner, "op_auth_realm", "realm_id", row["realm_id"], { entry_domain: "admin" });
            }
        }
        // 管理端方式的域从发布记录还原：绑定到管理端 Realm 的方式回填 admin。
        const adminRealmIds = new Set((await selectAll(queryRunner, "op_auth_realm"))
            .filter((row) => row["application_key"] === "admin-app").map((row) => String(row["realm_id"])));
        const bindings = await selectAll(queryRunner, "op_auth_realm_connection").catch(() => [] as Array<Record<string, unknown>>);
        for (const binding of bindings) {
            if (adminRealmIds.has(String(binding["realm_id"]))) {
                await updateBy(queryRunner, "op_auth_connection", "connection_id", binding["connection_id"], { entry_domain: "admin" });
            }
        }
        await dropPortableColumn(queryRunner, "op_auth_realm", "application_key");
        await dropPortableTables(queryRunner, TABLES);
    }
}
