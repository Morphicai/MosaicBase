import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { createDatabaseConfig } from "@optimus/database-config";
import { AUTH_BOOTSTRAP_DEFINITION } from "./auth-bootstrap-definition";
import { seedAuthBootstrapTopology } from "./auth-bootstrap-seed";
import { AuthConnectionEntity } from "../../system/client-auth/entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "../../system/client-auth/entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "../../system/client-auth/entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../../system/client-auth/entities/auth-realm.entity";
import { AuthExternalIdentityEntity } from "../../system/client-auth/entities/auth-external-identity.entity";
import { ClientUserEntity } from "../../business/client-user/entities/client-user.entity";

describe("Auth bootstrap seed", () => {
    let connection: Connection;

    beforeEach(async () => {
        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = ":memory:";
        connection = await createConnection({
            ...createDatabaseConfig({
                entities: [
                    AuthIdentityDomainEntity,
                    AuthConnectionEntity,
                    AuthRealmEntity,
                    AuthRealmConnectionEntity,
                    AuthExternalIdentityEntity,
                    ClientUserEntity,
                ],
            }),
            name: `auth-bootstrap-seed-${Date.now()}-${Math.random()}`,
        } as never);
    });

    afterEach(async () => {
        await connection?.close();
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
    });

    it("creates only the safe local-password topology and is idempotent", async () => {
        const first = connection.createQueryRunner();
        await seedAuthBootstrapTopology(first);
        await first.release();

        const second = connection.createQueryRunner();
        await seedAuthBootstrapTopology(second);
        await second.release();

        const domains = await connection.getRepository(AuthIdentityDomainEntity).find();
        const connections = await connection.getRepository(AuthConnectionEntity).find();
        const realms = await connection.getRepository(AuthRealmEntity).find();
        const bindings = await connection.getRepository(AuthRealmConnectionEntity).find();

        expect(domains).toHaveLength(1);
        expect(connections).toHaveLength(1);
        expect(realms).toHaveLength(1);
        expect(bindings).toHaveLength(1);
        expect(domains[0]).toMatchObject(AUTH_BOOTSTRAP_DEFINITION.identityDomain);
        expect(connections[0]).toMatchObject(AUTH_BOOTSTRAP_DEFINITION.localPasswordConnection);
        expect(connections[0].credentialRef).toBeNull();
        expect(connections[0].driverKey).toBe("local-password");
        expect(realms[0]).toMatchObject(AUTH_BOOTSTRAP_DEFINITION.realm);
        expect(bindings[0]).toMatchObject(AUTH_BOOTSTRAP_DEFINITION.defaultBinding);
    });
});
