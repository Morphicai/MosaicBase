import { contentAssets, contentBlog, contentPage, contentServiceKey } from './content-blog-routes.mjs';

/** Deployment defaults are data. Core uses the same generic registry/MF validation as management. */

/** Grants for the retained legacy Content image, never assigned to the new Blog identity. */
const CONTENT_GRANTS = ["user-profile:read-basic", "user-profile:read-full", "points:grant", "oss:upload", "shortlink:create", "cache:read", "cache:write", "order:create", "auth:introspect"];

/**
 * Compatibility registrations for already deployed Content and Marketing images.
 * The new Blog is registered explicitly by content-blog.mjs.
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
    const services = [];
    const identities = [];
    const optionalRouteGroups = [];
    function identity(key, name, baseUrl, config = {}) {
        if (!baseUrl) return;
        services.push({
            key, name, baseUrl, entryType: "none", enabled: true, trustLevel: "first-party",
            healthPath: "/api/health", grants: ["shell-config:read"], ...config,
        });
        identities.push(key);
    }
    identities.push("mosaic-portal"); // Already registered by Core as a built-in service.
    identity("mosaic-default-site", "Mosaic default site", env.MOSAIC_SITE_URL);
    // The optional Compose example receives its dedicated identity. Its runtime
    // origin is registered and approved through application discovery.
    if (env.MOSAIC_NOTES_BASE_URL) identities.push("mosaic-notes");
    if (env.MOSAIC_COMMERCE_IDENTITY === "true") identities.push("order-service");
    if (env.MOSAIC_COMMERCE_MOCK_IDENTITY === "true") identities.push("commerce-mock");
    if (!env.MOSAIC_ZONE_CONTENT_BASE_URL) {
        const baseUrl = env.MOSAIC_CONTENT_BLOG_BASE_URL;
        identity(contentServiceKey, "Mosaic Blog", baseUrl);
        if (baseUrl && env.MOSAIC_CONTENT_BLOG_BUNDLED === 'true')
            optionalRouteGroups.push([contentAssets, contentBlog].map(route => contentPage(baseUrl, route)));
    }
    for (const row of zoneRows(env.MOSAIC_ZONE_CONTENT_BASE_URL, env.MOSAIC_ZONE_MARKETING_BASE_URL)) {
        if (!row.baseUrl) continue;
        services.push(row);
        if (row.key === row.gatewayTargets.page.serviceKey) identities.push(row.key);
    }
    return { services, identities, ...(optionalRouteGroups.length && { optionalRouteGroups }) };
}
