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

    it("creates only the default C-end boundary and is idempotent", async () => {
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
        expect(connections).toHaveLength(0);
        expect(realms).toHaveLength(1);
        expect(bindings).toHaveLength(0);
        expect(domains[0]).toMatchObject(AUTH_BOOTSTRAP_DEFINITION.identityDomain);
        expect(realms[0]).toMatchObject(AUTH_BOOTSTRAP_DEFINITION.realm);
    });

    it("renames only the prior platform-owned display labels to the default C-end labels", async () => {
        const runner = connection.createQueryRunner();
        await seedAuthBootstrapTopology(runner);
        const domains = runner.manager.getRepository(AuthIdentityDomainEntity);
        const realms = runner.manager.getRepository(AuthRealmEntity);
        const domain = (await domains.findOneOrFail({ where: { domainKey: AUTH_BOOTSTRAP_DEFINITION.identityDomain.domainKey } }));
        const realm = (await realms.findOneOrFail({ where: { realmKey: AUTH_BOOTSTRAP_DEFINITION.realm.realmKey } }));
        domain.name = "Legacy C端用户目录";
        realm.name = "Legacy C端认证入口";
        await domains.save(domain);
        await realms.save(realm);
        await seedAuthBootstrapTopology(runner);
        expect((await domains.findOneOrFail({ where: { domainKey: domain.domainKey } })).name).toBe("默认 C端用户目录");
        expect((await realms.findOneOrFail({ where: { realmKey: realm.realmKey } })).name).toBe("默认 C端认证入口");
        await runner.release();
    });
});
