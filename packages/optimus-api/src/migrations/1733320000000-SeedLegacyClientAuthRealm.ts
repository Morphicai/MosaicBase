import { MigrationInterface, QueryRunner } from "typeorm";
import { deleteBy, findBy, insertIgnore } from "./schema/portable-data";

/** Preserve existing users as explicit, disabled Auth identities without inferring links by email. */
export class SeedLegacyClientAuthRealm1733320000000 implements MigrationInterface {
    name = "SeedLegacyClientAuthRealm1733320000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await insertIgnore(queryRunner, "op_auth_identity_domain", {
            domain_key: "legacy-client-users", name: "Legacy C端用户目录", owner_scope: "system", enabled: true,
        });
        const domain = await findBy(queryRunner, "op_auth_identity_domain", "domain_key", "legacy-client-users");
        if (!domain) throw new Error("Legacy identity domain was not created");

        await insertIgnore(queryRunner, "op_auth_connection", {
            connection_key: "legacy-local-password", driver_key: "local-password", owner_scope: "system",
            credential_ref: null, credential_version: 1, public_config: null, enabled: true,
        });
        const local = await findBy(queryRunner, "op_auth_connection", "connection_key", "legacy-local-password");
        if (!local) throw new Error("Legacy local Connection was not created");

        await insertIgnore(queryRunner, "op_auth_realm", {
            identity_domain_id: domain.identity_domain_id, realm_key: "legacy-client",
            name: "Legacy C端认证入口", public_config: null, session_policy: null, enabled: true,
        });
        const realm = await findBy(queryRunner, "op_auth_realm", "realm_key", "legacy-client");
        if (!realm) throw new Error("Legacy Realm was not created");
        await insertIgnore(queryRunner, "op_auth_realm_connection", {
            realm_id: realm.realm_id, connection_id: local.connection_id,
            enabled: true, is_default: true, display_order: 0, binding_config: null,
        });

        const legacyAccounts = await queryRunner.query("SELECT * FROM op_biz_client_user_external_account");
        if (!legacyAccounts.length) return;
        await insertIgnore(queryRunner, "op_auth_connection", {
            connection_key: "legacy-external-accounts", driver_key: "legacy-external",
            owner_scope: "system", credential_version: 1, enabled: false,
        });
        const external = await findBy(queryRunner, "op_auth_connection", "connection_key", "legacy-external-accounts");
        if (!external) throw new Error("Legacy external Connection was not created");
        await insertIgnore(queryRunner, "op_auth_realm_connection", {
            realm_id: realm.realm_id, connection_id: external.connection_id,
            enabled: false, is_default: false, display_order: 100,
        });
        for (const account of legacyAccounts) {
            await insertIgnore(queryRunner, "op_auth_external_identity", {
                identity_domain_id: domain.identity_domain_id,
                connection_id: external.connection_id,
                user_id: account.user_id,
                issuer: `legacy:${account.platform}`,
                subject: String(account.external_user_id),
                verified_at: dateValue(account.bind_time),
                last_authenticated_at: account.last_sync_time ? dateValue(account.last_sync_time) : null,
                profile_snapshot: JSON.stringify({
                    username: account.external_username ?? null,
                    email: account.external_email ?? null,
                    avatar: account.external_avatar ?? null,
                }),
            });
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        const realm = await findBy(queryRunner, "op_auth_realm", "realm_key", "legacy-client");
        const external = await findBy(queryRunner, "op_auth_connection", "connection_key", "legacy-external-accounts");
        const local = await findBy(queryRunner, "op_auth_connection", "connection_key", "legacy-local-password");
        if (external) {
            await deleteBy(queryRunner, "op_auth_external_identity", "connection_id", external.connection_id);
        }
        if (realm) {
            await deleteBy(queryRunner, "op_auth_realm_connection", "realm_id", realm.realm_id);
            await deleteBy(queryRunner, "op_auth_realm", "realm_id", realm.realm_id);
        }
        for (const connection of [external, local]) {
            if (connection) await deleteBy(queryRunner, "op_auth_connection", "connection_id", connection.connection_id);
        }
        const domain = await findBy(queryRunner, "op_auth_identity_domain", "domain_key", "legacy-client-users");
        if (domain) await deleteBy(queryRunner, "op_auth_identity_domain", "identity_domain_id", domain.identity_domain_id);
    }
}

function dateValue(value: unknown): string {
    const date = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(date.getTime())) throw new Error("Legacy account timestamp is invalid");
    return date.toISOString().slice(0, 19).replace("T", " ");
}
