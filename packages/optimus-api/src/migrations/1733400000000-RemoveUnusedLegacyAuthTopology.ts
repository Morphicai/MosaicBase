import { MigrationInterface, QueryRunner } from "typeorm";
import { deleteBy, findBy, selectAll } from "./schema/portable-data";

/** Remove only the duplicate, unused topology created beside an existing default-client Realm. */
export class RemoveUnusedLegacyAuthTopology1733400000000 implements MigrationInterface {
    name = "RemoveUnusedLegacyAuthTopology1733400000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        const legacyRealm = await findBy(queryRunner, "op_auth_realm", "realm_key", "legacy-client");
        const legacyDomain = await findBy(queryRunner, "op_auth_identity_domain", "domain_key", "legacy-client-users");
        const legacyConnection = await findBy(queryRunner, "op_auth_connection", "connection_key", "legacy-local-password");
        if (!legacyRealm && !legacyDomain && !legacyConnection) return;

        const canonicalRealm = await findBy(queryRunner, "op_auth_realm", "realm_key", "default-client");
        const canonicalDomain = await findBy(queryRunner, "op_auth_identity_domain", "domain_key", "default-client-users");
        const canonicalConnection = await findBy(queryRunner, "op_auth_connection", "connection_key", "username-password");
        if (!legacyRealm || !legacyDomain || !legacyConnection || !canonicalRealm || !canonicalDomain || !canonicalConnection) {
            throw new Error("Legacy Auth topology is incomplete; inspect it before cleanup");
        }

        const same = (left: unknown, right: unknown) => String(left) === String(right);
        const bindings = await selectAll(queryRunner, "op_auth_realm_connection");
        const legacyBindings = bindings.filter((binding) => same(binding.realm_id, legacyRealm.realm_id) || same(binding.connection_id, legacyConnection.connection_id));
        const domainsRealms = (await selectAll(queryRunner, "op_auth_realm"))
            .filter((realm) => same(realm.identity_domain_id, legacyDomain.identity_domain_id));
        const hasOtherReferences =
            legacyBindings.length !== 1 ||
            !same(legacyBindings[0].realm_id, legacyRealm.realm_id) ||
            !same(legacyBindings[0].connection_id, legacyConnection.connection_id) ||
            domainsRealms.length !== 1 ||
            !same(domainsRealms[0].realm_id, legacyRealm.realm_id) ||
            !same(legacyRealm.identity_domain_id, legacyDomain.identity_domain_id) ||
            legacyConnection.credential_ref != null ||
            legacyConnection.integration_id != null ||
            legacyConnection.public_config != null ||
            (await hasReference(queryRunner, "op_auth_external_identity", "identity_domain_id", legacyDomain.identity_domain_id)) ||
            (await hasReference(queryRunner, "op_auth_external_identity", "connection_id", legacyConnection.connection_id)) ||
            (await hasReference(queryRunner, "op_auth_session", "identity_domain_id", legacyDomain.identity_domain_id)) ||
            (await hasReference(queryRunner, "op_auth_session", "realm_id", legacyRealm.realm_id)) ||
            (await hasReference(queryRunner, "op_auth_session", "connection_id", legacyConnection.connection_id)) ||
            (await hasReference(queryRunner, "op_auth_transaction", "realm_id", legacyRealm.realm_id)) ||
            (await hasReference(queryRunner, "op_auth_transaction", "connection_id", legacyConnection.connection_id)) ||
            (await hasReference(queryRunner, "op_auth_local_identifier", "identity_domain_id", legacyDomain.identity_domain_id)) ||
            (await hasReference(queryRunner, "op_auth_local_identifier", "connection_id", legacyConnection.connection_id));
        if (hasOtherReferences) throw new Error("Legacy Auth topology contains data or custom configuration; migrate it explicitly before cleanup");

        await deleteBy(queryRunner, "op_auth_realm_connection", "realm_connection_id", legacyBindings[0].realm_connection_id);
        await deleteBy(queryRunner, "op_auth_realm", "realm_id", legacyRealm.realm_id);
        await deleteBy(queryRunner, "op_auth_connection", "connection_id", legacyConnection.connection_id);
        await deleteBy(queryRunner, "op_auth_identity_domain", "identity_domain_id", legacyDomain.identity_domain_id);
    }

    public async down(): Promise<void> {
        throw new Error("Removed unused legacy Auth topology is not restored automatically");
    }
}

async function hasReference(queryRunner: QueryRunner, table: string, column: string, id: unknown): Promise<boolean> {
    return !!await findBy(queryRunner, table, column, id);
}
