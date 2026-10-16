import { BadRequestException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash } from "crypto";
import { AuthProviderConnection, assertProviderPublicMethod, ProviderPublicMethod } from "@mosaic-base/auth-provider-contract";
import { Repository } from "typeorm";
import { AuthCredentialService } from "./auth-credential.service";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { ProviderOnboardingRegistry } from "./onboarding/provider-onboarding.registry";

/** Shared effective configuration and login admission. Inspection health is observation only. */
@Injectable()
export class AuthProviderSourceService {
    constructor(
        @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>,
        @InjectRepository(AuthProviderIntegrationEntity) private readonly integrations: Repository<AuthProviderIntegrationEntity>,
        private readonly credentials: AuthCredentialService,
        @Optional() private readonly catalog: ProviderOnboardingRegistry = new ProviderOnboardingRegistry(),
    ) {}

    async resolve(row: AuthConnectionEntity, options: { trialOnly?: boolean; binding?: AuthRealmConnectionEntity; existingSession?: boolean } = {}): Promise<AuthProviderConnection> {
        if ((!row.enabled && !options.existingSession) || row.archivedAt) throw new NotFoundException("Auth connection is disabled or archived");
        const integration = row.integrationId ? await this.integrations.findOne({ where: { integrationId: row.integrationId } }) : null;
        if (row.integrationId && (!integration || !integration.enabled && !options.existingSession)) throw new NotFoundException("Auth integration is disabled or unavailable");
        const common = integration?.publicConfig || {};
        const local = row.publicConfig || {};
        for (const field of ["issuer", "clientId", "redirectUri", "discoveryUrl", "jwksUrl", "projectUrl"]) {
            if (common[field] !== undefined && local[field] !== undefined && common[field] !== local[field]) {
                throw new BadRequestException("Connection cannot override the integration identity source: " + field);
            }
        }
        const publicConfig = { ...common, ...local };
        delete publicConfig.identityEvidenceCapability;
        const evidenceCapability = integration ? this.catalog.get(integration.providerKind).manifest.identityEvidenceCapability : null;
        if (evidenceCapability) publicConfig.identityEvidenceCapability = evidenceCapability;
        const credentialRef = row.credentialRef || integration?.credentialRef;
        const version = row.credentialRef ? row.credentialVersion : integration?.credentialVersion;
        const fingerprint = sourceFingerprint(row, publicConfig, credentialRef, version, integration?.sessionVersion);
        const snapshot = integration?.discoverySnapshot;
        const method = Array.isArray(snapshot?.methods) ? (snapshot.methods as any[]).find(item => item.methodKey === row.upstreamMethodKey) : null;
        if (!options.existingSession && (method?.upstreamState === "disabled" || method?.upstreamState === "unknown" && method?.lastKnownUpstreamState === "disabled")) throw new BadRequestException("upstream_method_disabled");
        if (options.binding?.bindingConfig?.requireFreshInspection === true) {
            const observed = integration?.lastDiscoveredAt?.getTime();
            if (!observed || observed < Date.now() - 10*60_000 || snapshot?.connectionStatus !== 'ready' ||
                snapshot.configRevision !== integrationConfigRevision(integration)) throw new BadRequestException("provider_inspection_stale");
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
            const integration = row.integrationId ? await this.integrations.findOne({ where: { integrationId: row.integrationId } }) : null;
            const plugin = integration ? this.catalog.get(integration.providerKind) :
                this.catalog.list().filter(item => item.driverKey === row.driverKey && item.sourceKind !== 'integration')
                    .map(item => this.catalog.get(item.providerKind))[0] || this.catalog.get('oidc');
            const check = plugin.checkRuntime(source);
            if (check.configuration !== 'passed') return { configuration: 'failed', signIn: 'unavailable', reasonCode: check.reasonCode, message: check.message };
            const snapshot = integration?.discoverySnapshot;
            if (snapshot?.version === 5 && snapshot.connectionStatus === 'needs_setup') {
                const revision = integrationConfigRevision(integration);
                if (snapshot.configRevision === revision) return { configuration: 'failed', signIn: 'unavailable', reasonCode: (snapshot.issues as any[])?.[0]?.code || 'provider_needs_setup' };
            }
            const ready = row.driverKey === "local-password" || row.readinessSnapshot?.configFingerprint === source.configFingerprint && !!row.readinessSnapshot?.lastSuccessfulAuthAt;
            return { configuration: "passed", signIn: ready ? "passed" : "pending", reasonCode: ready ? null : "trial_optional",
                configFingerprint: source.configFingerprint, lastSuccessfulAuthAt: row.readinessSnapshot?.lastSuccessfulAuthAt || null };
        } catch (error) { return { configuration: "failed", signIn: "unavailable", reasonCode: error instanceof Error ? error.message : "source_unavailable" }; }
    }

    async describePublicMethod(row: AuthConnectionEntity, source: AuthProviderConnection): Promise<ProviderPublicMethod | null> {
        const integration = row.integrationId ? await this.integrations.findOne({ where: { integrationId: row.integrationId } }) : null;
        const candidates = this.catalog.list().filter(item => item.driverKey === row.driverKey && item.sourceKind !== 'integration' &&
            Object.values(item.runtimeMethods || {}).some(method => method.methodKind === row.methodKind));
        if (!integration && candidates.length !== 1 && row.driverKey !== 'generic-oidc') return null;
        const plugin = integration ? this.catalog.get(integration.providerKind) : candidates.length === 1 ? this.catalog.get(candidates[0].providerKind) : this.catalog.get('oidc');
        if (plugin.checkRuntime(source).configuration !== 'passed') return null;
        const observed = Array.isArray(integration?.discoverySnapshot?.methods) ? (integration.discoverySnapshot.methods as any[]).find(method => method.methodKey === row.upstreamMethodKey) : null;
        const descriptor = plugin.describePublicMethod(source, { kind: row.methodKind, methodKey: row.upstreamMethodKey, displayName: row.displayName,
            capabilities: observed?.capabilities, slug: observed?.slug, icon: observed?.icon, logo: observed?.logo });
        if (!descriptor) return null;
        assertProviderPublicMethod(descriptor);
        if (descriptor.credentialRequest && descriptor.credentialRequest.connectionKey !== row.connectionKey) throw new BadRequestException('Public method scope mismatch');
        return { ...descriptor, name: descriptor.name, icon: descriptor.icon || descriptor.slug };
    }
}

export function sourceFingerprint(row: AuthConnectionEntity, publicConfig = row.publicConfig || {}, credentialRef = row.credentialRef,
    credentialVersion = row.credentialVersion, integrationSessionVersion = 1): string {
    return createHash("sha256").update(stableJson({ driverKey: row.driverKey, publicConfig, credentialRef: credentialRef || null,
        credentialVersion: credentialVersion || 1, sessionVersion: row.sessionVersion || 1, integrationSessionVersion, sessionPolicy: row.sessionPolicy || null, integrationId: row.integrationId ? String(row.integrationId) : null })).digest("hex");
}
export function integrationConfigRevision(row: Pick<AuthProviderIntegrationEntity, 'publicConfig' | 'credentialRef' | 'credentialVersion'> & { discoverySnapshot?: Record<string, unknown> | null }): string {
    return createHash('sha256').update(stableJson({ publicConfig: row.publicConfig, credentialRef: row.credentialRef, credentialVersion: row.credentialVersion,
        inspectionGeneration: row.discoverySnapshot?.inspectionGeneration || null })).digest('hex');
}
function stableJson(value: unknown): string {
    if (!value || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
}
