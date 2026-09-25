import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import {
    DEFAULT_CLIENT_AUTH_REALM_KEY,
    DEFAULT_CLIENT_IDENTITY_DOMAIN_KEY,
    LEGACY_CLIENT_AUTH_REALM_KEY,
    LEGACY_CLIENT_IDENTITY_DOMAIN_KEY,
    LEGACY_USERNAME_PASSWORD_CONNECTION_KEY,
    USERNAME_PASSWORD_CONNECTION_KEY,
} from "../../shared/database/auth-bootstrap-definition";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "./entities/auth-identity-domain.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";

/** SQLite local development intentionally synchronizes schema rather than executing MySQL migrations. */
@Injectable()
export class DefaultClientKeyCompatibilityService implements OnApplicationBootstrap {
    private readonly logger = new Logger(DefaultClientKeyCompatibilityService.name);

    constructor(
        @InjectRepository(AuthIdentityDomainEntity) private readonly domains: Repository<AuthIdentityDomainEntity>,
        @InjectRepository(AuthRealmEntity) private readonly realms: Repository<AuthRealmEntity>,
        @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>,
    ) {}

    async onApplicationBootstrap(): Promise<void> {
        if (process.env.DATABASE_PROVIDER !== "sqlite") return;
        await this.rename(this.domains, "domainKey", LEGACY_CLIENT_IDENTITY_DOMAIN_KEY, DEFAULT_CLIENT_IDENTITY_DOMAIN_KEY);
        await this.rename(this.realms, "realmKey", LEGACY_CLIENT_AUTH_REALM_KEY, DEFAULT_CLIENT_AUTH_REALM_KEY);
        await this.rename(this.connections, "connectionKey", LEGACY_USERNAME_PASSWORD_CONNECTION_KEY, USERNAME_PASSWORD_CONNECTION_KEY);
    }

    private async rename<T extends object>(repository: Repository<T>, key: keyof T, legacyKey: string, canonicalKey: string): Promise<void> {
        const legacy = await repository.findOne({ where: { [key]: legacyKey } as any });
        if (!legacy) return;
        const canonical = await repository.findOne({ where: { [key]: canonicalKey } as any });
        if (canonical) {
            this.logger.warn(`Skipped local Auth key migration for ${String(key)}: both ${legacyKey} and ${canonicalKey} exist`);
            return;
        }
        (legacy as any)[key] = canonicalKey;
        await repository.save(legacy as any);
        this.logger.log(`Migrated local Auth ${String(key)}: ${legacyKey} -> ${canonicalKey}`);
    }
}
