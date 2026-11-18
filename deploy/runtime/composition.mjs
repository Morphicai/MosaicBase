/** Deployment defaults are data. Core uses the same generic registry/MF validation as management. */

/** zone-content 页面代理调用所需授权(活动报名、资料读取等);与 examples/zone-businesses 注册配方一致。 */
const CONTENT_GRANTS = ["user-profile:read-basic", "user-profile:read-full", "points:grant", "oss:upload", "shortlink:create", "cache:read", "cache:write", "order:create", "auth:introspect"];

/**
 * 可选 zone 业务的 13 行注册清单(单一来源:examples/zone-businesses 的 provision.mjs 与
 * compose 组合声明都从这里取)。menuTitle 缺省 = 仅分发不进导航;basePath = pattern 静态头。
 */
export function zoneRows(contentBase, marketingBase) {
    const rows = [
        { key: "zone-content", name: "Content and demos (zone)", baseUrl: contentBase, pathPattern: "/:locale/blog/*", scope: "content", menuTitle: "Blog",
            grants: ["shell-config:read", ...CONTENT_GRANTS], gatewayTargets: { page: { serviceKey: "zone-content", basePath: "" } } },
        { key: "zone-content-blog-plain", name: "Content blog (plain prefix)", baseUrl: contentBase, pathPattern: "/blog/*", scope: "content-blog-plain",
            grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: "zone-content", basePath: "/blog" } } },
        { key: "zone-content-preview", name: "Content preview", baseUrl: contentBase, pathPattern: "/:locale/preview/*", scope: "content-preview",
            grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: "zone-content", basePath: "" } } },
        { key: "zone-content-docs", name: "Docs", baseUrl: contentBase, pathPattern: "/docs/*", scope: "docs-zone", menuTitle: "Docs",
            grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: "zone-content", basePath: "/docs" } } },
        { key: "zone-content-design-demo", name: "Design system demo", baseUrl: contentBase, pathPattern: "/design-system-demo", scope: "design-demo",
            grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: "zone-content", basePath: "/design-system-demo" } } },
        { key: "zone-content-examples", name: "Examples demo", baseUrl: contentBase, pathPattern: "/examples/*", scope: "examples-demo",
            grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: "zone-content", basePath: "/examples" } } },
        { key: "zone-content-auth-demo", name: "Auth modal demo", baseUrl: contentBase, pathPattern: "/auth-modal-demo", scope: "auth-demo",
            grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: "zone-content", basePath: "/auth-modal-demo" } } },
        { key: "zone-content-debug-login", name: "Debug login", baseUrl: contentBase, pathPattern: "/debug-login", scope: "debug-demo",
            grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: "zone-content", basePath: "/debug-login" } } },
        { key: "zone-content-activity", name: "Activity", baseUrl: contentBase, pathPattern: "/activity/*", scope: "activity-demo",
            grants: CONTENT_GRANTS, gatewayTargets: { page: { serviceKey: "zone-content", basePath: "/activity" } } },
        { key: "zone-marketing", name: "zone-marketing (zone)", baseUrl: marketingBase, pathPattern: "/products/*", scope: "marketing-products", menuTitle: "Products",
            grants: ["auth:introspect", "shell-config:read"], gatewayTargets: { page: { serviceKey: "zone-marketing", basePath: "/products" } } },
        { key: "zone-marketing-use-cases", name: "zone-marketing-use-cases (zone)", baseUrl: marketingBase, pathPattern: "/use-cases/*", scope: "marketing-use-cases", menuTitle: "Use cases",
            grants: [], gatewayTargets: { page: { serviceKey: "zone-marketing", basePath: "/use-cases" } } },
        { key: "zone-marketing-pricing", name: "zone-marketing-pricing (zone)", baseUrl: marketingBase, pathPattern: "/pricing/*", scope: "marketing-pricing", menuTitle: "Pricing",
            grants: [], gatewayTargets: { page: { serviceKey: "zone-marketing", basePath: "/pricing" } } },
        { key: "zone-marketing-components", name: "zone-marketing-components (zone)", baseUrl: marketingBase, pathPattern: "/components/*", scope: "marketing-components", menuTitle: "Components",
            grants: [], gatewayTargets: { page: { serviceKey: "zone-marketing", basePath: "/components" } } },
    ];
    return rows.map(row => ({ healthPath: "/api/health", enabled: true, entryType: "zone", trustLevel: "first-party", ...row }));
}

export function defaultComposition(env) {
    const publicOrigin = new URL(env.MOSAIC_PORTAL_PUBLIC_URL || env.SITE_PUBLIC_URL).origin;
    const api = new URL(env.OPTIMUS_API_URL || env.OPTIMUS_API_BASE_URL);
    const nodeOrigin = `${api.origin}/_mosaic/mf/node`;
    const services = [], modules = [], applications = [];
    function application(appId, baseUrl, publicPath, personal = false) {
        const service = { key: appId, name: personal ? "Mosaic Notes" : "Mosaic default site", baseUrl,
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
                ...(!personal ? [["locale", "shell", "./locale", "platform.locale"]] : []),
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
    // 可选 zone 业务(compose overlay):注册行来自 zoneRows 单一来源,应用映射与默认站同构
    // (内容能力/站点配置/词条/认证),浏览器 MF 走各自 assetPrefix 的资产伴生路径。
    const zones = [
        ...(env.MOSAIC_ZONE_CONTENT_BASE_URL ? [{ appId: "zone-content", name: "Content and demos (zone)", baseUrl: env.MOSAIC_ZONE_CONTENT_BASE_URL, assetPath: "/blog-static", content: true }] : []),
        ...(env.MOSAIC_ZONE_MARKETING_BASE_URL ? [{ appId: "zone-marketing", name: "Marketing pages (zone)", baseUrl: env.MOSAIC_ZONE_MARKETING_BASE_URL, assetPath: "/products-static", content: false }] : []),
    ];
    // zoneRows 一次性产出全部 13 行(未设的 baseUrl 对应行随后被 serviceKey 过滤掉)。
    const allZoneRows = zoneRows(env.MOSAIC_ZONE_CONTENT_BASE_URL, env.MOSAIC_ZONE_MARKETING_BASE_URL);
    for (const zone of zones) {
        services.push(...allZoneRows.filter(row => row.gatewayTargets.page.serviceKey === zone.appId));
        const config = { appId: zone.appId, name: zone.name, enabled: true, ownerServiceKey: zone.appId };
        for (const target of ["browser", "node"]) {
            const bindings = {};
            const capabilities = [
                ["shell", "shell", "./runtime"], ["http", "shell", "./http", "platform.http"],
                ...(target === "browser" ? [["storage", "shell", "./storage", "platform.storage"]] : []),
                ["auth", "auth", "./sdk", "auth.client"], ["site", "content", "./site", "site.config"],
                ["i18n", "content", "./sdk", "i18n.messages"],
                ...(zone.content ? [["articles", "content", "./articles", "content.articles"], ["dynamic", "content", "./dynamic", "content.dynamic"]] : []),
            ];
            for (const [key, producer, expose, capability] of capabilities) {
                const moduleKey = `${zone.appId}-${key}-${target}`;
                modules.push({ key: moduleKey, name: `${zone.name} ${key} ${target}`, target,
                    entry: `${target === "browser" ? publicOrigin + zone.assetPath + "/mf" : nodeOrigin}/${producer}/mf-manifest.json`, expose, enabled: true });
                if (capability) bindings[capability] = moduleKey;
            }
            config[target] = { shell: `${zone.appId}-shell-${target}`, bindings };
        }
        applications.push(config);
    }
    return { services, modules, applications };
}
