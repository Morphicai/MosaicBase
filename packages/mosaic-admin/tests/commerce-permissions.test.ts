import assert from "node:assert/strict";
import test from "node:test";
import { allowedCommerceSections, hasCommerceSectionPermission } from "../src/lib/commerce-sections";
import { filterEmbedEntries, type EmbedEntry } from "../src/lib/embed";

const orderEntry: EmbedEntry = {
    key: "order-service",
    scope: "commerce",
    menuTitle: "Commerce",
    embedUrl: "https://admin.example.test/admin/commerce/",
    permCode: "order-service:order:read",
    permCodes: [
        "order-service:order:read",
        "order-service:product:read",
        "order-service:provider:read",
        "order-service:application:write",
    ],
};

test("four single-section Commerce permissions match menu visibility and route checks identically", () => {
    const matrix: Array<[string, string]> = [
        ["order-service:order:read", "order"],
        ["order-service:product:read", "product"],
        ["order-service:provider:read", "connection"],
        ["order-service:application:write", "settings"],
    ];
    for (const [perm, sectionKey] of matrix) {
        const user = { type: 1, perms: [perm] };
        const visible = filterEmbedEntries([orderEntry], user);
        assert.equal(visible.length, 1, perm);
        assert.equal(visible[0].embedUrl, orderEntry.embedUrl, perm);
        assert.deepEqual(
            allowedCommerceSections(user).map(section => section.key),
            [sectionKey],
            perm,
        );
        for (const [, otherKey] of matrix) {
            assert.equal(hasCommerceSectionPermission(user, otherKey), otherKey === sectionKey, `${perm} -> ${otherKey}`);
        }
    }
});

test("unauthorized users and unrelated namespaces cannot see or open Commerce sections", () => {
    for (const perms of [[], ["platform:article:read"], ["other-service:order:read"], ["other-service:application:write"]]) {
        const user = { type: 1, perms };
        assert.deepEqual(filterEmbedEntries([orderEntry], user), []);
        assert.deepEqual(allowedCommerceSections(user), []);
        for (const key of ["order", "product", "connection", "settings"]) {
            assert.equal(hasCommerceSectionPermission(user, key), false);
        }
    }
});
