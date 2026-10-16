import { test } from "node:test";
import assert from "node:assert/strict";
import { MockIdentityProvider } from "../index";
import { assertAuthFormSchema, runProviderConformanceSuite } from "@mosaic-base/auth-provider-contract";

test("begin exposes a valid public form for the subject accepted by complete", async () => {
    const provider = new MockIdentityProvider();
    const connection = { connectionId: "mock-1", connectionKey: "mock", driverKey: "mock-identity", publicConfig: {} };
    const transaction = { transactionId: "tx", realmKey: "realm", connectionId: "mock-1", driverKey: "mock-identity", createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), context: {} };
    const result = await provider.begin(connection, transaction);
    assert.equal(result.mode, "form");
    assertAuthFormSchema(result.form);
    assert(result.form!.fields.some(field => field.id === "subject" && field.required));
    const identity = await provider.complete(connection, transaction, { subject: "subject-from-form" });
    assert.equal(identity.subject, "subject-from-form");
});

test("external mock package compiles against only the public contract", async () => {
    await runProviderConformanceSuite(new MockIdentityProvider(), {
        connection: { connectionId: "mock-1", connectionKey: "mock", driverKey: "mock-identity", publicConfig: {} },
        transaction: { transactionId: "tx", realmKey: "realm", connectionId: "mock-1", driverKey: "mock-identity", createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), context: {} },
        successInput: { subject: "subject-1" },
        expiredInput: { subject: "subject-1" },
        replayInput: {},
    });
});
