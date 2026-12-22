import type { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Request, Response } from "express";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import type { CommerceAccess } from "./business/commerce/commerce.access";

export function mountBuyerStorefront(app: NestExpressApplication, access: CommerceAccess, config: ConfigService) {
    const returnPaths = (config.get<string>("COMMERCE_SHOP_RETURN_PATHS") ?? "/").split(",").map(path => path.trim());
    if (returnPaths.some(path => !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/.test(path))) {
        throw new Error("Invalid COMMERCE_SHOP_RETURN_PATHS");
    }
    const directory = join(process.cwd(), "dist/shop");
    app.useStaticAssets(join(directory, "assets"), { prefix: "/storefront/assets/", immutable: true, maxAge: "1y", index: false });
    const router = app.getHttpAdapter();
    router.get("/storefront/config.json", async (req: Request, res: Response, next: (error: unknown) => void) => {
        try {
            const { primary: app, apps: shops } = await access.shopApplications(res.locals.commerceShopScope);
            if (!app?.shopPath) return res.sendStatus(404);
            const selected = req.query.app === undefined ? app : shops.find(shop => shop.appKey === req.query.app);
            if (!selected) return res.sendStatus(404);
            return res.set("Cache-Control", "no-store").json({
                shops: shops.map(({ appKey }) => ({ appKey })),
                appKey: selected.appKey, realmKey: selected.realmKey, applicationKey: selected.applicationKey,
                shopPath: app.shopPath, returnPaths,
            });
        } catch (error) { next(error); }
    });
    const index = async (req: Request, res: Response, next: (error: unknown) => void) => {
        try {
            const { primary: app } = await access.shopApplications(res.locals.commerceShopScope);
            if (!app?.shopPath || req.params.orderNo && !/^[a-f0-9-]{36}$/.test(req.params.orderNo)) return res.sendStatus(404);
            const html = await readFile(join(directory, "index.html"), "utf8");
            return res.set("Cache-Control", "no-store").type("html").send(html.replaceAll("/shop/assets/", app.shopPath + "/assets/"));
        } catch (error) { next(error); }
    };
    router.get("/storefront", index);
    router.get("/storefront/subscriptions", index);
    router.get("/storefront/orders/:orderNo", index);
}
