import type { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Request, Response } from "express";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { MOSAIC_PAGE_MOUNT_HEADER, parseMosaicPageMount } from "@mosaic-base/common/dist/utils/mosaic-link";
import { findBestRouteMatch, type RouteEntryLike } from "@mosaic-base/common/dist/utils/route-pattern";
import { joinPortalPath } from "@mosaic-base/common/dist/utils/portal-origin";
import { readSelectedBrowserRegistry, readRequestLocale } from "@mosaic-base/shell/bootstrap";
import type { CommerceAccess } from "./business/commerce/commerce.access";

function shopMount(req: Request, fallback: string): string {
    const prefix = req.get("x-mosaic-portal-mount");
    return prefix && /^\/(?:[a-z0-9_][a-z0-9._-]*(?:\/[a-z0-9_][a-z0-9._-]*)*)?$/.test(prefix) ? prefix : fallback;
}

export function mountBuyerStorefront(app: NestExpressApplication, access: CommerceAccess, config: ConfigService) {
    const returnPaths = (config.get<string>("COMMERCE_SHOP_RETURN_PATHS") ?? "/").split(",").map(path => path.trim());
    if (returnPaths.some(path => !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/.test(path))) {
        throw new Error("Invalid COMMERCE_SHOP_RETURN_PATHS");
    }
    const directory = join(process.cwd(), "dist/shop");
    const apiBaseUrl = config.get<string>("MOSAIC_API_URL") || "http://localhost:8084/api";
    for (const path of ["/storefront", "/checkout"]) {
        app.useStaticAssets(join(directory, "assets"), { prefix: path + "/assets/", immutable: true, maxAge: "1y", index: false });
    }
    const router = app.getHttpAdapter();
    router.get("/storefront/config.json", async (req: Request, res: Response, next: (error: unknown) => void) => {
        try {
            const { primary: app, apps: shops } = await access.shopApplications(res.locals.commerceShopScope);
            if (!app?.shopPath) return res.sendStatus(404);
            const site = res.locals.commerceSite;
            const eligible = site ? shops.filter(shop => shop.appKey === site.appKey &&
                shop.realmKey === site.realmKey && shop.applicationKey === site.applicationKey) : shops;
            const selected = req.query.app === undefined ? eligible.find(shop => shop.appKey === (site?.appKey ?? app.appKey)) :
                eligible.find(shop => shop.appKey === req.query.app);
            if (!selected) return res.sendStatus(404);
            const siteLogin = Boolean(site?.resourceKey || site?.resourceKeys?.length);
            const publicOnly = Boolean(req.get("x-mosaic-portal-origin")) && !siteLogin;
            let primaryShopUrl: string | null = null;
            const page = parseMosaicPageMount(req.get(MOSAIC_PAGE_MOUNT_HEADER));
            if (publicOnly && page?.kind === "mount") {
                // An old primary path may now belong to a different app. Confirm current ownership before offering it.
                const entries = await fetch(apiBaseUrl + "/public/zone-routes", {
                    signal: AbortSignal.timeout(2000), redirect: "error",
                }).then(async response => response.ok ? (await response.json()).data as RouteEntryLike[] : [])
                    .catch(() => []);
                if (Array.isArray(entries) && findBestRouteMatch(app.shopPath, entries)?.key === page.zoneKey &&
                    findBestRouteMatch(app.shopPath + "/orders", entries)?.key === page.zoneKey)
                    primaryShopUrl = new URL(app.shopPath, selected.publicOrigin).href;
            }
            return res.set("Cache-Control", "no-store").json({
                shops: eligible.map(({ appKey }) => ({ appKey })),
                appKey: selected.appKey, realmKey: selected.realmKey, applicationKey: selected.applicationKey,
                shopPath: shopMount(req, app.shopPath), returnPaths,
                navigation: req.get("x-mosaic-portal-origin") ? {
                    origin: req.get("x-mosaic-portal-origin"), prefix: shopMount(req, app.shopPath),
                    original: req.get("x-mosaic-portal-zone-prefix") || app.shopPath,
                } : { primaryRoot: app.shopPath },
                publicOnly, siteLogin, primaryShopUrl,
            });
        } catch (error) { next(error); }
    });
    const render = async (req: Request, res: Response, page: "index" | "checkout", mount: string,
        login?: { realmKey?: string; applicationKey?: string; appKey?: string }) => {
        const [html, preference, browserRegistry] = await Promise.all([
            readFile(join(directory, page + ".html"), "utf8"),
            readRequestLocale({ apiBaseUrl, headers: { get: name => req.get(name) || null } }),
            readSelectedBrowserRegistry(apiBaseUrl).catch(() => null),
        ]);
        const localeMetadata = JSON.stringify(preference).replace(/</g, "\\u003c");
        const navigationMount = page === "index" ? parseMosaicPageMount(req.get(MOSAIC_PAGE_MOUNT_HEADER)) : undefined;
        const marker = page === "index" ? "/__MOSAIC_SHOP_MOUNT__" : "/__MOSAIC_CHECKOUT_MOUNT__";
        return res.set("Cache-Control", "no-store").type("html").send(html
            .replace('<html lang="en">', `<html lang="${preference.locale}">`)
            .replaceAll(marker + "/", joinPortalPath(mount, "/"))
            .replace(`content="${marker}"`, `content="${mount}"`)
            .replace('{"browserRegistry":null}', () => JSON.stringify(browserRegistry).replace(/</g, "\\u003c"))
            .replace('{"shopLocale":null}', () => localeMetadata)
            .replace('{"shopNavigation":null}', () => JSON.stringify(navigationMount ?? null).replace(/</g, "\\u003c"))
            .replace('{"checkoutLogin":null}', () => JSON.stringify({ checkoutLogin: login }).replace(/</g, "\\u003c")));
    };
    const index = async (req: Request, res: Response, next: (error: unknown) => void) => {
        try {
            const { primary: app } = await access.shopApplications(res.locals.commerceShopScope);
            if (!app?.shopPath || req.params.orderNo && !/^[a-f0-9-]{36}$/.test(req.params.orderNo)) return res.sendStatus(404);
            return await render(req, res, "index", shopMount(req, app.shopPath));
        } catch (error) { next(error); }
    };
    router.get("/storefront", index);
    router.get("/storefront/subscriptions", index);
    router.get("/storefront/orders", index);
    router.get("/storefront/orders/:orderNo", index);
    const checkout = async (req: Request, res: Response, next: (error: unknown) => void) => {
        try {
            const page = parseMosaicPageMount(req.get(MOSAIC_PAGE_MOUNT_HEADER));
            const mount = page?.kind === "mount" ? page.prefix : "/" + res.locals.commerceShopScope;
            if (!/^\/[a-z][a-z0-9-]{0,49}$/.test(mount) ||
                (req.params.sessionId && !/^[a-f0-9-]{36}$/i.test(req.params.sessionId))) return res.sendStatus(404);
            const login = await access.checkoutLogin(mount, req.params.sessionId);
            if (!login) return res.sendStatus(404);
            res.set({ "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" });
            return await render(req, res, "checkout", mount, login);
        } catch (error) { next(error); }
    };
    router.get("/checkout", checkout);
    router.get("/checkout/:sessionId", checkout);
}
