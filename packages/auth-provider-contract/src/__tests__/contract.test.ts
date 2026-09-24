import { test } from "node:test";
import assert from "node:assert/strict";
import {
    AuthProviderDriver,
    AuthProviderConnection,
    AuthProviderTransaction,
    runProviderConformanceSuite,
} from "../index";

const connection: AuthProviderConnection = {
    connectionId: "c1",
    connectionKey: "mock",
    driverKey: "mock",
    publicConfig: {},
};

function transaction(expiresAt = new Date(Date.now() + 60_000)): AuthProviderTransaction {
    return { transactionId: "t1", realmKey: "realm", connectionId: "c1", driverKey: "mock", createdAt: new Date(), expiresAt, context: {} };
}

const driver: AuthProviderDriver = {
    driverKey: "mock",
    async begin() { return { kind: "challenge", challenge: { provider: "mock" } }; },
    async complete(_connection, tx, input) {
        if (tx.expiresAt.getTime() <= Date.now() || input.replay === true) throw new Error("transaction rejected");
        return { connectionId: "c1", issuer: "mock://issuer", subject: "subject-1", authenticatedAt: new Date(), evidence: { protocol: "mock" }, profile: { nickname: "Mock" } };
    },
};

test("mock driver passes success and rejects expiry/replay conformance fixtures", async () => {
    await runProviderConformanceSuite(driver, {
        connection,
        transaction: transaction(),
        successInput: {},
        expiredInput: {},
        replayInput: { replay: true },
    });
    assert.equal(driver.driverKey, "mock");
});
