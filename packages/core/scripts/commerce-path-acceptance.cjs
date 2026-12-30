const assert = require("node:assert/strict");
const { routePatternsOverlap } = require("@mosaic-base/common/dist/utils/route-pattern");

// IPC only. Uses the installed registry and domain services in the isolated Nest fixture.
module.exports = async function updateCommercePath(app, connection, requireCore, message) {
    const { ServiceRegistryService } = requireCore("system/service-ops/service-registry.service");
    const { PortalDomainService } = requireCore("system/service-ops/portal-domain.service");
    const { serviceRegistrationTransaction } = requireCore("system/service-ops/service-registration");
    const registry = app.get(ServiceRegistryService);
    const domains = app.get(PortalDomainService);
    if (message.operation === "observe-provider") {
        const { CapabilityDiscoveryService } = requireCore("system/federation/capability-discovery.service");
        const provider = await registry.getRawByKey("commerce-mock");
        assert.equal(new URL(provider.baseUrl).hostname, "127.0.0.1");
        await app.get(CapabilityDiscoveryService).observe(provider.id);
        return;
    }
    const actor = "isolated-commerce-handoff";
    const shopKey = "shop-page";
    const root = "/_apps/order-service/shop";
    return serviceRegistrationTransaction(connection.manager, async manager => {
        const zone = await registry.portalZone(shopKey, manager, true);
        assert.equal(zone?.target.key, "order-service");
        assert.equal(zone.basePath, "/storefront");
        assert.equal(new URL(zone.row.baseUrl).hostname, "127.0.0.1");
        const row = zone.row;
        const { operation, expectedRevision, expectedServiceId } = message;
        assert(["name", "asset", "move", "restore", "disable", "enable"].includes(operation));
        const entry = {
            name: row.name, baseUrl: row.baseUrl, entryType: "zone",
            scope: row.scope, trustLevel: row.trustLevel, grants: [], gatewayTargets: row.gatewayTargets,
            enabled: row.enabled, pathPattern: row.pathPattern, portalVisibility: row.portalVisibility,
        };
        if (operation === "asset") {
            const assetRoot = "/_apps/order-service/shop-assets";
            return registry.upsert("shop-page-assets", {
                ...entry, name: "Shop assets", scope: undefined, enabled: true,
                pathPattern: assetRoot + "/*", portalVisibility: "mapped-only",
                gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront/assets" } },
            }, actor, { expectedRevision: 0 }, manager, { asset: true, internalRoot: assetRoot });
        }
        if (operation === "move") {
            assert.equal(row.pathPattern, "/shop/*");
            entry.pathPattern = root + "/*";
            entry.portalVisibility = "mapped-only";
        }
        if (operation === "restore") {
            assert.equal(row.pathPattern, root + "/*");
            const { entries } = await registry.portalDirectory(manager);
            const owner = entries.find(({ pathPattern }) => pathPattern !== "/*" && routePatternsOverlap("/shop/*", pathPattern));
            if (owner) throw Error("PRIMARY_PATH_ALREADY_OWNED: " + owner.key);
            entry.pathPattern = "/shop/*";
            entry.portalVisibility = "primary";
        }
        if (operation === "disable" || operation === "enable") entry.enabled = operation === "enable";
        const approval = { name: "shop", ...(entry.portalVisibility === "mapped-only" && { internalRoot: root }) };
        const result = await registry.upsert(shopKey, entry, actor, { expectedRevision, expectedServiceId }, manager, approval);
        if (operation === "move" || operation === "restore") {
            await domains.rebindEntryMounts(new Map([[shopKey, {
                contract: zone.contract, root: row.pathPattern.slice(0, -2),
            }]]), actor, manager);
        }
        const updated = await registry.getRawByKey(shopKey, manager);
        return { ...result, scope: updated.scope, pathPattern: updated.pathPattern };
    });
};
