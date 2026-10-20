/**
 * MySQL-only fixture for the local-password migration acceptance test.
 *
 * It inserts one pre-Auth ClientUser row (business username/email/password_hash)
 * and the Auth-owned rows such a historical local-password user holds in the
 * current account-ownership model: external identity, account identifiers with
 * keyed v1 digests, and a hash-version-0 credential. The API E2E then logs in
 * with this account through the normal Provider Runtime, which also proves the
 * Runtime upgrades legacy bcrypt work factors after a successful login.
 *
 * 2026-10-20 适配归属模型：运行时登录只查 op_auth_account_identifier 的 v1
 * keyed digest（LocalPasswordIdentityStore.verify），op_auth_local_identifier
 * 已被 AuthAccountOwnership 迁移删除且无任何运行时读者。旧夹具重跑
 * 1733380000000 迁移体的做法既会在 MySQL 上因 bigint→varchar(36) 外键不兼容
 * 而失败，也造不出可登录状态；夹具改为直接落当前模型的行，不回改迁移历史。
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import * as bcrypt from "bcrypt";
import { ConfigService } from "@nestjs/config";
import { createConnection } from "typeorm";
import { findBy, findByFields, insertIgnore } from "../src/migrations/schema/portable-data";
import { lookupDigestV1, normalizeIdentifier, readAccountIdentifierLookupKey } from "../src/system/client-auth/account-identifier-value";

const baseConfig = require("../ormconfig");
const username = process.env.AUTH_LOCAL_E2E_LEGACY_USERNAME || "morphix_legacy_e2e";
const email = process.env.AUTH_LOCAL_E2E_LEGACY_EMAIL || "morphix-legacy-e2e@testing.invalid";
const password = process.env.AUTH_LOCAL_E2E_LEGACY_PASSWORD || "Legacy-E2e-Password-A9!";
const LEGACY_BCRYPT_ROUNDS = 10;

async function main(): Promise<void> {
    if (baseConfig.type !== "mysql") throw new Error("Legacy local-password E2E fixture requires MySQL");
    const connection = await createConnection({ ...baseConfig, name: "auth-local-legacy-e2e", migrations: [] });
    try {
        const existing = await connection.query("SELECT `user_id` FROM `op_biz_client_user` WHERE `username` = ? LIMIT 1", [username]);
        let userId: string;
        if (existing.length) {
            userId = String(existing[0].user_id);
        } else {
            // user_id 是 uuid 主键：值由应用生成，MySQL 侧没有默认值，
            // 裸 INSERT 不带它会直接报 "Field 'user_id' doesn't have a default value"；
            // 也没有自增 insertId 可读，必须自己生成后沿用。
            // rounds 用旧工作因子（< 运行时的 12），登录成功后的
            // upgradeAfterSuccessfulVerification 才有可升级的 legacy 凭据。
            const passwordHash = await bcrypt.hash(password, LEGACY_BCRYPT_ROUNDS);
            userId = randomUUID();
            await connection.query(
                "INSERT INTO `op_biz_client_user` (`user_id`, `username`, `email`, `password_hash`, `nickname`, `status`, `register_source`) VALUES (?, ?, ?, ?, 'Migrated E2E User', 'active', 'legacy-e2e')",
                [userId, username, email, passwordHash],
            );
        }

        const runner = connection.createQueryRunner();
        await runner.connect();
        try {
            const authConnection = await findBy(runner, "op_auth_connection", "connection_key", "username-password");
            if (!authConnection || authConnection.driver_key !== "local-password") throw new Error("Canonical username-password Connection is unavailable");
            const realm = await findBy(runner, "op_auth_realm", "realm_key", "default-client");
            const domain = await findBy(runner, "op_auth_identity_domain", "domain_key", "default-client-users");
            if (!realm || !domain) throw new Error("Default Auth Realm or identity domain is missing");
            if (String(realm.identity_domain_id) !== String(domain.identity_domain_id)) throw new Error("Default Realm is not bound to the default-client-users identity domain");

            const issuer = `optimus://local/${String(domain.domain_key)}`;
            const subject = `client-user:${userId}`;
            await insertIgnore(runner, "op_auth_external_identity", {
                identity_domain_id: domain.identity_domain_id, connection_id: authConnection.connection_id,
                user_id: userId, issuer, subject,
                verified_at: new Date(), last_authenticated_at: null, profile_snapshot: null,
            });
            const identity = await findByFields(runner, "op_auth_external_identity", {
                identity_domain_id: domain.identity_domain_id,
                connection_id: authConnection.connection_id,
                issuer,
                subject,
            });
            if (!identity) throw new Error("Legacy local-password identity import is inconsistent");
            await insertIgnore(runner, "op_auth_local_credential", {
                external_identity_id: identity.external_identity_id,
                password_hash: await bcrypt.hash(password, LEGACY_BCRYPT_ROUNDS), hash_version: 0,
                password_changed_at: new Date(), must_change: false,
            });

            // 与 LocalPasswordIdentityStore.verify 使用同一把 lookup key 和
            // 规整逻辑，否则登录侧算出的 digest 对不上这里落的行。
            const lookupKey = readAccountIdentifierLookupKey(new ConfigService());
            for (const kind of ["username", "email"] as const) {
                const normalized = normalizeIdentifier(kind, kind === "username" ? username : email);
                await insertIgnore(runner, "op_auth_account_identifier", {
                    identity_domain_id: domain.identity_domain_id,
                    user_id: userId,
                    identifier_kind: kind,
                    lookup_digest: lookupDigestV1(lookupKey, kind, normalized),
                    encrypted_value: null,
                    lookup_key_version: 1,
                    proof_source: "username-password",
                    proof_method: "legacy-local-password-migration",
                    verified_at: new Date(),
                });
            }
        } finally {
            await runner.release();
        }

        const [counts] = await connection.query(`SELECT
  (SELECT COUNT(*) FROM \`op_auth_external_identity\` WHERE \`subject\` = ?) AS identity_count,
  (SELECT COUNT(*) FROM \`op_auth_account_identifier\` WHERE \`user_id\` = ?) AS identifier_count,
  (SELECT COUNT(*) FROM \`op_auth_local_credential\` c
    INNER JOIN \`op_auth_external_identity\` i ON i.\`external_identity_id\` = c.\`external_identity_id\`
    WHERE i.\`user_id\` = ?) AS credential_count`, [`client-user:${userId}`, userId, userId]);
        if (Number(counts.identity_count) !== 1 || Number(counts.identifier_count) !== 2 || Number(counts.credential_count) !== 1) {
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
