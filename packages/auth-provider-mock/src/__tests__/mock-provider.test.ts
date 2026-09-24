import { test } from "node:test";
import { MockIdentityProvider } from "../index";
import { runProviderConformanceSuite } from "@optimus/auth-provider-contract";

test("external mock package compiles against only the public contract", async () => {
    await runProviderConformanceSuite(new MockIdentityProvider(), {
        connection: { connectionId: "mock-1", connectionKey: "mock", driverKey: "mock-identity", publicConfig: {} },
        transaction: { transactionId: "tx", realmKey: "realm", connectionId: "mock-1", driverKey: "mock-identity", createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), context: {} },
        successInput: { subject: "subject-1" },
        expiredInput: { subject: "subject-1" },
        replayInput: {},
    });
});
