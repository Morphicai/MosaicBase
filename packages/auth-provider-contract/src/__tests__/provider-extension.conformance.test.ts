import assert from "node:assert/strict";
import test from "node:test";
import { ProviderExtensionRegistry, type ProviderExtension } from "../extension";

function fixture(providerKind: string, driverKey: string, managementCapabilities: any[] = []): ProviderExtension {
  const manifest = {
    providerKind, driverKey, contractVersion: "1.0.0", sourceKind: "integration" as const,
    capabilities: ["manual" as const, ...(managementCapabilities.length ? ["managed" as const, "discover" as const] : [])],
    managementCapabilities, manualPublicFields: [], runtimeSecretFields: [], provisioningCredentialFields: [],
  };
  return {
    manifest,
    runtime: { driverKey, begin: async () => ({ mode: "redirect" as const }), complete: async () => ({ connectionId: "fixture", issuer: `https://${providerKind}.example`, subject: "fixture", authenticatedAt: new Date(), evidence: { protocol: "fixture" } }) },
    ...(managementCapabilities.length ? { management: { providerKind, capabilities: managementCapabilities, discover: async () => ({ providerKind, discoveredAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(), resources: [], methods: [], redacted: true }) } } : {}),
    conformance: { runtime: { success: true, expired: true, replay: true, sensitiveOutputRejected: true }, ...(managementCapabilities.length ? { management: { scopeFailure: true, callbackReplay: true, redactedDiscovery: true } } : {}) },
  } as ProviderExtension;
}

test("first-party Provider Extension fixtures satisfy one registry contract", () => {
  const registry = new ProviderExtensionRegistry(["supabase", "auth0", "better-auth", "fixture"]);
  registry.register(fixture("supabase", "supabase-jwks", ["oauth2", "managed-discovery"]));
  registry.register(fixture("auth0", "generic-oidc", ["m2m-client-credentials", "managed-discovery"]));
  registry.register(fixture("better-auth", "generic-oidc"));
  registry.register(fixture("fixture", "fixture-driver"));
  assert.deepEqual(registry.list().map(item => item.providerKind).sort(), ["auth0", "better-auth", "fixture", "supabase"]);
  assert.equal(registry.get("supabase").manifest.managementCapabilities?.includes("oauth2"), true);
  assert.equal(registry.get("auth0").manifest.managementCapabilities?.includes("m2m-client-credentials"), true);
});
