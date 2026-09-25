/**
 * MySQL-only fixture for the local-password migration acceptance test.
 *
 * It inserts one pre-migration ClientUser row, reruns the idempotent migration
 * body, and proves that the historical userId now has Auth-owned identity,
 * identifier and credential rows. The API E2E then logs in with this account
 * through the normal Provider Runtime.
 */
import "reflect-metadata";
import * as bcrypt from "bcrypt";
import { createConnection } from "typeorm";
import { LocalPasswordProvider1733380000000 } from "../src/migrations/1733380000000-LocalPasswordProvider";

const baseConfig = require("../ormconfig");
const username = process.env.AUTH_LOCAL_E2E_LEGACY_USERNAME || "morphix_legacy_e2e";
const email = process.env.AUTH_LOCAL_E2E_LEGACY_EMAIL || "morphix-legacy-e2e@testing.invalid";
const password = process.env.AUTH_LOCAL_E2E_LEGACY_PASSWORD || "Legacy-E2e-Password-A9!";

async function main(): Promise<void> {
    if (baseConfig.type !== "mysql") throw new Error("Legacy local-password E2E fixture requires MySQL");
    const connection = await createConnection({ ...baseConfig, name: "auth-local-legacy-e2e", migrations: [] });
    try {
        const existing = await connection.query("SELECT `user_id` FROM `op_biz_client_user` WHERE `username` = ? LIMIT 1", [username]);
        let userId: string;
        if (existing.length) {
            userId = String(existing[0].user_id);
        } else {
            const passwordHash = await bcrypt.hash(password, 10);
            const inserted = await connection.query(
                "INSERT INTO `op_biz_client_user` (`username`, `email`, `password_hash`, `nickname`, `status`, `register_source`) VALUES (?, ?, ?, 'Migrated E2E User', 'active', 'legacy-e2e')",
                [username, email, passwordHash],
            );
            userId = String(inserted.insertId);
        }

        const runner = connection.createQueryRunner();
        await runner.connect();
        try {
            await new LocalPasswordProvider1733380000000().up(runner);
        } finally {
            await runner.release();
        }

        const [counts] = await connection.query(`SELECT
  (SELECT COUNT(*) FROM \`op_auth_external_identity\` WHERE \`subject\` = ?) AS identity_count,
  (SELECT COUNT(*) FROM \`op_auth_local_identifier\` WHERE \`user_id\` = ?) AS identifier_count,
  (SELECT COUNT(*) FROM \`op_auth_local_credential\` c
    INNER JOIN \`op_auth_external_identity\` i ON i.\`external_identity_id\` = c.\`external_identity_id\`
    WHERE i.\`user_id\` = ?) AS credential_count`, [`client-user:${userId}`, userId, userId]);
        if (Number(counts.identity_count) !== 1 || Number(counts.identifier_count) < 2 || Number(counts.credential_count) !== 1) {
            throw new Error("Legacy local-password fixture was not migrated completely");
        }
        process.stdout.write(`${JSON.stringify({ ok: true, userId, username, identifierCount: Number(counts.identifier_count) })}\n`);
    } finally {
        await connection.close();
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
