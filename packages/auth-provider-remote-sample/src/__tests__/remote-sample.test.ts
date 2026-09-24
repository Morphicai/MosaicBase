import { test } from "node:test";
import assert from "node:assert/strict";
import { createRemoteAssertionHandler } from "../index";

const request = {
    transactionId: "tx-1",
    connection: { connectionId: "connection-1", connectionKey: "private-sso", publicConfig: {} },
    input: { proof: "private-protocol-proof" },
};

test("sample accepts only the configured Auth service and returns an assertion, never a platform JWT", async () => {
    const client = {
        verifyServiceToken: async () => ({ active: true, type: "service" as const, service: { key: "optimus-api", name: "Auth" } }),
        getServiceToken: () => "remote-service-assertion",
    };
    const handle = createRemoteAssertionHandler({
        serviceKey: "private-sso",
        assertIdentity: async () => ({ connectionId: "connection-1", issuer: "https://private-sso.example", subject: "user-1", authenticatedAt: new Date(), evidence: { protocol: "private-sso" } }),
    }, client);
    const result = await handle("Bearer platform-service-token", request);
    assert.equal(result.assertion, "remote-service-assertion");
    assert.equal(result.identity.subject, "user-1");
    assert.equal(JSON.stringify(result).includes("platform-service-token"), false);
});

test("sample rejects callers other than the configured Auth service", async () => {
    const client = {
        verifyServiceToken: async () => ({ active: true, type: "service" as const, service: { key: "other-service", name: "Other" } }),
        getServiceToken: () => "never",
    };
    const handle = createRemoteAssertionHandler({ serviceKey: "private-sso", assertIdentity: async () => { throw new Error("should not run"); } }, client);
    await assert.rejects(() => handle("Bearer token", request), /untrusted platform caller/);
});
