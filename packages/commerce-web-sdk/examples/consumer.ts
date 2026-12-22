import type { CommerceBuyerSdk } from "@mosaic-base/commerce-web-sdk";
import { createModuleLoader, readPublicBootstrap, startShell } from "@mosaic-base/shell/bootstrap";

export async function readBuyerCatalog(appKey: string) {
    const bootstrap = await readPublicBootstrap("commerce-sdk-example");
    const shell = await startShell({ bootstrap, loader: createModuleLoader({ target: "browser" }), host: {
        apiBaseUrl: new URL("/api", location.origin).href,
        storageArea: localStorage,
        contractMajors: { "commerce.buyer": 1 },
        capabilityOptions: { "commerce.buyer": { appKey } },
        httpPolicies: { "commerce.buyer": { credentials: "same-origin" } },
    } });
    try {
        const shop: CommerceBuyerSdk = await shell.getSdk("commerce.buyer");
        return await shop.listProducts();
    } finally {
        await shell.dispose();
    }
}
