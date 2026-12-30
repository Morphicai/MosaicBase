import type { CommerceBuyerSdk } from "@mosaic-base/commerce-web-sdk";
import { createModuleLoader, getOfficialSdk, officialCapability, readPublicBootstrap, startShell } from "@mosaic-base/shell/bootstrap";

export async function readBuyerCatalog(appKey: string) {
    const bootstrap = await readPublicBootstrap("commerce-sdk-example", { format: 3 });
    const buyerKey = officialCapability(bootstrap, "mosaic.commerce.buyer");
    const shell = await startShell({ bootstrap, loader: createModuleLoader({ target: "browser" }), host: {
        apiBaseUrl: new URL("/api", location.origin).href,
        storageArea: localStorage,
        contractMajors: { [buyerKey]: 1 },
        capabilityOptions: { [buyerKey]: { appKey } },
        httpPolicies: { [buyerKey]: { credentials: "same-origin" } },
    } });
    try {
        const shop: CommerceBuyerSdk = await getOfficialSdk(shell, bootstrap, "mosaic.commerce.buyer");
        return await shop.listProducts();
    } finally {
        await shell.dispose();
    }
}
