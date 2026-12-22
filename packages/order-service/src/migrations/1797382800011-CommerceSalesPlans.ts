import { MigrationInterface, QueryRunner, Table, TableColumn } from "typeorm";

export class CommerceSalesPlans1797382800011 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.addColumn("op_biz_order", new TableColumn({
            name: "business_service_key", type: "varchar", length: "80", isNullable: true,
        }));
        await runner.createTable(new Table({ name: "op_biz_subscription_group", columns: [
            { name: "app_key", type: "varchar", length: "50", isPrimary: true },
            { name: "group_key", type: "varchar", length: "60", isPrimary: true },
            { name: "name", type: "varchar", length: "160" },
        ] }));
        const driver = runner.connection.driver;
        const execute = (sql: string, values: Record<string, unknown>) => {
            const [query, parameters] = driver.escapeQueryWithParameters(sql, values, {});
            return runner.query(query, parameters);
        };
        const optionsColumn = driver.escape("priceOptions");
        const products = await runner.query("SELECT app_key, product_code, billing_interval, subscription_group FROM op_biz_product");
        const bindings = await runner.query(`SELECT binding_id, app_key, product_code, pricing, ${optionsColumn} FROM op_biz_channel_binding`);
        const byProduct = new Map<string, { billing_interval: string | null }>(products.map(product => [JSON.stringify([product.app_key, product.product_code]), product]));
        const parse = (value: string | object | null) => typeof value === "string" ? JSON.parse(value) : value;
        const groups = new Map<string, { app: string; group: string }>();
        const registerGroup = (app: string, group: string | null) => {
            if (group) groups.set(JSON.stringify([app, group]), { app, group });
        };
        for (const product of products) registerGroup(product.app_key, product.subscription_group);
        const subscriptions = await runner.query("SELECT app_key, product FROM op_biz_subscription");
        for (const subscription of subscriptions) registerGroup(subscription.app_key, parse(subscription.product)?.subscriptionGroup);
        for (const { app, group } of groups.values()) {
            await execute("INSERT INTO op_biz_subscription_group (app_key, group_key, name) VALUES (:app, :group, :name)",
                { app, group, name: group });
        }
        for (const binding of bindings) {
            const product = byProduct.get(JSON.stringify([binding.app_key, binding.product_code]));
            if (!product) continue;
            const options = parse(binding.priceOptions) ?? [{ priceOptionId: "default", pricing: parse(binding.pricing) }];
            for (const option of options) option.billingInterval = product.billing_interval ?? null;
            await execute(`UPDATE op_biz_channel_binding SET ${optionsColumn} = :options WHERE binding_id = :id`,
                { options: JSON.stringify(options), id: binding.binding_id });
        }
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropTable("op_biz_subscription_group");
        await runner.dropColumn("op_biz_order", "business_service_key");
    }
}
