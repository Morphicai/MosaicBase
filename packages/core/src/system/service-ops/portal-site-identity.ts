import { createHash } from "node:crypto";
import type { EntityManager } from "typeorm";
import { AuthApplicationEntity } from "../client-auth/entities/auth-application.entity";
import { AuthRealmEntity } from "../client-auth/entities/auth-realm.entity";
import { AuthIdentityDomainEntity } from "../client-auth/entities/auth-identity-domain.entity";
import type { PortalDomainConfiguration, PortalMount } from "./portal-domain-routing";
import { ServiceRegistryEntity } from "./service-registry.entity";
import type { ServiceRegistryService } from "./service-registry.service";

export type SiteCheckoutKind = "product" | "draft" | "order";
export type SiteDelegatedOperation = "quote" | "confirm" | "pay" | "retry" | "refresh" | "complete" | "cancel";

export interface SiteCheckoutDelegation {
    operations: SiteDelegatedOperation[];
    resourceKeys?: string[];
}

export interface SiteApi {
    zoneKey: string;
    appKey: string;
    scope: string;
    allow: string[];
    resourceKey?: string;
    resourceKeys?: string[];
    prefix?: string;
    checkoutKinds?: SiteCheckoutKind[];
    checkoutDelegation?: SiteCheckoutDelegation;
}

const VALID_CHECKOUT_KINDS = new Set<SiteCheckoutKind>(["product", "draft", "order"]);
const VALID_DELEGATED_OPERATIONS = new Set<SiteDelegatedOperation>([
    "quote", "confirm", "pay", "retry", "refresh", "complete", "cancel",
]);

export function validSiteResource(value: unknown): value is string {
    return typeof value === "string" && /^[a-zA-Z0-9_:-]{1,96}$/.test(value);
}

export function siteApi(value: unknown): SiteApi | undefined {
    if (!value || typeof value !== "object") return;
    const { zoneKey, appKey, scope, allow, resourceKey, resourceKeys, prefix, checkoutKinds, checkoutDelegation } = value as SiteApi;
    if (prefix !== undefined && (typeof prefix !== "string" || !/^\/(?:[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*)?$/.test(prefix))) return;
    if (resourceKey !== undefined && !validSiteResource(resourceKey)) return;
    if (resourceKeys !== undefined && (resourceKey !== undefined || !Array.isArray(resourceKeys) ||
        !resourceKeys.length || resourceKeys.length > 32 || !resourceKeys.every(validSiteResource) ||
        new Set(resourceKeys).size !== resourceKeys.length)) return;
    if (![zoneKey, appKey, scope].every(item => typeof item === "string" && /^[a-z][a-z0-9-]{0,49}$/.test(item)) ||
        !Array.isArray(allow) || !allow.length || allow.length > 40 ||
        !allow.every(rule => typeof rule === "string" && rule.length <= 240 &&
            /^(GET|POST|PATCH|PUT|DELETE) (?:\/(?:[A-Za-z0-9_-]+|:[a-z][a-zA-Z0-9]*))+$/.test(rule))) return;
    let normalizedKinds: SiteCheckoutKind[] | undefined;
    if (checkoutKinds !== undefined) {
        if (!Array.isArray(checkoutKinds) || !checkoutKinds.length || checkoutKinds.length > 3 ||
            !checkoutKinds.every((kind): kind is SiteCheckoutKind => typeof kind === "string" && VALID_CHECKOUT_KINDS.has(kind as SiteCheckoutKind)) ||
            new Set(checkoutKinds).size !== checkoutKinds.length) return;
        normalizedKinds = [...checkoutKinds].sort();
    }
    let normalizedDelegation: SiteCheckoutDelegation | undefined;
    if (checkoutDelegation !== undefined) {
        if (!checkoutDelegation || typeof checkoutDelegation !== "object") return;
        const { operations, resourceKeys: delegatedKeys } = checkoutDelegation;
        if (!Array.isArray(operations) || !operations.length || operations.length > VALID_DELEGATED_OPERATIONS.size ||
            !operations.every((op): op is SiteDelegatedOperation => typeof op === "string" && VALID_DELEGATED_OPERATIONS.has(op as SiteDelegatedOperation)) ||
            new Set(operations).size !== operations.length) return;
        const allowedResources = resourceKeys ?? (resourceKey ? [resourceKey] : []);
        let normalizedDelegatedKeys: string[] | undefined;
        if (delegatedKeys !== undefined) {
            if (!Array.isArray(delegatedKeys) || !delegatedKeys.length || delegatedKeys.length > 32 ||
                !delegatedKeys.every(key => validSiteResource(key) && allowedResources.includes(key)) ||
                new Set(delegatedKeys).size !== delegatedKeys.length) return;
            normalizedDelegatedKeys = [...delegatedKeys].sort();
        }
        normalizedDelegation = {
            operations: [...operations].sort(),
            ...(normalizedDelegatedKeys ? { resourceKeys: normalizedDelegatedKeys } : {}),
        };
    }
    // Keep the canonical shape of existing single-resource grants, including field order.
    return { zoneKey, appKey, scope, ...(prefix && { prefix }), ...(resourceKey && { resourceKey }),
        ...(resourceKeys && { resourceKeys: [...resourceKeys].sort() }), allow: [...new Set(allow)].sort(),
        ...(normalizedKinds && { checkoutKinds: normalizedKinds }),
        ...(normalizedDelegation && { checkoutDelegation: normalizedDelegation }) };
}

export function allowedSiteApi(api: SiteApi, method: string, path: string) {
    const segments = path.split("/");
    if (segments[1] !== "api" || segments[2] !== api.scope) return false;
    const parts = segments.slice(3);
    return api.allow.some(item => {
        const [verb, pattern] = item.split(" ");
        const expected = pattern.slice(1).split("/");
        return method === verb && parts.length === expected.length && expected.every((part, index) =>
            part === ":appKey" ? parts[index] === api.appKey : part.startsWith(":") ? /^[A-Za-z0-9_-]{1,128}$/.test(parts[index]) : part === parts[index]);
    });
}

/** Matches trailing-slash, HEAD-on-GET, or non-strict param variants of an approved site API operation so they never fall through to anonymous publicApis. */
export function matchesSiteApiRoute(api: SiteApi, method: string, path: string) {
    const normalized = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
    const segments = normalized.split("/");
    if (segments[1] !== "api" || segments[2] !== api.scope) return false;
    const parts = segments.slice(3);
    const effectiveMethod = method === "HEAD" ? "GET" : method;
    return api.allow.some(item => {
        const [verb, pattern] = item.split(" ");
        const expected = pattern.slice(1).split("/");
        return effectiveMethod === verb && parts.length === expected.length && expected.every((part, index) =>
            part === ":appKey" ? parts[index] === api.appKey : part.startsWith(":") ? Boolean(parts[index]) : part === parts[index]);
    });
}
export interface SiteIdentityRegistration {
    api?: SiteApi;
    applicationKey: string;
    realmKey: string;
    clientId: string;
    redirectUri: string;
    version: number;
    binding: string;
}

/** Only an explicit identity approval can create this snapshot. Navigation versions cannot restore it. */
export async function inspectSiteIdentity(
    config: PortalDomainConfiguration,
    identity: Pick<SiteIdentityRegistration, "applicationKey" | "realmKey" | "api">,
    registry: ServiceRegistryService,
    manager: EntityManager,
) {
    const { applicationKey, realmKey } = identity;
    if (!config.enabled || !config.origin.startsWith("https://") ||
        ![applicationKey, realmKey].every(key => typeof key === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(key))) return null;
    const application = await manager.getRepository(AuthApplicationEntity).findOne({ applicationKey, enabled: true });
    if (!application || application.sessionIssuerRef !== "client-session" || application.completionPolicyRef !== "client-jit") return null;
    const realm = await manager.getRepository(AuthRealmEntity).findOne({ applicationKey, realmKey, enabled: true });
    if (!realm) return null;
    const domain = await manager.getRepository(AuthIdentityDomainEntity).findOne({ identityDomainId: realm.identityDomainId, enabled: true });
    if (!domain) return null;
    const mounts = [config.defaultApp, ...config.mounts].filter((item): item is PortalMount => !!item && item.enabled !== false);
    if (!mounts.some(item => item.kind === "page")) return null;
    const { zones, byId } = await registry.portalDirectory(manager);
    const trusted = (row?: ServiceRegistryEntity | null) => {
        if (!row?.enabled || row.trustLevel !== "first-party") return null;
        const owner = row.declarationOwnerId != null ? byId.get(row.declarationOwnerId) : row;
        if (!owner?.enabled || owner.trustLevel !== "first-party") return null;
        return [row.id, row.configurationRevision, row.baseUrl, owner.id, owner.configurationRevision];
    };
    const sources: string[] = [];
    for (const mount of mounts) {
        const zone = zones.get(mount.zoneKey);
        if (!zone || zone.contract !== mount.contract) return null;
        const source = trusted(zone.row), target = trusted(zone.target);
        if (!source || !target) return null;
        // A new script source on the same origin changes the browser trust boundary.
        // A preferred flag or a public prefix change alone does not.
        sources.push(JSON.stringify([mount.kind, mount.zoneKey, zone.contract, source, target,
            mount.targetPrefix ?? mount.path, !!mount.companion, ...(mount.exact ? [true] : [])]));
    }
    const records = manager.getRepository(ServiceRegistryEntity);
    let boundApi: SiteApi | undefined;
    for (const path of config.publicReads) {
        const scope = path.split("/")[2];
        const route = await registry.resolveGatewayTarget(scope, "publicApi", manager);
        if (!route) return null;
        const source = trusted(await records.findOne({ where: { scope } }));
        const target = trusted(await registry.getRawByKey(route.serviceKey, manager));
        if (!source || !target) return null;
        sources.push(JSON.stringify(["publicApi", path, source, target, route.basePath]));
    }
    for (const rule of config.publicApis ?? []) {
        const route = await registry.resolveGatewayTarget(rule.scope, "publicApi", manager);
        if (!route) return null;
        const source = trusted(await records.findOne({ where: { scope: rule.scope } }));
        const target = trusted(await registry.getRawByKey(route.serviceKey, manager));
        if (!source || !target) return null;
        sources.push(JSON.stringify(["publicApiRule", rule.scope, rule.path, rule.methods, source, target, route.basePath]));
    }
    for (const delegation of config.protocolDelegations ?? []) {
        const zone = zones.get(delegation.zoneKey);
        if (!zone || zone.contract !== delegation.contract) return null;
        const source = trusted(zone.row), target = trusted(zone.target);
        if (!source || !target) return null;
        sources.push(JSON.stringify(["protocolDelegation", delegation.method, delegation.path, delegation.zoneKey,
            delegation.targetPath, zone.contract, source, target]));
    }
    if (identity.api) {
        const api = siteApi(identity.api);
        if (!api) return null;
        const entries = mounts.filter(m => m.kind === "page" && !m.exact && m.zoneKey === api.zoneKey && (!api.prefix || m.path === api.prefix));
        if (entries.length !== 1) return null;
        // Normalize field order before hashing, including when the sole mount was inferred.
        boundApi = siteApi({ ...api, prefix: entries[0].path })!;
        const target = await registry.resolveGatewayTarget(api.scope, "publicApi", manager);
        if (!target) return null;
        const owner = trusted(await records.findOne({ where: { scope: api.scope } }));
        const service = await registry.getRawByKey(target.serviceKey, manager);
        const source = trusted(service);
        if (!owner || !source || !service.grants?.includes("auth:introspect")) return null;
        sources.push(JSON.stringify([boundApi, owner, source, target.basePath]));
    }
    const extraBinding: unknown[] = [];
    if (config.sharedSiteAssets === false) extraBinding.push(["sharedSiteAssets", false]);
    if (config.publicApis?.length) extraBinding.push(["publicApis", [...config.publicApis].sort((a, b) =>
        a.scope.localeCompare(b.scope) || a.path.localeCompare(b.path))]);
    if (config.protocolDelegations?.length) extraBinding.push(["protocolDelegations", [...config.protocolDelegations].sort((a, b) =>
        a.path.localeCompare(b.path) || a.method.localeCompare(b.method))]);
    const binding = createHash("sha256").update(JSON.stringify([
        config.origin, application.applicationId, realm.realmId, domain.identityDomainId,
        application.updatedAt, realm.updatedAt, domain.updatedAt, process.env.MOSAIC_SITE_URL ?? "",
        applicationKey, realmKey, sources.sort(), [...config.capabilities].sort(), [...config.publicReads].sort(),
        ...extraBinding,
    ])).digest("hex");
    return { applicationKey, realmKey, ...(boundApi && { api: boundApi }), binding, redirectUri: config.origin + "/auth/site/callback" };
}
