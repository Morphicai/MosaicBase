import { bindRegistryPair, officialCapability, startShell } from "@mosaic-base/shell/bootstrap";
import { createNodeModuleLoader } from "@mosaic-base/shell/node";

/** A process owns the selected configuration; each request owns SDKs and credentials. */
export function createNotesHost({ sdk, appId, apiBaseUrl, realmKey }) {
    const credential = process.env.MOSAIC_MF_CREDENTIAL;
    const loader = createNodeModuleLoader({ privateAssets: credential ? { origin: apiBaseUrl, credential } : undefined });
    let configuration;
    const initialize = () => configuration ??= sdk.getRegistrySnapshot(credential, { format: 3 }).then(config => bindRegistryPair(config, appId))
        .catch(error => { configuration = undefined; throw error; });
    return {
        async open(cookie = "") {
            const config = await initialize();
            const auth = officialCapability(config.node, "mosaic.auth");
            const i18n = officialCapability(config.node, "mosaic.i18n");
            const shell = await startShell({ bootstrap: config.node, loader, host: {
                apiBaseUrl,
                httpPolicies: { [auth]: { headers: cookie ? { Cookie: cookie } : {} } },
                capabilityOptions: { [auth]: { realmKey }, [i18n]: { cacheTtlMs: 0 } },
            } });
            return { shell, node: config.node, browser: config.browser };
        },
        async user(cookie) {
            const { shell, node } = await this.open(cookie);
            try {
                const result = await (await shell.getSdk(officialCapability(node, "mosaic.auth"))).getUser();
                if (result.error) throw new Error("Platform session unavailable");
                return result.data.user;
            } finally { await shell.dispose(); }
        },
    };
}
