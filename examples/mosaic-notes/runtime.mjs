import { bindRegistryPair, startShell } from "@mosaic-base/shell/bootstrap";
import { createNodeModuleLoader } from "@mosaic-base/shell/node";

/** A process owns the selected configuration; each request owns SDKs and credentials. */
export function createNotesHost({ sdk, appId, apiBaseUrl, realmKey }) {
    const credential = process.env.MOSAIC_MF_CREDENTIAL;
    const loader = createNodeModuleLoader({ privateAssets: credential ? { origin: apiBaseUrl, credential } : undefined });
    let configuration;
    const initialize = () => configuration ??= sdk.getRegistrySnapshot(credential).then(config => bindRegistryPair(config, appId))
        .catch(error => { configuration = undefined; throw error; });
    return {
        async open(cookie = "") {
            const config = await initialize();
            const shell = await startShell({ bootstrap: config.node, loader, host: {
                apiBaseUrl,
                httpPolicies: { "auth.client": { headers: cookie ? { Cookie: cookie } : {} } },
                capabilityOptions: { "auth.client": { realmKey }, "i18n.messages": { cacheTtlMs: 0 } },
            } });
            return { shell, browser: config.browser };
        },
        async user(cookie) {
            const { shell } = await this.open(cookie);
            try {
                const result = await (await shell.getSdk("auth.client")).getUser();
                if (result.error) throw new Error("Platform session unavailable");
                return result.data.user;
            } finally { await shell.dispose(); }
        },
    };
}
