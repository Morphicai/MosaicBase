import { BadRequestException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash } from "crypto";
import { AuthProviderConnection } from "@optimus/auth-provider-contract";
import { Repository } from "typeorm";
import { AuthCredentialService } from "./auth-credential.service";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { oidcPublicConfig } from "./providers/generic-oidc.provider";
import { supabaseGoogleConfig } from "./providers/supabase-google.provider";
import { availableLocalPasswordPolicy, readLocalPasswordPolicy } from "./providers/local-password.provider";
import { assertGoogleMethodConfig } from "./providers/google-preset";
import { ProviderProbeRegistry } from "./onboarding/provider-probe.registry";

/** Shared effective configuration and login admission. Management health is observation only. */
@Injectable()
export class AuthProviderSourceService {
    constructor(
        @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>,
        @InjectRepository(AuthProviderIntegrationEntity) private readonly integrations: Repository<AuthProviderIntegrationEntity>,
        private readonly credentials: AuthCredentialService,
        @Optional() private readonly probes?: ProviderProbeRegistry,
    ) {}

    async resolve(row: AuthConnectionEntity, options: { trialOnly?: boolean; binding?: AuthRealmConnectionEntity } = {}): Promise<AuthProviderConnection> {
        if (!row.enabled || row.archivedAt) throw new NotFoundException("Auth connection is disabled or archived");
        const integration = row.integrationId ? await this.integrations.findOne({ where: { integrationId: row.integrationId } }) : null;
        if (row.integrationId && (!integration || !integration.enabled)) throw new NotFoundException("Auth integration is disabled or unavailable");
        const common = integration?.publicConfig || {};
        const local = row.publicConfig || {};
        for (const field of ["issuer", "clientId", "redirectUri", "discoveryUrl", "jwksUrl", "projectUrl"]) {
            if (common[field] !== undefined && local[field] !== undefined && common[field] !== local[field]) {
                throw new BadRequestException("Connection cannot override the integration identity source: " + field);
            }
        }
        const publicConfig = { ...common, ...local };
        const credentialRef = row.credentialRef || integration?.credentialRef;
        const version = row.credentialRef ? row.credentialVersion : integration?.credentialVersion;
        const upstreamRevision = integration?.discoverySnapshot?.settingsMethodRevisions?.[row.upstreamMethodKey];
        const fingerprint = sourceFingerprint(row, publicConfig, credentialRef, version, integration?.sessionVersion, upstreamRevision);
        const snapshot = integration?.discoverySnapshot;
        const method = Array.isArray(snapshot?.methods) ? (snapshot.methods as any[]).find(item => item.methodKey === row.upstreamMethodKey) : null;
        if (method?.upstreamState === "disabled" || method?.upstreamState === "unknown" && method?.lastKnownUpstreamState === "disabled") throw new BadRequestException("upstream_method_disabled");
        if (options.binding?.bindingConfig?.requireFreshManagementCheck === true) {
            const observed = integration?.lastDiscoveredAt?.getTime();
            if (!observed || observed < Date.now() - 10*60_000 || integration?.syncStatus === "failed") throw new BadRequestException("management_check_stale");
        }
        if (!options.trialOnly && row.driverKey !== "local-password" &&
            (!row.readinessSnapshot?.lastSuccessfulAuthAt || row.readinessSnapshot.configFingerprint !== fingerprint)) {
            throw new BadRequestException("method_trial_required");
        }
        return { connectionId: String(row.connectionId), connectionKey: row.connectionKey, driverKey: row.driverKey,
            integrationId: row.integrationId ? String(row.integrationId) : undefined, configFingerprint: fingerprint,
            publicConfig, secrets: credentialRef ? await this.credentials.resolve(credentialRef) : undefined };
    }

    async recordSuccessfulAuth(row: AuthConnectionEntity, fingerprint: string): Promise<void> {
        const readinessSnapshot = { ...row.readinessSnapshot, configFingerprint: fingerprint,
            lastSuccessfulAuthAt: new Date().toISOString(), lastCheckAt: new Date().toISOString(), status: "passed", reasonCode: null };
        await this.connections.update({ connectionId: row.connectionId }, { readinessSnapshot });
        row.readinessSnapshot = readinessSnapshot;
    }

    async check(row: AuthConnectionEntity): Promise<Record<string, unknown>> {
        try {
            const source = await this.resolve(row, { trialOnly: true });
            if (row.driverKey === "generic-oidc") oidcPublicConfig(source);
            if (row.driverKey === "local-password" && !availableLocalPasswordPolicy(readLocalPasswordPolicy(source))) throw new BadRequestException("当前登录入口没有已就绪的登录标识类型");
            if (row.methodKind === "google" && row.driverKey === "generic-oidc") {
                assertGoogleMethodConfig(source.publicConfig);
                if (!source.secrets?.clientSecret) throw new BadRequestException("runtime_client_secret_missing");
            }
            if (row.driverKey === "supabase-google") {
                supabaseGoogleConfig(source.publicConfig);
                if (!source.secrets?.publishableKey) throw new BadRequestException("runtime_publishable_key_missing");
            }
            const probe = this.probes?.has(row.driverKey) ? await this.probes.probe(row.driverKey, source, { integrationKey: row.integrationId ? String(row.integrationId) : undefined }) : null;
            const ready = row.driverKey === "local-password" || row.readinessSnapshot?.configFingerprint === source.configFingerprint && !!row.readinessSnapshot?.lastSuccessfulAuthAt;
            return { configuration: "passed", signIn: ready ? "passed" : "pending", reasonCode: ready ? null : "method_trial_required",
                configFingerprint: source.configFingerprint, lastSuccessfulAuthAt: row.readinessSnapshot?.lastSuccessfulAuthAt || null, probe };
        } catch (error) { return { configuration: "failed", signIn: "unavailable", reasonCode: error instanceof Error ? error.message : "source_unavailable" }; }
    }
}

export function sourceFingerprint(row: AuthConnectionEntity, publicConfig = row.publicConfig || {}, credentialRef = row.credentialRef,
    credentialVersion = row.credentialVersion, integrationSessionVersion = 1, upstreamRevision?: string): string {
    return createHash("sha256").update(stableJson({ driverKey: row.driverKey, publicConfig, credentialRef: credentialRef || null,
        credentialVersion: credentialVersion || 1, sessionVersion: row.sessionVersion || 1, integrationSessionVersion, ...(upstreamRevision ? { upstreamRevision } : {}), sessionPolicy: row.sessionPolicy || null, integrationId: row.integrationId ? String(row.integrationId) : null })).digest("hex");
}
function stableJson(value: unknown): string {
    if (!value || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
}
