/** Deployment defaults are data. Core uses the same generic registry/MF validation as management. */
export function defaultComposition(env) {
    const publicOrigin = new URL(env.SITE_PUBLIC_URL).origin;
    const api = new URL(env.OPTIMUS_API_URL || env.OPTIMUS_API_BASE_URL);
    const nodeOrigin = `${api.origin}/_mosaic/mf/node`;
    const services = [], modules = [], applications = [];
    function application(appId, baseUrl, publicPath, personal = false) {
        const service = { key: appId, name: personal ? "Mosaic Notes" : "Mosaic reference site", baseUrl,
            enabled: true, entryType: personal ? "zone" : "none", grants: ["shell-config:read", ...(personal ? ["auth:introspect"] : [])],
            ...(personal ? { scope: "notes", pathPattern: "/notes/*", healthPath: "/health", trustLevel: "third-party", gatewayTargets: {
                page: { serviceKey: appId, basePath: "" }, publicApi: { serviceKey: appId, basePath: "/public" }, internal: { serviceKey: appId, basePath: "" },
            } } : {}),
        };
        services.push(service);
        const config = { appId, name: service.name, enabled: true, ownerServiceKey: appId };
        for (const target of ["browser", "node"]) {
            const bindings = {};
            const capabilities = [
                ["shell", "shell", "./runtime"], ["http", "shell", "./http", "platform.http"],
                ...(target === "browser" ? [["storage", "shell", "./storage", "platform.storage"]] : []),
                ["auth", "auth", "./sdk", "auth.client"], ["site", "content", "./site", "site.config"],
                ["i18n", "content", "./sdk", "i18n.messages"],
                ...(personal ? [["notes", "notes", "./sdk", "notes.personal"]] : [["articles", "content", "./articles", "content.articles"], ["dynamic", "content", "./dynamic", "content.dynamic"]]),
            ];
            for (const [key, producer, expose, capability] of capabilities) {
                const moduleKey = `${appId}-${key}-${target}`;
                modules.push({ key: moduleKey, name: `${service.name} ${key} ${target}`, target,
                    entry: `${target === "browser" ? publicOrigin + publicPath + "/mf" : nodeOrigin}/${producer}/mf-manifest.json`, expose, enabled: true });
                if (capability) bindings[capability] = moduleKey;
            }
            config[target] = { shell: `${appId}-shell-${target}`, bindings };
        }
        applications.push(config);
    }
    application("mosaic-site", env.OPTIMUS_NEXT_BASE_URL, "");
    if (env.MOSAIC_NOTES_BASE_URL) {
        application("mosaic-notes", env.MOSAIC_NOTES_BASE_URL, "/notes", true);
        services.push({ key: "mosaic-notes-admin", name: "Notes administration", baseUrl: env.MOSAIC_NOTES_BASE_URL + "/manage",
            scope: "notes-admin", entryType: "embed", embedUrl: env.MOSAIC_NOTES_BASE_URL + "/manage/", menuTitle: "Notes", permCode: "mosaic-notes:notes:read",
            enabled: true, healthPath: "/health", trustLevel: "third-party", grants: [], gatewayTargets: { admin: { serviceKey: "mosaic-notes", basePath: "/manage" } },
        });
    }
    return { services, modules, applications };
}
