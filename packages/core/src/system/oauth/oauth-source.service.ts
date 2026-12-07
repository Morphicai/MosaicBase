import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { AuthConnectionEntity } from "../client-auth/entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "../client-auth/entities/auth-realm-connection.entity";
import { AdminAuthIdentityEntity, AdminAuthIdentityStatus } from "../client-auth/entities/admin-auth-identity.entity";
import { AuthProviderIntegrationEntity } from "../client-auth/onboarding/auth-provider-integration.entity";
import type { AdminSessionRecord } from "../user/admin-session.service";

export interface OAuthSourceSnapshot {
    connectionId: string;
    connectionSessionVersion: number;
    realmId: string;
    bindingSessionVersion: number;
    integrationSessionVersion: number;
    adminIdentityId: string;
}

@Injectable()
export class OAuthSourceService {
    constructor(
        @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>,
        @InjectRepository(AuthRealmConnectionEntity) private readonly bindings: Repository<AuthRealmConnectionEntity>,
        @InjectRepository(AuthProviderIntegrationEntity) private readonly integrations: Repository<AuthProviderIntegrationEntity>,
        @InjectRepository(AdminAuthIdentityEntity) private readonly identities: Repository<AdminAuthIdentityEntity>,
    ) {}

    capture(record: AdminSessionRecord): OAuthSourceSnapshot | undefined {
        if (record.authMethod !== "sso") return undefined;
        if (!record.connectionId || !record.realmId || !record.adminIdentityId ||
            !Number.isSafeInteger(record.connectionSessionVersion) || !Number.isSafeInteger(record.bindingSessionVersion) ||
            !Number.isSafeInteger(record.integrationSessionVersion)) throw new Error("invalid_admin_session_source");
        return {
            connectionId: record.connectionId,
            connectionSessionVersion: record.connectionSessionVersion!,
            realmId: record.realmId,
            bindingSessionVersion: record.bindingSessionVersion!,
            integrationSessionVersion: record.integrationSessionVersion!,
            adminIdentityId: record.adminIdentityId,
        };
    }

    async isCurrent(snapshot: OAuthSourceSnapshot, userId: string): Promise<boolean> {
        if (!snapshot || !Number.isSafeInteger(snapshot.connectionSessionVersion) || !Number.isSafeInteger(snapshot.bindingSessionVersion) || !Number.isSafeInteger(snapshot.integrationSessionVersion)) return false;
        const connection = await this.connections.findOne({ where: { connectionId: snapshot.connectionId } });
        if (!connection || connection.archivedAt || !connection.enabled || (connection.sessionVersion || 1) !== snapshot.connectionSessionVersion) return false;
        const binding = await this.bindings.findOne({ where: { realmId: snapshot.realmId as never, connectionId: snapshot.connectionId as never } });
        if (!binding || !binding.enabled || (binding.sessionVersion || 1) !== snapshot.bindingSessionVersion) return false;
        const integration = connection.integrationId ? await this.integrations.findOne({ where: { integrationId: connection.integrationId as never } }) : null;
        if ((integration?.sessionVersion || 1) !== snapshot.integrationSessionVersion) return false;
        const identity = await this.identities.findOne({ where: { adminIdentityId: snapshot.adminIdentityId } });
        return !!identity && identity.status === AdminAuthIdentityStatus.LINKED && String(identity.userId) === String(userId);
    }
}
