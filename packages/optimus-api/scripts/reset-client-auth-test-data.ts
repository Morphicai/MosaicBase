import "reflect-metadata";
import { createConnection } from "typeorm";

// Explicit pre-release cleanup. Configuration, admin accounts and supplier databases survive.
const tables = [
    "op_auth_transaction", "op_auth_local_credential", "op_auth_identifier_audit",
    "op_auth_account_identifier", "op_auth_canonical_identity", "op_auth_session",
    "op_auth_external_identity", "op_biz_client_user_external_account", "op_biz_client_user",
];

async function main(): Promise<void> {
    if (!process.argv.includes("--confirm-client-test-data") || process.env.NODE_ENV === "production") {
        throw new Error("Development cleanup requires --confirm-client-test-data and refuses NODE_ENV=production");
    }
    const database = await createConnection({ ...require("../ormconfig"), entities: [], migrations: [], synchronize: false, logging: false });
    const runner = database.createQueryRunner();
    try {
        const schema = await runner.getTables(tables);
        await runner.startTransaction();
        const removed: Record<string, number> = {};
        for (const name of tables) {
            if (!schema.some(table => table.name === name)) continue;
            const escaped = database.driver.escape(name);
            const rows = await runner.query(`SELECT COUNT(*) AS count FROM ${escaped}`);
            removed[name] = Number(rows[0].count);
            await runner.query(`DELETE FROM ${escaped}`);
        }
        await runner.commitTransaction();
        console.log(JSON.stringify({ removed, preserved: "admin accounts, Auth configuration and upstream provider accounts" }));
    } catch (error) {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
        throw error;
    } finally {
        await runner.release();
        await database.close();
    }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
