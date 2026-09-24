import { QueryRunner } from "typeorm";
import { AUTH_BOOTSTRAP_DEFINITION } from "./auth-bootstrap-definition";
import { AuthConnectionEntity } from "../../system/client-auth/entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "../../system/client-auth/entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "../../system/client-auth/entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../../system/client-auth/entities/auth-realm.entity";

/**
 * Write the minimum platform-owned Auth topology through the caller's existing
 * transaction. Stable keys make this safe for a clean installation, retry and
 * the compatibility migration; existing administrator-edited rows are never
 * overwritten.
 */
export async function seedAuthBootstrapTopology(queryRunner: QueryRunner): Promise<void> {
    const domains = queryRunner.manager.getRepository(AuthIdentityDomainEntity);
    const connections = queryRunner.manager.getRepository(AuthConnectionEntity);
    const realms = queryRunner.manager.getRepository(AuthRealmEntity);
    const bindings = queryRunner.manager.getRepository(AuthRealmConnectionEntity);
    const definition = AUTH_BOOTSTRAP_DEFINITION;

    let domain = await domains.findOne({ where: { domainKey: definition.identityDomain.domainKey } });
    if (!domain) {
        domain = await domains.save(domains.create({ ...definition.identityDomain }));
    }

    let connection = await connections.findOne({ where: { connectionKey: definition.localPasswordConnection.connectionKey } });
    if (!connection) {
        connection = await connections.save(connections.create({ ...definition.localPasswordConnection }));
    }

    let realm = await realms.findOne({ where: { realmKey: definition.realm.realmKey } });
    if (!realm) {
        realm = await realms.save(realms.create({
            ...definition.realm,
            identityDomainId: domain.identityDomainId,
        }));
    }

    const existingBinding = await bindings.findOne({
        where: { realmId: realm.realmId, connectionId: connection.connectionId },
    });
    if (!existingBinding) {
        await bindings.save(bindings.create({
            ...definition.defaultBinding,
            realmId: realm.realmId,
            connectionId: connection.connectionId,
        }));
    }
}
