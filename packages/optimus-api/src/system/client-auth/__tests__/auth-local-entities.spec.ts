import "reflect-metadata";
import { Connection, createConnection, getMetadataArgsStorage } from "typeorm";
import { createDatabaseConfig } from "@optimus/database-config";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthLocalCredentialEntity } from "../entities/auth-local-credential.entity";
import { AuthLocalIdentifierEntity } from "../entities/auth-local-identifier.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";

describe("Auth-owned local credential entities", () => {
    it("keeps password material and identifier lookup outside ClientUser", () => {
        const metadata = getMetadataArgsStorage();
        const identifierColumns = metadata.columns.filter((column) => column.target === AuthLocalIdentifierEntity).map((column) => column.options.name || column.propertyName);
        const credentialColumns = metadata.columns.filter((column) => column.target === AuthLocalCredentialEntity).map((column) => column.options.name || column.propertyName);
        const clientUserColumns = metadata.columns.filter((column) => column.target === ClientUserEntity).map((column) => column.options.name || column.propertyName);

        expect(identifierColumns).toEqual(expect.arrayContaining(["identity_domain_id", "connection_id", "user_id", "lookup_digest", "encrypted_value", "verified_at"]));
        expect(credentialColumns).toEqual(expect.arrayContaining(["external_identity_id", "password_hash", "hash_version", "password_changed_at"]));
        expect(clientUserColumns).not.toContain("lookup_digest");
        expect(clientUserColumns).not.toContain("external_identity_id");
    });

    it("synchronizes Auth-owned local identity tables in the SQLite local-development topology", async () => {
        const previousProvider = process.env.DATABASE_PROVIDER;
        const previousPath = process.env.SQLITE_DATABASE_PATH;
        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = ":memory:";
        let connection: Connection | undefined;
        try {
            connection = await createConnection({
                ...createDatabaseConfig({
                    entities: [
                        ClientUserEntity,
                        AuthIdentityDomainEntity,
                        AuthConnectionEntity,
                        AuthRealmEntity,
                        AuthRealmConnectionEntity,
                        AuthExternalIdentityEntity,
                        AuthLocalIdentifierEntity,
                        AuthLocalCredentialEntity,
                    ],
                }),
                name: `auth-local-entity-${Date.now()}-${Math.random()}`,
            } as never);
            const runner = connection.createQueryRunner();
            await expect(runner.hasTable("op_auth_local_identifier")).resolves.toBe(true);
            await expect(runner.hasTable("op_auth_local_credential")).resolves.toBe(true);
            await runner.release();
        } finally {
            await connection?.close();
            if (previousProvider === undefined) delete process.env.DATABASE_PROVIDER; else process.env.DATABASE_PROVIDER = previousProvider;
            if (previousPath === undefined) delete process.env.SQLITE_DATABASE_PATH; else process.env.SQLITE_DATABASE_PATH = previousPath;
        }
    });
});
