import assert from "node:assert/strict";
import test from "node:test";
import { assertProviderExtension, assertProviderProbeResult, ProviderExtensionRegistry, type ProviderExtension } from "../extension";

const baseManifest = {
  providerKind: "example",
  driverKey: "example-driver",
  contractVersion: "1.0.0",
  sourceKind: "integration" as const,
  capabilities: ["managed" as const, "discover" as const],
  managementCapabilities: ["oauth2" as const, "managed-discovery" as const],
  manualPublicFields: [],
  runtimeSecretFields: [],
  provisioningCredentialFields: [],
};

test("Provider Extension validates matching Runtime/Management/Probe capabilities", () => {
  const extension: ProviderExtension = {
    manifest: baseManifest,
    runtime: { driverKey: "example-driver", begin: async () => ({ mode: "redirect" }), complete: async () => ({
      connectionId: "c1", issuer: "https://issuer.example", subject: "sub", authenticatedAt: new Date(), evidence: { protocol: "fixture" },
    }) },
    management: { providerKind: "example", capabilities: ["oauth2", "managed-discovery"], discover: async () => ({
      providerKind: "example", discoveredAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(), resources: [], redacted: true,
    }) },
    probe: { providerKind: "example", probe: async () => ({
      status: "ready", capabilities: { signIn: true, signUp: false, recovery: false }, checkedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 60_000).toISOString(),
    }) },
    conformance: { runtime: { success: true, expired: true, replay: true, sensitiveOutputRejected: true }, management: { scopeFailure: true, callbackReplay: true, redactedDiscovery: true }, probe: { ready: true, disabled: true, unknown: true, redactedResult: true } },
  };
  assert.doesNotThrow(() => assertProviderExtension(extension));
});

test("Provider Extension rejects a mismatched Driver or adapter scope", () => {
  assert.throws(() => assertProviderExtension({
    manifest: baseManifest,
    runtime: { driverKey: "wrong-driver", begin: async () => ({ mode: "redirect" }), complete: async () => { throw new Error("unused"); } },
    conformance: { runtime: { success: true, expired: true, replay: true, sensitiveOutputRejected: true } },
  } as ProviderExtension), /runtime driver does not match/);
});

test('service-owned settings require both read and update operations on the deployed config adapter', () => {
  const manifest = { ...baseManifest, settings: { panelKey: 'example-settings', operations: [{ key: 'google', label: 'Google', requiredScopes: [] }] } };
  const snapshot = { revision: '1', observedAt: new Date().toISOString(), values: {}, methodRevisions: {} };
  const config = { manifest, validateManual: () => ({ valid: true, errors: [] }), normalizeManual: () => ({ publicConfig: {} }),
    inspect: async () => { throw new Error('Not invoked during capability registration'); },
    readSettings: async () => snapshot, updateSettings: async () => snapshot };
  assert.doesNotThrow(() => assertProviderExtension({ manifest, config, conformance: {} }));
  assert.throws(() => assertProviderExtension({ manifest, config: { ...config, updateSettings: undefined }, conformance: {} }), /complete management adapter/);
});

test("Provider Probe requires a reason for unknown state", () => {
  assert.throws(() => assertProviderProbeResult({
    status: "unknown", capabilities: { signIn: false, signUp: false, recovery: false },
    checkedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 60_000).toISOString(),
}), /reasonCode/);
});

test("Provider Extension Registry enforces deployment allowlist and duplicate protection", () => {
  const extension = {
    manifest: baseManifest,
    runtime: { driverKey: "example-driver", begin: async () => ({ mode: "redirect" }), complete: async () => ({
      connectionId: "c1", issuer: "https://issuer.example", subject: "sub", authenticatedAt: new Date(), evidence: { protocol: "fixture" },
    }) },
    conformance: { runtime: { success: true, expired: true, replay: true, sensitiveOutputRejected: true } },
  } as ProviderExtension;
  const registry = new ProviderExtensionRegistry(["example"]);
  registry.register(extension);
  assert.equal(registry.has("example"), true);
  assert.equal(registry.get("example").manifest.driverKey, "example-driver");
  assert.throws(() => registry.register(extension), /registered twice/);
  assert.throws(() => new ProviderExtensionRegistry(["other"]).register(extension), /not allowlisted/);
});
