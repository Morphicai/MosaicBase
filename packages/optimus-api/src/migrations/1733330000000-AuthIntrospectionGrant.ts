import { MigrationInterface, QueryRunner } from "typeorm";
import { selectAll, updateBy } from "./schema/portable-data";

/** 让已登记的一/二方服务切换到受保护 internal introspection。 */
export class AuthIntrospectionGrant1733330000000 implements MigrationInterface {
    name = "AuthIntrospectionGrant1733330000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        for (const service of await selectAll(queryRunner, "op_sys_service_registry")) {
            if (!["first-party", "second-party"].includes(service.trust_level)) continue;
            const grants = parseGrants(service.grants);
            if (grants.includes("auth:introspect")) continue;
            grants.push("auth:introspect");
            await updateBy(queryRunner, "op_sys_service_registry", "key", service.key, { grants: JSON.stringify(grants) });
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        for (const service of await selectAll(queryRunner, "op_sys_service_registry")) {
            const grants = parseGrants(service.grants);
            if (!grants.includes("auth:introspect")) continue;
            await updateBy(queryRunner, "op_sys_service_registry", "key", service.key, {
                grants: JSON.stringify(grants.filter((grant) => grant !== "auth:introspect")),
            });
        }
    }
}

function parseGrants(raw: unknown): string[] {
    if (raw === null || raw === undefined || raw === "") return [];
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(value) || !value.every((grant) => typeof grant === "string")) throw new Error("Service grants are not a string array");
    return value;
}
