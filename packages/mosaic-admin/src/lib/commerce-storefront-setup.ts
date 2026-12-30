import { commerceReservationKey, COMMERCE_CHECKOUT_RESERVATION_PREFIX as PAY_KEY_PREFIX,
    COMMERCE_SHOP_RESERVATION_PREFIX as SHOP_KEY_PREFIX } from "@mosaic-base/common/dist/utils/commerce-reservation";
import { matchShellReservedRoute, parseRoutePattern } from "@mosaic-base/common";
import { matches } from "@mosaic-base/permission";
import type { AdminSelf } from "./contracts";
import { core, CoreError, publicOrigin } from "./core";
import { adminPlaneProxy, type EmbedSession } from "./embed";
import type { ServiceEntry } from "./service-management";

const slug = /^[a-z][a-z0-9-]{0,49}$/;
const identityKey = /^[a-z][a-z0-9-]{0,63}$/;
const pageRoot = /^\/[a-z][a-z0-9-]{0,49}$/;

function validReturnPath(value: unknown, root: string) {
    if (value === undefined || value === null || value === "") return true;
    if (typeof value !== "string" || value.length > 255 || !value.startsWith("/") ||
        value.startsWith(root + "/") || matchShellReservedRoute(value)) return false;
    const segments = value.slice(1).split("/");
    return segments.filter(part => part === "{orderNo}").length === 1 &&
        segments.every(part => part === "{orderNo}" || /^[a-zA-Z0-9_-]+$/.test(part));
}

const permissions = ["platform:service:read", "platform:service:write", "order-service:application:write"];
type PendingReservation = {
    key: string;
    role: "shop" | "checkout";
    path: string;
    pathPattern: string;
    id: number | undefined;
    configurationRevision: number | undefined;
    boundAppKey: string | null;
    bindingStarted?: boolean;
};

function toPendingReservation(entry: ServiceEntry, items: CommerceApp[]): PendingReservation | null {
    if (entry.enabled !== false || entry.entryType !== "zone" || entry.trustLevel !== "first-party") return null;
    const isCheckout = entry.key.startsWith(PAY_KEY_PREFIX);
    const isShop = entry.key.startsWith(SHOP_KEY_PREFIX);
    if (!isCheckout && !isShop) return null;
    if (!entry.pathPattern?.endsWith("/*")) return null;
    const target = entry.gatewayTargets?.page;
    const expectedBasePath = isCheckout ? "/checkout" : "/storefront";
    if (target?.serviceKey !== "order-service" || target.basePath !== expectedBasePath) return null;
    const path = entry.pathPattern.slice(0, -2);
    if (!pageRoot.test(path)) return null;
    const bound = items.find(app => (isCheckout ? app.checkoutPath === path : app.shopPath === path));
    return {
        key: entry.key,
        role: isCheckout ? "checkout" : "shop",
        path,
        pathPattern: entry.pathPattern,
        id: entry.id,
        configurationRevision: entry.configurationRevision,
        boundAppKey: bound?.appKey ?? null,
        ...(entry.commerceBindingStarted && { bindingStarted: true }),
    };
}

function listPendingReservations(services: ServiceEntry[], items: CommerceApp[]): PendingReservation[] {
    return services.flatMap(entry => {
        const pending = toPendingReservation(entry, items);
        return pending ? [pending] : [];
    });
}

function isOwnedReservation(
    zone: ServiceEntry,
    key: string,
    pageTarget: { serviceKey: string; basePath: string },
    checkout: boolean,
    scope: string,
    path: string,
    appKey: string,
    items: CommerceApp[],
) {
    if (zone.enabled !== false || zone.entryType !== "zone" || zone.key !== key) return false;
    if (zone.trustLevel !== "first-party" || zone.portalVisibility === "mapped-only" ||
        Object.keys(zone.gatewayTargets ?? {}).length !== 1) return false;
    if (zone.gatewayTargets?.page?.serviceKey !== pageTarget.serviceKey) return false;
    if (zone.gatewayTargets?.page?.basePath !== pageTarget.basePath) return false;
    if (checkout && (zone.scope || scope) !== scope) return false;
    return !items.some(item => item.appKey !== appKey && (checkout ? item.checkoutPath === path : item.shopPath === path));
}

function matchesActivationContract(
    entry: ServiceEntry,
    reservation: ServiceEntry,
    pathPattern: string,
    pageTarget: { serviceKey: string; basePath: string },
) {
    return entry.entryType === "zone" &&
        entry.baseUrl === reservation.baseUrl &&
        (entry.scope ?? "") === (reservation.scope ?? "") &&
        (entry.portalVisibility ?? "primary") === (reservation.portalVisibility ?? "primary") &&
        entry.pathPattern === pathPattern &&
        entry.trustLevel === "first-party" &&
        entry.gatewayTargets?.page?.serviceKey === pageTarget.serviceKey &&
        entry.gatewayTargets?.page?.basePath === pageTarget.basePath;
}

type Application = {
    applicationKey: string;
    name: string;
    sessionIssuerRef: string;
    enabled: boolean;
    realms: { realmKey: string; name: string; enabled: boolean }[];
};

type CommerceApp = {
    appKey: string;
    applicationKey: string | null;
    realmKey: string;
    shopPath: string | null;
    shopScope: string | null;
    checkoutPath?: string | null;
    checkoutReturnPath?: string | null;
    publicOrigin: string;
    revision: number;
    currencies: string[];
    defaultCurrency: string;
    locales: string[];
    defaultLocale: string;
    serviceKeys: string[];
    adminIds: string[];
    salesEnabled: boolean;
};

function reply(status: number, data: object, msg?: string) {
    return Response.json({ code: status, data, msg }, { status, headers: { "Cache-Control": "no-store" } });
}

function portalOrigin() {
    const url = new URL(process.env.MOSAIC_PORTAL_PUBLIC_URL || "");
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Missing Portal origin");
    return url.origin;
}

async function applications(token: string) {
    const result = await core<Application[]>("auth/control/applications", token);
    return result.filter(item => item.enabled && item.sessionIssuerRef === "client-session")
        .map(({ applicationKey, name, realms }) => ({
            applicationKey, name,
            realms: realms.filter(realm => realm.enabled).map(({ realmKey, name }) => ({ realmKey, name })),
        })).filter(item => item.realms.length > 0);
}

async function callCommerce<T>(session: EmbedSession, path: string[], body?: object) {
    const response = await adminPlaneProxy(new Request(publicOrigin(), {
        method: body ? "PUT" : "GET",
        headers: {
            authorization: "Bearer " + session.token,
            ...(body && { "Content-Type": "application/json" }),
        },
        body: body && JSON.stringify(body),
    }), "commerce", ["v1", "app-settings", ...path]);
    if (!response.ok) throw new CoreError(response.status >= 500 ? "unavailable" : "validation", response.status);
    const result = await response.json();
    if (result.code !== 200) throw new CoreError("unavailable", 502);
    return result.data as T;
}

export async function commerceStorefrontSetup(request: Request, token: string, user: AdminSelf, session: EmbedSession) {
    if (user.type !== 0 || !permissions.every(permission => user.perms.some(held => matches(held, permission)))) {
        return reply(403, {}, "forbidden");
    }
    if (request.method !== "GET" && request.method !== "POST" && request.method !== "DELETE") return reply(405, {}, "method");
    try {
        const origin = portalOrigin();
        if (request.method === "GET") {
            const [choices, { items }, services] = await Promise.all([
                applications(token),
                callCommerce<{ items: CommerceApp[] }>(session, []),
                core<ServiceEntry[]>("system/services", token),
            ]);
            return reply(200, {
                applications: choices,
                publicOrigin: origin,
                pendingReservations: listPendingReservations(services, items),
            });
        }
        if (request.headers.get("origin") !== publicOrigin()) return reply(403, {}, "forbidden");
        if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(400, {}, "validation");
        const raw = await request.text();
        if (raw.length > 4096) return reply(400, {}, "validation");
        let input: Record<string, unknown>;
        try { input = JSON.parse(raw); }
        catch { return reply(400, {}, "validation"); }
        if (request.method === "DELETE") {
            const { appKey, key, expectedRevision, expectedServiceId } = input ?? {};
            if (typeof appKey !== "string" || !slug.test(appKey) ||
                typeof key !== "string" || !slug.test(key) ||
                typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
                typeof expectedServiceId !== "number" || !Number.isSafeInteger(expectedServiceId) || expectedServiceId < 0) {
                return reply(400, {}, "validation");
            }
            const shopKey = commerceReservationKey(appKey, false);
            const payKey = commerceReservationKey(appKey, true);
            if (key !== shopKey && key !== payKey) {
                return reply(409, {}, "releaseConflict");
            }
            const isCheckout = key === payKey;
            const expectedBasePath = isCheckout ? "/checkout" : "/storefront";
            const [{ items }, services] = await Promise.all([
                callCommerce<{ items: CommerceApp[] }>(session, []),
                core<ServiceEntry[]>("system/services", token),
            ]);
            const zone = services.find(entry => entry.key === key);
            const rootPath = zone?.pathPattern?.endsWith("/*") ? zone.pathPattern.slice(0, -2) : null;
            const bound = Boolean(rootPath && items.some(item => isCheckout ? item.checkoutPath === rootPath : item.shopPath === rootPath));
            if (!zone || zone.enabled !== false || zone.entryType !== "zone" ||
                zone.trustLevel !== "first-party" ||
                zone.gatewayTargets?.page?.serviceKey !== "order-service" ||
                zone.gatewayTargets?.page?.basePath !== expectedBasePath ||
                zone.id !== expectedServiceId ||
                zone.configurationRevision !== expectedRevision || zone.commerceBindingStarted ||
                bound) {
                return reply(409, {}, "releaseConflict");
            }
            try {
                await core(`system/services/${encodeURIComponent(key)}`, token, "DELETE", {
                    expectedRevision,
                    expectedServiceId,
                });
            } catch (error) {
                if (error instanceof CoreError && [404, 409].includes(error.status)) return reply(409, {}, "releaseConflict");
                throw error;
            }
            return reply(200, { released: key });
        }
        const { appKey, applicationKey, realmKey, expectedRevision, approved } = input ?? {};
        const tradingOnly = input?.tradingOnly === true;
        const checkout = !tradingOnly && input?.checkoutPath !== undefined;
        const rawPath = tradingOnly ? null : checkout ? input.checkoutPath : input?.shopPath;
        const path = typeof rawPath === "string" ? rawPath : null;
        if (approved !== true || typeof appKey !== "string" || !slug.test(appKey) ||
            typeof applicationKey !== "string" || !identityKey.test(applicationKey) ||
            typeof realmKey !== "string" || !identityKey.test(realmKey) ||
            (tradingOnly
                ? input.shopPath !== undefined || input.checkoutPath !== undefined || input.checkoutReturnPath !== undefined
                : !path || !pageRoot.test(path) || matchShellReservedRoute(path) ||
                    (checkout ? input.shopPath !== undefined || !validReturnPath(input.checkoutReturnPath, path) : input.checkoutReturnPath !== undefined)) ||
            typeof expectedRevision !== "number" ||
            !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
            return reply(400, {}, "validation");
        }

        const scope = path ? path.slice(1) : null;
        const pageTarget = { serviceKey: "order-service", basePath: checkout ? "/checkout" : "/storefront" };
        if (checkout && !origin.startsWith("https://") && !["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname)) {
            return reply(400, {}, "validation");
        }
        for (let attempt = 0; ; attempt++) {
            const [choices, { items }, services] = await Promise.all([
                applications(token),
                callCommerce<{ items: CommerceApp[] }>(session, []),
                core<ServiceEntry[]>("system/services", token),
            ]);
            if (!choices.some(app => app.applicationKey === applicationKey && app.realms.some(realm => realm.realmKey === realmKey))) {
                return reply(400, {}, "invalidIdentity");
            }
            const current = items.find(app => app.appKey === appKey);
            const existingPath = tradingOnly ? null : checkout ? current?.checkoutPath : current?.shopPath;
            if (current && ((current.applicationKey && current.applicationKey !== applicationKey) ||
                current.realmKey !== realmKey || (existingPath && existingPath !== path))) {
                return reply(409, {}, "configurationChanged");
            }

            const order = services.find(entry => entry.key === "order-service");
            if (!order || order.enabled === false || order.trustLevel !== "first-party") return reply(409, {}, "orderServiceUnavailable");
            if (tradingOnly) {
                const ready = current?.applicationKey === applicationKey && current.realmKey === realmKey && current.publicOrigin === origin;
                const result = { url: origin };
                if (ready) return reply(200, result);
                if ((current?.revision ?? 0) !== expectedRevision) return reply(409, {}, "configurationChanged");
                if (current?.serviceKeys.some(serviceKey => !services.some(service => service.key === serviceKey && service.enabled !== false))) {
                    return reply(409, {}, "serviceBindingUnavailable");
                }
                try {
                    await callCommerce(session, [appKey], {
                        expectedRevision, applicationKey, realmKey, publicOrigin: origin,
                        ...(current?.shopPath && current.shopScope ? { shopPath: current.shopPath, shopScope: current.shopScope } : {}),
                        ...(current?.checkoutPath ? { checkoutPath: current.checkoutPath, checkoutReturnPath: current.checkoutReturnPath ?? null } : {}),
                        adminIds: current?.adminIds ?? [user.id],
                        serviceKeys: current?.serviceKeys ?? [],
                        locales: current?.locales ?? ["en", "zh-CN"],
                        defaultLocale: current?.defaultLocale ?? "en",
                        currencies: current?.currencies ?? ["USD"],
                        defaultCurrency: current?.defaultCurrency ?? "USD",
                        salesEnabled: current?.salesEnabled ?? false,
                    });
                } catch (error) {
                    if (error instanceof CoreError && error.status === 409 && attempt === 0) continue;
                    return reply(error instanceof CoreError ? error.status : 503, {}, "bindingFailed");
                }
                return reply(200, result);
            }
            if (!path || !scope) return reply(400, {}, "validation");

            const pathPattern = path! + "/*";
            // Concurrent approvals for the same App contend on one catalog record per page role.
            const key = commerceReservationKey(appKey, checkout);
            const zone = services.find(entry => entry.entryType === "zone" && entry.pathPattern === pathPattern);
            let ownedReservation = false;
            let reservedRecord: ServiceEntry | undefined = zone;
            if (zone) {
                if (zone.enabled !== false) {
                    if (zone.portalVisibility === "mapped-only" ||
                        zone.gatewayTargets?.page?.serviceKey !== pageTarget.serviceKey ||
                        zone.gatewayTargets?.page?.basePath !== pageTarget.basePath ||
                        (checkout && (zone.trustLevel !== "first-party" || (zone.scope || scope) !== scope))) {
                        return reply(409, {}, "routeConflict");
                    }
                } else if (isOwnedReservation(zone, key, pageTarget, checkout, scope, path, appKey, items)) {
                    ownedReservation = true;
                } else {
                    return reply(409, {}, "routeConflict");
                }
            }
            const shopPath = checkout ? current?.shopPath : path;
            const shopScope = checkout ? current?.shopScope : zone?.scope || scope;
            const checkoutPath = checkout ? path : current?.checkoutPath;
            const checkoutReturnPath = input.checkoutReturnPath === undefined ? current?.checkoutReturnPath ?? null
                : input.checkoutReturnPath || null;
            // A first setup must not take over an existing namespace or publish another app accidentally.
            const overlaps = services.some(entry => {
                if (entry === zone || entry.entryType !== "zone" || !entry.pathPattern) return false;
                const pattern = parseRoutePattern(entry.pathPattern);
                const first = pattern?.segments[0];
                const asset = scope + "-static";
                return first && (first.kind !== "static" || first.value === scope ||
                    first.value === asset || pattern.assetCompanion?.startsWith(path + "/"));
            });
            const collidingKey = !zone ? services.find(entry => entry.key === key) : undefined;
            if (collidingKey) {
                const pendingReservation = toPendingReservation(collidingKey, items);
                return reply(
                    409,
                    pendingReservation && !pendingReservation.boundAppKey ? { pendingReservation } : {},
                    "routeConflict",
                );
            }
            if (overlaps ||
                (!checkout && items.some(app => app.appKey !== appKey && app.shopScope === shopScope &&
                    (!zone || app.shopPath !== shopPath || app.publicOrigin !== origin)))) {
                return reply(409, {}, "routeConflict");
            }
            const ready = current?.applicationKey === applicationKey && current.realmKey === realmKey && current.shopPath === shopPath &&
                current.shopScope === shopScope && current.publicOrigin === origin && current.checkoutPath === checkoutPath &&
                (current.checkoutReturnPath ?? null) === checkoutReturnPath;
            const result = { url: new URL(checkout ? path : path + "?" + new URLSearchParams({ app: appKey }), origin).href };
            if (zone && zone.enabled !== false && ready) return reply(200, result);
            if (!ready && (current?.revision ?? 0) !== expectedRevision) return reply(409, {}, "configurationChanged");
            if (current?.serviceKeys.some(serviceKey => !services.some(service => service.key === serviceKey && service.enabled !== false))) {
                return reply(409, {}, "serviceBindingUnavailable");
            }

            if (!zone) {
                try {
                    const created = await core<{ id?: number; configurationRevision?: number }>("system/services", token, "POST", {
                        key, name: (checkout ? "Commerce checkout" : "Commerce storefront") + " (" + scope + ")", baseUrl: order.baseUrl,
                        entryType: "zone", pathPattern, enabled: false, trustLevel: "first-party", grants: [],
                        gatewayTargets: { page: pageTarget },
                    });
                    ownedReservation = true;
                    reservedRecord = {
                        key,
                        name: (checkout ? "Commerce checkout" : "Commerce storefront") + " (" + scope + ")",
                        baseUrl: order.baseUrl,
                        entryType: "zone",
                        pathPattern,
                        enabled: false,
                        trustLevel: "first-party",
                        grants: [],
                        gatewayTargets: { page: pageTarget },
                        ...(created?.id !== undefined ? { id: created.id } : {}),
                        ...(created?.configurationRevision !== undefined ? { configurationRevision: created.configurationRevision } : {}),
                    };
                } catch (error) {
                    if (error instanceof CoreError && [400, 409].includes(error.status)) {
                        if (attempt === 0) continue;
                        return reply(409, {}, "routeConflict");
                    }
                    throw error;
                }
            }

            if (!ready) {
                try {
                    await callCommerce(session, [appKey], {
                        expectedRevision, applicationKey, realmKey, publicOrigin: origin,
                        ...(shopPath ? { shopPath, shopScope } : {}),
                        ...(checkoutPath ? { checkoutPath, checkoutReturnPath } : {}),
                        adminIds: current?.adminIds ?? [user.id],
                        serviceKeys: current?.serviceKeys ?? [],
                        locales: current?.locales ?? ["en", "zh-CN"],
                        defaultLocale: current?.defaultLocale ?? "en",
                        currencies: current?.currencies ?? ["USD"],
                        defaultCurrency: current?.defaultCurrency ?? "USD",
                        salesEnabled: current?.salesEnabled ?? false,
                    });
                } catch (error) {
                    if (error instanceof CoreError && error.status === 409 && attempt === 0) continue;
                    const pendingReservation = ownedReservation && reservedRecord
                        ? {
                            key,
                            role: checkout ? "checkout" : "shop",
                            path,
                            pathPattern,
                            id: reservedRecord.id,
                            configurationRevision: reservedRecord.configurationRevision,
                            boundAppKey: null,
                        }
                        : undefined;
                    return reply(
                        error instanceof CoreError ? error.status : 503,
                        pendingReservation ? { pendingReservation } : {},
                        "bindingFailed",
                    );
                }
            }

            if (ownedReservation) {
                const refreshed = await core<ServiceEntry[]>("system/services", token);
                const fresh = refreshed.find(entry => entry.key === key);
                if (!reservedRecord?.id || !reservedRecord.configurationRevision || !fresh ||
                    fresh.id !== reservedRecord.id || !matchesActivationContract(fresh, reservedRecord, pathPattern, pageTarget)) {
                    return reply(409, {}, "activationConflict");
                }
                if (fresh.enabled === true && fresh.configurationRevision === reservedRecord.configurationRevision + 1)
                    return reply(200, result);
                if (fresh.configurationRevision !== reservedRecord.configurationRevision || fresh.enabled !== false)
                    return reply(409, {}, "activationConflict");
                const pendingReservation: PendingReservation = {
                    key,
                    role: checkout ? "checkout" : "shop",
                    path,
                    pathPattern,
                    id: fresh.id,
                    configurationRevision: fresh.configurationRevision,
                    boundAppKey: appKey,
                };
                try {
                    await core(`system/services/${encodeURIComponent(key)}`, token, "PUT", {
                        name: fresh.name,
                        baseUrl: order.baseUrl,
                        entryType: "zone",
                        pathPattern,
                        enabled: true,
                        trustLevel: "first-party",
                        grants: fresh.grants ?? [],
                        gatewayTargets: { page: pageTarget },
                        expectedRevision: reservedRecord.configurationRevision,
                        expectedServiceId: reservedRecord.id,
                    });
                } catch (error) {
                    if (error instanceof CoreError && error.status === 409) {
                        const rechecked = await core<ServiceEntry[]>("system/services", token);
                        const latest = rechecked.find(entry => entry.key === key);
                        if (latest && latest.enabled === true && latest.id === reservedRecord.id &&
                            latest.configurationRevision === reservedRecord.configurationRevision + 1 &&
                            matchesActivationContract(latest, reservedRecord, pathPattern, pageTarget)) {
                            return reply(200, result);
                        }
                        return reply(409, { pendingReservation }, "activationFailed");
                    }
                    return reply(error instanceof CoreError ? error.status : 503, { pendingReservation }, "activationFailed");
                }
            }
            return reply(200, result);
        }
    } catch (error) {
        return reply(error instanceof CoreError ? error.status : 503, {}, "unavailable");
    }
}
