import { createHash } from "crypto";
import { MigrationInterface, QueryRunner, Table, TableIndex, TableForeignKey } from "typeorm";
import { createPortableTables } from "@mosaic-base/database-config";
import { TABLES } from "./schema/1733380000000-LocalPasswordProvider.schema";
import { findBy, findByFields, insertIgnore, selectAll, updateBy } from "./schema/portable-data";

type IdentifierKind = "username" | "email" | "phone";
const POLICY = JSON.stringify({
    version: 1,
    loginIdentifiers: ["username", "email", "phone"],
    registrationEnabled: true,
    password: { minimumLength: 8, maximumLength: 128 },
    recoveryEnabled: false,
    requireVerifiedIdentifier: false,
});
const LOCAL_ISSUER = "optimus://local/default-client-users";

/**
 * Moves only authentication facts of historical password users into Auth.
 * Version-0 identifier digests require no deployment secret and are upgraded
 * to keyed digests by the Runtime after a successful login.
 */
export class LocalPasswordProvider1733380000000 implements MigrationInterface {
    name = "LocalPasswordProvider1733380000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        const users = (await selectAll(queryRunner, "op_biz_client_user"))
            .filter((user) => typeof user.password_hash === "string" && user.password_hash.length > 0);
        assertNoLegacyIdentifierCollisions(users);
        await createPortableTables(queryRunner, TABLES, { Table, TableIndex, TableForeignKey });

        let connection = await findBy(queryRunner, "op_auth_connection", "connection_key", "username-password");
        if (!connection) {
            await insertIgnore(queryRunner, "op_auth_connection", {
                connection_key: "username-password", driver_key: "local-password",
                owner_scope: "system", credential_ref: null, credential_version: 1,
                public_config: POLICY, enabled: false,
            });
            connection = await findBy(queryRunner, "op_auth_connection", "connection_key", "username-password");
        }
        if (!connection || connection.driver_key !== "local-password") throw new Error("Local password Connection is unavailable");
        if (connection.public_config === null || connection.public_config === "" || connection.public_config === "{}") {
            await updateBy(queryRunner, "op_auth_connection", "connection_key", "username-password", { public_config: POLICY });
        }

        const realm = await findBy(queryRunner, "op_auth_realm", "realm_key", "default-client");
        const domain = await findBy(queryRunner, "op_auth_identity_domain", "domain_key", "default-client-users");
        if (!realm || !domain) throw new Error("Default Auth Realm or identity domain is missing");
        await insertIgnore(queryRunner, "op_auth_realm_connection", {
            realm_id: realm.realm_id, connection_id: connection.connection_id,
            enabled: false, is_default: false, display_order: 0, binding_config: null,
        });

        for (const user of users) {
            const subject = "client-user:" + String(user.user_id);
            await insertIgnore(queryRunner, "op_auth_external_identity", {
                identity_domain_id: domain.identity_domain_id, connection_id: connection.connection_id,
                user_id: user.user_id, issuer: LOCAL_ISSUER, subject,
                verified_at: dateValue(user.created_at), last_authenticated_at: user.last_login_at ? dateValue(user.last_login_at) : null,
                profile_snapshot: null,
            });
            const identity = await findByFields(queryRunner, "op_auth_external_identity", {
                identity_domain_id: domain.identity_domain_id,
                connection_id: connection.connection_id,
                issuer: LOCAL_ISSUER,
                subject,
            });
            if (!identity) {
                throw new Error("Local password identity import is inconsistent");
            }
            await insertIgnore(queryRunner, "op_auth_local_credential", {
                external_identity_id: identity.external_identity_id,
                password_hash: user.password_hash, hash_version: 0,
                password_changed_at: dateValue(user.updated_at || user.created_at), must_change: false,
            });
            for (const kind of ["username", "email", "phone"] as IdentifierKind[]) {
                const normalized = normalize(kind, user[kind]);
                if (!normalized) continue;
                const digest = createHash("sha256")
                    .update("optimus-local-identifier-v0:" + kind + ":" + normalized)
                    .digest("hex");
                await insertIgnore(queryRunner, "op_auth_local_identifier", {
                    identity_domain_id: domain.identity_domain_id,
                    connection_id: connection.connection_id,
                    user_id: user.user_id,
                    identifier_kind: kind,
                    lookup_digest: digest,
                    encrypted_value: null,
                    lookup_key_version: 0,
                    verified_at: null,
                    enabled: true,
                });
            }
        }
    }

    public async down(): Promise<void> {
        throw new Error("LocalPasswordProvider1733380000000 is intentionally irreversible: preserve Auth-owned credentials");
    }
}

function assertNoLegacyIdentifierCollisions(users: Array<Record<string, any>>): void {
    const seen = new Map<string, string>();
    const conflicts = new Map<IdentifierKind, number>();
    for (const user of users) {
        for (const kind of ["username", "email", "phone"] as IdentifierKind[]) {
            const normalized = normalize(kind, user[kind]);
            if (!normalized) continue;
            const key = kind + ":" + normalized;
            const owner = seen.get(key);
            if (owner && owner !== String(user.user_id)) conflicts.set(kind, (conflicts.get(kind) || 0) + 1);
            else seen.set(key, String(user.user_id));
        }
    }
    if (conflicts.size) {
        const summary = [...conflicts].map(([kind, count]) => kind + ":" + count).join(", ");
        throw new Error("Local password migration found normalized identifier conflicts (" + summary + ")");
    }
}

function normalize(kind: IdentifierKind, value: unknown): string | null {
    if (typeof value !== "string" || !value.trim()) return null;
    const trimmed = value.trim();
    return kind === "phone" ? trimmed.replace(/[\s()\-]/g, "") : trimmed.toLowerCase();
}

function dateValue(value: unknown): string {
    if (!value) return localDate(new Date());
    if (value instanceof Date) return localDate(value);
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(value)) return value.slice(0, 19).replace("T", " ");
    const parsed = new Date(String(value));
    if (Number.isNaN(parsed.getTime())) throw new Error("Legacy local password timestamp is invalid");
    return localDate(parsed);
}

function localDate(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, "0");
    return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-") +
        " " + [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join(":");
}
