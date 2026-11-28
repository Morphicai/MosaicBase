import { MigrationInterface, QueryRunner } from "typeorm";

type Label = [table: string, selector: Record<string, string | number>, column: string, chinese: string, english: string];

/** Frozen default labels: custom values never match these field-specific predicates. */
const LABELS: Label[] = [
    ["op_sys_role", { id: 1 }, "name", "管理员", "Administrator"],
    ["op_sys_role", { id: 1 }, "remark", "系统管理员，拥有所有权限", "System administration and resource access"],
    ["op_sys_role", { id: 2 }, "name", "运营", "Content editor"],
    ["op_sys_role", { id: 2 }, "remark", "运营人员，拥有内容管理权限", "Content editing and publishing"],
    ["op_sys_role", { id: 3 }, "name", "普通用户", "Member"],
    ["op_sys_role", { id: 3 }, "remark", "普通用户，基础权限", "Basic workspace access"],
    ["op_sys_user", { id: 1, type: 0 }, "full_name", "系统管理员", "System administrator"],
    ["op_auth_identity_domain", { domain_key: "default-client-users" }, "name", "默认 C端用户目录", "Default client user directory"],
    ["op_auth_realm", { realm_key: "default-client" }, "name", "默认 C端认证入口", "Default client login"],
    ["op_sys_service_registry", { key: "optimus-api" }, "name", "平台服务(optimus-api)", "Platform API (optimus-api)"],
    ["op_sys_service_registry", { key: "agent-service" }, "name", "智能体服务(agent-service)", "Agent service (agent-service)"],
    ["op_sys_service_registry", { key: "optimus-ui" }, "name", "管理基座(optimus-ui)", "Legacy administration (optimus-ui)"],
    ["op_sys_service_registry", { key: "optimus-next" }, "name", "C端官网(optimus-next)", "Portal (optimus-next)"],
    ["op_sys_service_registry", { key: "zone-activity" }, "name", "活动中心(zone)", "Activity center (zone)"],
    ["op_sys_service_registry", { key: "partner-service" }, "name", "合伙人服务(partner-service)", "Partner service (partner-service)"],
    ["op_sys_service_registry", { key: "partner-service" }, "menu_title", "合伙人服务", "Partner service"],
    ["op_sys_service_registry", { key: "marketing-service" }, "name", "营销服务(marketing-service)", "Marketing service (marketing-service)"],
    ["op_sys_service_registry", { key: "marketing-service" }, "menu_title", "营销服务", "Marketing service"],
    ["op_sys_service_registry", { key: "order-service" }, "name", "订单服务(order-service)", "Order service (order-service)"],
    ["op_sys_service_registry", { key: "order-service" }, "menu_title", "订单管理", "Orders"],
];

/** Changes display defaults only; site configuration, content and permissions are not rewritten. */
export class EnglishBootstrapLabels1791680000000 implements MigrationInterface {
    name = "EnglishBootstrapLabels1791680000000";

    async up(queryRunner: QueryRunner): Promise<void> {
        await this.updateLabels(queryRunner, false);
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await this.updateLabels(queryRunner, true);
    }

    private async updateLabels(queryRunner: QueryRunner, reverse: boolean): Promise<void> {
        const quote = (name: string) => queryRunner.connection.driver.escape(name);
        const parameter = (index: number) => queryRunner.connection.options.type === "postgres" ? `$${index}` : "?";
        for (const [table, selector, column, chinese, english] of LABELS) {
            const predicates = [...Object.entries(selector), [column, reverse ? english : chinese]];
            const where = predicates.map(([key], index) => `${quote(String(key))} = ${parameter(index + 2)}`).join(" AND ");
            await queryRunner.query(
                `UPDATE ${quote(table)} SET ${quote(column)} = ${parameter(1)} WHERE ${where}`,
                [reverse ? chinese : english, ...predicates.map(([, value]) => value)],
            );
        }
    }
}
