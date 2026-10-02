import assert from "node:assert/strict";
import test from "node:test";
import { assertSettingsDescriptor, assertSafeSettingsOutput } from "../settings";

test("settings descriptor rejects duplicate operations", () => {
    const op = { key: "google.configure", label: "Google", requiredScopes: ["auth:write"] };
    assert.doesNotThrow(() => assertSettingsDescriptor({ panelKey: "supabase-auth", operations: [op] }));
    assert.throws(() => assertSettingsDescriptor({ panelKey: "supabase-auth", operations: [op, op] }), /duplicate/);
});
test("settings output permits only secret presence and rejects nested material", () => {
    assert.doesNotThrow(() => assertSafeSettingsOutput({ values: { googleSecretConfigured: true }, revision: "opaque" }));
    for (const value of [{ secret: "raw" }, { values: { accessToken: "raw" } }, { googleSecretConfigured: "raw" }]) {
        assert.throws(() => assertSafeSettingsOutput(value), /sensitive/);
    }
});
