import { createHash } from "node:crypto";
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
    if (request.method !== "GET" && request.method !== "POST") return reply(405, {}, "method");
    try {
        const origin = portalOrigin();
        if (request.method === "GET") return reply(200, { applications: await applications(token), publicOrigin: origin });
        if (request.headers.get("origin") !== publicOrigin()) return reply(403, {}, "forbidden");
        if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(400, {}, "validation");
        const raw = await request.text();
        if (raw.length > 4096) return reply(400, {}, "validation");
        let input: Record<string, unknown>;
        try { input = JSON.parse(raw); }
        catch { return reply(400, {}, "validation"); }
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
            const key = (checkout ? "commerce-pay-" : "commerce-shop-") +
                appKey.slice(0, 23) + "-" + createHash("sha256").update(appKey).digest("hex").slice(0, 12);
            const zone = services.find(entry => entry.entryType === "zone" && entry.pathPattern === pathPattern);
            if (zone && (zone.enabled === false || zone.gatewayTargets?.page?.serviceKey !== pageTarget.serviceKey ||
                zone.gatewayTargets?.page?.basePath !== pageTarget.basePath ||
                (checkout && (zone.trustLevel !== "first-party" || (zone.scope || scope) !== scope)))) {
                return reply(409, {}, "routeConflict");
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
            if (overlaps || (!zone && services.some(entry => entry.key === key)) ||
                !checkout && items.some(app => app.appKey !== appKey && app.shopScope === shopScope &&
                    (!zone || app.shopPath !== shopPath || app.publicOrigin !== origin))) {
                return reply(409, {}, "routeConflict");
            }
            const ready = current?.applicationKey === applicationKey && current.shopPath === shopPath &&
                current.shopScope === shopScope && current.publicOrigin === origin && current.checkoutPath === checkoutPath &&
                (current.checkoutReturnPath ?? null) === checkoutReturnPath;
            const result = { url: new URL(checkout ? path : path + "?" + new URLSearchParams({ app: appKey }), origin).href };
            if (zone && ready) return reply(200, result);
            if ((current?.revision ?? 0) !== expectedRevision) return reply(409, {}, "configurationChanged");
            if (current?.serviceKeys.some(serviceKey => !services.some(service => service.key === serviceKey && service.enabled !== false))) {
                return reply(409, {}, "serviceBindingUnavailable");
            }

            if (!zone) {
                try {
                    await core("system/services", token, "POST", {
                        key, name: (checkout ? "Commerce checkout" : "Commerce storefront") + " (" + scope + ")", baseUrl: order.baseUrl,
                        entryType: "zone", pathPattern, enabled: true, trustLevel: "first-party", grants: [],
                        gatewayTargets: { page: pageTarget },
                    });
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
                    return reply(error instanceof CoreError ? error.status : 503, {}, "bindingFailed");
                }
            }
            return reply(200, result);
        }
    } catch (error) {
        return reply(error instanceof CoreError ? error.status : 503, {}, "unavailable");
    }
}
