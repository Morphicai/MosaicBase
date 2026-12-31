const assert = require("node:assert/strict");

// IPC setup and disabled-page checks only. The handoff itself uses the production HTTP routes.
module.exports = async function updateCommercePath(app, connection, requireCore, message) {
    const { ServiceRegistryService } = requireCore("system/service-ops/service-registry.service");
    const { serviceRegistrationTransaction } = requireCore("system/service-ops/service-registration");
    const registry = app.get(ServiceRegistryService);
    if (message.operation === "observe-provider") {
        const { CapabilityDiscoveryService } = requireCore("system/federation/capability-discovery.service");
        const provider = await registry.getRawByKey("commerce-mock");
        assert.equal(new URL(provider.baseUrl).hostname, "127.0.0.1");
        await app.get(CapabilityDiscoveryService).observe(provider.id);
        return;
    }
    const actor = "isolated-commerce-handoff";
    const shopKey = "shop-page";
    return serviceRegistrationTransaction(connection.manager, async manager => {
        const zone = await registry.portalZone(shopKey, manager, true);
        assert.equal(zone?.target.key, "order-service");
        assert.equal(zone.basePath, "/storefront");
        assert.equal(new URL(zone.row.baseUrl).hostname, "127.0.0.1");
        const row = zone.row;
        const { operation, expectedRevision, expectedServiceId } = message;
        assert(["name", "disable", "enable"].includes(operation));
        const entry = {
            name: row.name, baseUrl: row.baseUrl, entryType: "zone",
            scope: row.scope, trustLevel: row.trustLevel, grants: [], gatewayTargets: row.gatewayTargets,
            enabled: row.enabled, pathPattern: row.pathPattern, portalVisibility: row.portalVisibility,
        };
        if (operation !== "name") entry.enabled = operation === "enable";
        const approval = { name: "shop", ...(row.portalVisibility === "mapped-only" && { internalRoot: row.pathPattern.slice(0, -2) }) };
        const result = await registry.upsert(shopKey, entry, actor, { expectedRevision, expectedServiceId }, manager, approval);
        const updated = await registry.getRawByKey(shopKey, manager);
        return { ...result, scope: updated.scope, pathPattern: updated.pathPattern };
    });
};
