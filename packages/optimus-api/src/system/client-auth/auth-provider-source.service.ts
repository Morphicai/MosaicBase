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
        const { source } = await this.resolveSplit(row, options);
        return source;
    }

    /**
     * 两段式解析(D8):protocolConfig 只含来源层协议键,凭据随其回落;policyConfig 是
     * Connection(方式)层消费策略原文。事务指纹只哈希协议段——纯策略变更不作废在途事务。
     */
    async resolveSplit(row: AuthConnectionEntity, options: { trialOnly?: boolean; binding?: AuthRealmConnectionEntity; existingSession?: boolean } = {}): Promise<{ source: AuthProviderConnection; protocolConfig: Record<string, unknown>; policyConfig: Record<string, unknown> }> {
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
        // 方式层消费策略键不参与协议段与事务指纹——loginDomains/ssoEnforced 的唯一权威在方式层。
        const policyConfig = { ...local };
        const protocolConfig = { ...publicConfig };
        delete protocolConfig.loginDomains;
        delete protocolConfig.ssoEnforced;
        const fingerprint = sourceFingerprint(row, protocolConfig, credentialRef, version, integration?.sessionVersion);
        const snapshot = integration?.discoverySnapshot;
        const method = Array.isArray(snapshot?.methods) ? (snapshot.methods as any[]).find(item => item.methodKey === row.upstreamMethodKey) : null;
        if (!options.existingSession && (method?.upstreamState === "disabled" || method?.upstreamState === "unknown" && method?.lastKnownUpstreamState === "disabled")) throw new BadRequestException("upstream_method_disabled");
        if (options.binding?.bindingConfig?.requireFreshInspection === true) {
            const observed = integration?.lastDiscoveredAt?.getTime();
            if (!observed || observed < Date.now() - 10*60_000 || snapshot?.connectionStatus !== 'ready' ||
                snapshot.configRevision !== integrationConfigRevision(integration)) throw new BadRequestException("provider_inspection_stale");
        }
        const source: AuthProviderConnection = { connectionId: String(row.connectionId), connectionKey: row.connectionKey, driverKey: row.driverKey,
            integrationId: row.integrationId ? String(row.integrationId) : undefined, configFingerprint: fingerprint,
            publicConfig, secrets: credentialRef ? await this.credentials.resolve(credentialRef) : undefined };
        return { source, protocolConfig, policyConfig };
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

    /**
     * methodKind 创建期推导(D9  live 验收加固):非集成来源且运行时方法种类唯一的 Driver
     * (feishu-web 等)可以唯一确定 methodKind;不推导则方式永远发布不了(绑定期才报
     * 「无公开方法描述符」,创建期无任何提示)。多方法 Driver 返回 null,由调用方显式指定。
     */
    defaultMethodKindForDriver(driverKey: string): string | null {
        const kinds = new Set(this.catalog.list()
            .filter((item) => item.driverKey === driverKey && item.sourceKind !== "integration")
            .flatMap((item) => Object.values(item.runtimeMethods || {}).map((method) => method.methodKind)));
        return kinds.size === 1 ? [...kinds][0]! : null;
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

/**
 * 事务/配置指纹(D8 白名单条款):publicConfig 入参必须是协议段配置(调用方负责剥离
 * loginDomains/ssoEnforced 等方式层策略键——resolve 内的 resolveSplit 已保证);本函数再按
 * 协议键白名单过滤一次作为纵深防御。协议配置(含凭据引用/版本与 SSO_IDP_LOCKED_FIELDS
 * 所属的 issuer/clientId/redirectUri)变更使在途事务失效;纯策略变更不误伤。
 */
const FINGERPRINT_PROTOCOL_KEYS = new Set([
    "issuer", "clientId", "redirectUri", "scope", "discoveryUrl", "jwksUrl",
    "audience", "accessTokenAudience", "maxAge", "algorithms", "projectUrl", "projectRef",
    "provider", "authMethod", "connection",
    // 驱动身份锚点(review 修复):feishu/微信等的 appId/subject/apiBaseUrl/credentialKind
    // 决定「同一个上游身份」的判定(feishu issuer 按 appId 分域、subject 选 union_id/open_id)。
    // 不入指纹=改这些键不作废在途事务、不被强制 SSO 锁定拦住,可静默改写 issuer/subject
    // 与既有绑定行的映射;故身份键与协议键同属指纹/锁定白名单。
    "appId", "subject", "apiBaseUrl", "credentialKind",
]);
export function sourceFingerprint(row: AuthConnectionEntity, publicConfig = row.publicConfig || {}, credentialRef = row.credentialRef,
    credentialVersion = row.credentialVersion, integrationSessionVersion = 1): string {
    const protocolConfig = Object.fromEntries(Object.entries(publicConfig).filter(([key]) => FINGERPRINT_PROTOCOL_KEYS.has(key)));
    return createHash("sha256").update(stableJson({ driverKey: row.driverKey, publicConfig: protocolConfig, credentialRef: credentialRef || null,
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
