import { startShell } from "@mosaic-base/shell/bootstrap";
import { createNodeModuleLoader } from "@mosaic-base/shell/node";

/** A process owns the selected configuration; each request owns SDKs and credentials. */
export function createNotesHost({ sdk, appId, apiBaseUrl, realmKey }) {
    const loader = createNodeModuleLoader();
    let configuration;
    const initialize = () => configuration ??= sdk.getShellBootstrap(appId).then(config => {
        if (config.node?.appId !== appId || config.browser?.appId !== appId || config.node.target !== "node" || config.browser.target !== "browser")
            throw new Error("Invalid Notes bootstrap");
        return config;
    }).catch(error => { configuration = undefined; throw error; });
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
