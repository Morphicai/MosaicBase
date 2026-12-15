import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash } from "node:crypto";
import { Repository } from "typeorm";
import { USERNAME_PASSWORD_CONNECTION_KEY } from "../../shared/database/auth-bootstrap-definition";
import { AuthControlPlaneService } from "../client-auth/auth-control-plane.service";
import { AuthEntryDomain, authEntryDomainOf } from "../client-auth/auth-entry-domain";
import { AuthConnectionEntity } from "../client-auth/entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "../client-auth/entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "../client-auth/entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../client-auth/entities/auth-realm.entity";
import { AuthProviderIntegrationEntity } from "../client-auth/onboarding/auth-provider-integration.entity";
import { AuthProviderIntegrationService } from "../client-auth/onboarding/auth-provider-integration.service";
import { ProviderOnboardingRegistry } from "../client-auth/onboarding/provider-onboarding.registry";
import { assertSupabasePublicKey } from "../client-auth/providers/supabase-public-key";
import { OAuthService } from "../oauth/oauth.service";

interface PublicationCommand {
    realmKey: string;
    action: "enable" | "pause" | "revoke";
    commandId: string;
    expectedRevision: number;
}
type PublicationInput = PublicationCommand & (
    { sourceKey: string; methodKey: string; connectionKey?: never } |
    { connectionKey: string; sourceKey?: never; methodKey?: never }
);

function digest(...values: (string | number)[]): string {
    return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

/** Keep the tool contract generic. The onboarding adapter still validates and stores the translated fields. */
const registrations = {
    supabase: {
        fields: [
            { key: "projectRef", type: "string", required: true, pattern: "^[a-z0-9]{20}$" },
            { key: "publicClientKey", type: "string", required: true, label: "Publishable or anon key" },
        ],
        values(input: Record<string, string>, redirectUri: string) {
            if (Object.keys(input).length !== 2 || !/^[a-z0-9]{20}$/.test(input.projectRef ?? "")) {
                throw new BadRequestException("AUTH_INPUT_INVALID");
            }
            try { assertSupabasePublicKey(input.publicClientKey); }
            catch { throw new BadRequestException("AUTH_PUBLIC_KEY_REQUIRED"); }
            return { projectUrl: `https://${input.projectRef}.supabase.co`, redirectUri, clientKey: input.publicClientKey };
        },
        matches(source: AuthProviderIntegrationEntity, projectUrl: string, redirectUri: string) {
            return /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(projectUrl) &&
                source.publicConfig?.projectUrl === projectUrl && source.publicConfig?.issuer === `${projectUrl}/auth/v1` &&
                source.publicConfig?.jwksUrl === `${projectUrl}/auth/v1/.well-known/jwks.json` &&
                source.publicConfig?.redirectUri === redirectUri;
        },
    },
};

@Injectable()
export class AuthSetupMcpService {
    constructor(
        @InjectRepository(AuthProviderIntegrationEntity) private readonly integrations: Repository<AuthProviderIntegrationEntity>,
        @InjectRepository(AuthRealmEntity) private readonly realms: Repository<AuthRealmEntity>,
        @InjectRepository(AuthIdentityDomainEntity) private readonly domains: Repository<AuthIdentityDomainEntity>,
        private readonly control: AuthControlPlaneService,
        private readonly providers: AuthProviderIntegrationService,
        private readonly catalog: ProviderOnboardingRegistry,
        private readonly config: ConfigService,
        private readonly oauth: OAuthService,
    ) {}

    async execute(tool: string, input: Record<string, unknown>, actorId: string, clientId: string): Promise<unknown> {
        switch (tool) {
            case "auth_list_setup": return this.list(input.sourceKey as string, input.realmKey as string, (input.limit as number) || 20);
            case "auth_register_source": return this.register(input.providerKind as string, (input.displayName as string).trim(),
                input.sourceKey as string, input.values as Record<string, string>, actorId);
            case "auth_probe_source": return this.probe(input.sourceKey as string, actorId);
            case "auth_create_client_realm": return this.createRealm(input.realmKey as string, (input.displayName as string).trim(), actorId);
            case "auth_set_method_publication": return this.publish(input as unknown as PublicationInput, actorId, clientId);
            default: throw new Error("tool_not_found");
        }
    }

    private async list(sourceKey?: string, realmKey?: string, limit = 20) {
        const [sources, realmRows] = await Promise.all([
            this.integrations.find({ where: sourceKey ? { integrationKey: sourceKey } : {}, order: { integrationKey: "ASC" }, take: limit }),
            this.realms.find({ where: realmKey ? { realmKey } : {}, order: { realmKey: "ASC" }, take: limit }),
        ]);
        const realms = realmRows.filter(realm => authEntryDomainOf(realm) !== AuthEntryDomain.ADMIN);
        const selected = realmKey ? realms[0] : undefined;
        const bindings = selected ? await this.integrations.manager.getRepository(AuthRealmConnectionEntity).find({
            where: { realmId: selected.realmId }, relations: ["connection"], order: { realmConnectionId: "ASC" }, take: limit,
        }) : [];
        return {
            adapters: this.catalog.list().map(adapter => ({
                providerKind: adapter.providerKind, displayName: adapter.displayName,
                registrationAvailable: adapter.providerKind === "supabase",
                fields: adapter.providerKind === "supabase" ? registrations.supabase.fields :
                    (adapter.sourcePublicFields || adapter.manualPublicFields).map(({ key, type, label, required }) => ({ key, type, label, required })),
            })),
            sources: sources.map(source => this.sourceView(source)),
            realms: realms.map(realm => this.realmView(realm)),
            bindings: bindings.map(binding => ({
                realmKey: selected!.realmKey, connectionKey: binding.connection.connectionKey, integrationId: binding.connection.integrationId,
                methodKey: binding.connection.upstreamMethodKey, enabled: binding.enabled, revision: binding.publicationRevision,
            })),
            callbackUrl: this.callbackUrl(),
        };
    }

    private async register(providerKind: string, displayName: string, sourceKey: string | undefined, input: Record<string, string>, actorId: string) {
        if (providerKind !== "supabase" || !this.catalog.list().some(item => item.providerKind === providerKind)) {
            throw new ConflictException("AUTH_PROVIDER_REGISTRATION_UNAVAILABLE");
        }
        const adapter = registrations[providerKind];
        const values = adapter.values(input, this.callbackUrl());
        const candidates = await this.integrations.find({ where: sourceKey ? { integrationKey: sourceKey } : { providerKind } });
        const matching = candidates.filter(row => row.providerKind === providerKind && row.enabled && row.credentialRef &&
            adapter.matches(row, values.projectUrl, values.redirectUri));
        if (matching.length > 1) throw new ConflictException("AUTH_SOURCE_AMBIGUOUS");
        if (matching[0]) return { ...this.sourceView(matching[0]), reused: true };
        if (sourceKey) throw new ConflictException("AUTH_SOURCE_CONFIGURATION_CONFLICT");

        const key = `mcp-${providerKind}-${digest(values.projectUrl, values.redirectUri).slice(0, 24)}`;
        try {
            const result = await this.providers.createSource({ providerKind, displayName, values }, actorId, key);
            const source = await this.requireSource(result.sourceKey);
            return { ...this.sourceView(source), reused: false };
        } catch (error) {
            const existing = await this.integrations.findOne({ where: { integrationKey: key } });
            if (existing?.enabled && existing.credentialRef && adapter.matches(existing, values.projectUrl, values.redirectUri)) {
                return { ...this.sourceView(existing), reused: true };
            }
            if (existing) throw new ConflictException("AUTH_SOURCE_CONFIGURATION_CONFLICT");
            throw error;
        }
    }

    private async probe(sourceKey: string, actorId: string) {
        const source = await this.requireSource(sourceKey);
        await this.providers.inspection(sourceKey, true, actorId);
        const directory = await this.providers.methodDirectory(sourceKey, { savedInspectionOnly: true });
        return {
            sourceKey, providerKind: source.providerKind, status: directory.inspection.connectionStatus, observedAt: directory.observedAt,
            issues: directory.inspection.issues.map(({ code }) => code),
            methods: directory.methods.map(({ methodKey, name, mode, upstreamState, supported, configuration, connectionKey, check }) =>
                ({ methodKey, name, mode, upstreamState, supported, configuration, connectionKey, signIn: check.signIn,
                    lastSuccessfulAuthAt: check.lastSuccessfulAuthAt || null })),
        };
    }

    private async createRealm(realmKey: string, displayName: string, actorId: string) {
        const domain = await this.domains.findOne({ where: { domainKey: realmKey } });
        if (domain && (!domain.enabled || domain.name !== displayName)) throw new ConflictException("AUTH_REALM_CONFIGURATION_CONFLICT");
        const existing = await this.realms.findOne({ where: { realmKey } });
        if (existing) {
            if (!domain || !existing.enabled || existing.applicationKey !== AuthEntryDomain.CLIENT ||
                String(existing.identityDomainId) !== String(domain.identityDomainId) || existing.name !== displayName) {
                throw new ConflictException("AUTH_REALM_CONFIGURATION_CONFLICT");
            }
            return { ...this.realmView(existing), reused: true };
        }
        const identityDomainId = domain?.identityDomainId ??
            (await this.control.createIdentityDomain({ domainKey: realmKey, name: displayName }, actorId)).identityDomainId;
        const created = await this.control.createRealm({
            realmKey, name: displayName, identityDomainId: String(identityDomainId), entryDomain: "client",
        }, actorId);
        return { ...created, reused: false };
    }

    private async publish(input: PublicationInput, actorId: string, clientId: string) {
        const { realmKey, action, commandId, expectedRevision } = input;
        const realm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        if (!realm || authEntryDomainOf(realm) === AuthEntryDomain.ADMIN) throw new NotFoundException("AUTH_CLIENT_REALM_NOT_FOUND");
        if (input.connectionKey !== undefined) return this.publishBuiltIn(realm, input.connectionKey, input, actorId, clientId);
        const { sourceKey, methodKey } = input;
        const source = await this.requireSource(sourceKey);
        const connections = await this.integrations.manager.getRepository(AuthConnectionEntity).find({
            where: { integrationId: source.integrationId, upstreamMethodKey: methodKey },
        });
        const bindings = await this.integrations.manager.getRepository(AuthRealmConnectionEntity).find({
            where: { realmId: realm.realmId }, relations: ["connection"], order: { realmConnectionId: "ASC" },
        });
        const candidates = bindings.filter(binding => connections.some(item => String(item.connectionId) === String(binding.connectionId)));
        if (candidates.length > 1) throw new ConflictException("AUTH_PUBLICATION_AMBIGUOUS");
        const binding = candidates[0];
        const command = digest(actorId, clientId, sourceKey, methodKey, realmKey, commandId, expectedRevision, action);
        const replay = binding?.lastPublicationCommand === command;
        if (!replay && (binding?.publicationRevision ?? 0) !== expectedRevision) throw new ConflictException("AUTH_PUBLICATION_CONFLICT");
        if (!binding && action !== "enable") throw new NotFoundException("AUTH_PUBLICATION_NOT_FOUND");

        let connectionKey = binding?.connection.connectionKey;
        if (action === "enable" && !replay) {
            if (!source.enabled) throw new ConflictException("AUTH_METHOD_UNAVAILABLE");
            const directory = await this.providers.methodDirectory(sourceKey, { savedInspectionOnly: true });
            const method = directory.methods.find(item => item.methodKey === methodKey);
            if (directory.inspection.connectionStatus !== "ready" || !method?.supported || method.upstreamState !== "enabled" ||
                method.configuration === "needs_setup") throw new ConflictException("AUTH_METHOD_UNAVAILABLE");
            if (!connectionKey) {
                const result = await this.providers.importMethod(sourceKey, methodKey, {
                    realmKey, connectionKey: `mcp-auth-${digest(sourceKey, methodKey, realm.applicationKey).slice(0, 32)}`,
                }, actorId, { savedInspectionOnly: true });
                connectionKey = String(result.connectionKey);
            }
        }
        return this.control.updateBinding(realmKey, connectionKey!, { enabled: action === "enable",
            ...(action === "enable" ? {} : { sessionAction: action }) }, actorId, { expectedRevision, command });
    }

    private async publishBuiltIn(realm: AuthRealmEntity, connectionKey: string, input: PublicationCommand, actorId: string, clientId: string) {
        const { realmKey, action, commandId, expectedRevision } = input;
        const connections = this.integrations.manager.getRepository(AuthConnectionEntity);
        const connection = await connections.findOne({ where: { connectionKey } });
        if (connectionKey !== USERNAME_PASSWORD_CONNECTION_KEY || connection?.driverKey !== "local-password" ||
            connection.integrationId != null || connection.archivedAt) throw new ConflictException("AUTH_METHOD_UNAVAILABLE");

        const bindings = this.integrations.manager.getRepository(AuthRealmConnectionEntity);
        const bound = await bindings.find({ where: { connectionId: connection.connectionId } });
        const binding = bound.find(row => String(row.realmId) === String(realm.realmId));
        if (!binding) throw new NotFoundException("AUTH_PUBLICATION_NOT_FOUND");
        const command = digest(actorId, clientId, "builtin", connectionKey, realmKey, commandId, expectedRevision, action);
        if (binding.lastPublicationCommand !== command) {
            if (binding.publicationRevision !== expectedRevision) throw new ConflictException("AUTH_PUBLICATION_CONFLICT");
            if (action === "enable" && !connection.enabled) {
                // Enabling the connection must not publish previously enabled bindings in other Realms.
                if (bound.some(row => row.enabled && String(row.realmId) !== String(realm.realmId))) {
                    throw new ConflictException("AUTH_PUBLICATION_CONFLICT");
                }
                await this.control.setConnectionStatus(connectionKey, true, actorId, "pause");
            }
        }
        return this.control.updateBinding(realmKey, connectionKey, { enabled: action === "enable",
            ...(action === "enable" ? {} : { sessionAction: action }) }, actorId, { expectedRevision, command });
    }

    private async requireSource(sourceKey: string) {
        const source = await this.integrations.findOne({ where: { integrationKey: sourceKey } });
        if (!source) throw new NotFoundException("AUTH_SOURCE_NOT_FOUND");
        if (source.providerKind !== "supabase" || !registrations.supabase.matches(source,
            String(source.publicConfig?.projectUrl ?? ""), this.callbackUrl())) throw new ConflictException("AUTH_SOURCE_CONFIGURATION_CONFLICT");
        return source;
    }

    private callbackUrl() {
        return new URL("/api/auth/callback", this.config.get<string>("AUTH_PUBLIC_ORIGIN") || this.oauth.issuer).href;
    }

    private sourceView(source: AuthProviderIntegrationEntity) {
        const snapshot = source.discoverySnapshot;
        return {
            sourceKey: source.integrationKey, integrationId: String(source.integrationId), providerKind: source.providerKind,
            displayName: source.displayName, enabled: source.enabled, runtimeKeyConfigured: !!source.credentialRef,
            projectUrl: source.providerKind === "supabase" ? source.publicConfig?.projectUrl : undefined,
            checkedAt: snapshot?.observedAt ?? null, validUntil: snapshot?.validUntil ?? null, status: snapshot?.connectionStatus ?? null,
        };
    }

    private realmView(realm: AuthRealmEntity) {
        return { realmKey: realm.realmKey, name: realm.name, identityDomainId: String(realm.identityDomainId), enabled: realm.enabled };
    }
}
