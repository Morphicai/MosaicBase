import "reflect-metadata";
import { assertRepositoryOnboardingSelection, RepositoryOnboardingInputError } from "@mosaic-base/repository-provider";
import type { RepositoryOnboardingDescriptor } from "@mosaic-base/repository-provider";
import { createRepositoryProvider } from "@mosaic-base/repository-provider";
import { DeployDriverRegistry } from "../../contract/driver-registry";
import { COOLIFY_TARGET_DRIVER_DESCRIPTOR } from "../../drivers/coolify-descriptor";
import { CoolifyApiDriver } from "../../drivers/coolify-driver";
import { RepositoryOnboardingRegistry } from "../repository-onboarding.registry";
import { RepositoryOnboardingCatalog } from "../repository-onboarding.catalog";
import { RemoteEndpointPolicy, RemoteEndpointPolicyError } from "../../onboarding/remote-endpoint-policy";

function targetRegistry(): DeployDriverRegistry {
    const registry = new DeployDriverRegistry();
    const driver = new CoolifyApiDriver();
    registry.registerVerified(driver, { driverKey: driver.driverKey, cases: [], passed: true }, COOLIFY_TARGET_DRIVER_DESCRIPTOR);
    return registry;
}

function catalog(repositories = new RepositoryOnboardingRegistry(createRepositoryProvider), policy?: any) {
    return new RepositoryOnboardingCatalog(repositories, targetRegistry(), policy);
}

describe("repository onboarding catalog", () => {
    it("discovers all three provider strategies and the production Coolify driver with no configured resources", () => {
        const result = catalog().get();
        expect(result.flowVersion).toBe(1);
        expect(result.catalogRevision).toMatch(/^[a-f0-9]{64}$/);
        expect(result.providers.map(row => [row.kind, row.strategy])).toEqual([
            ["github", "github-app-manifest"], ["gitea", "access-token"], ["gitlab", "access-token"],
        ]);
        expect(result.targetDrivers.map(row => row.driverKey)).toEqual(["coolify-api"]);
        expect(result.targetDrivers[0].capabilities).toEqual(COOLIFY_TARGET_DRIVER_DESCRIPTOR.capabilities);
        expect(result.targetDrivers[0].optionsSchema.additionalProperties).toBe(false);
        expect(JSON.stringify(result)).not.toContain("fake");
    });

    it("keeps old ID/path namespace calls valid while allowing an additive kind-aware reference", async () => {
        const registry = new RepositoryOnboardingRegistry((() => ({
            getNamespace: async (ref: { id?: string; path?: string; kind?: string }) => ({ id: ref.id ?? "7", path: ref.path ?? "team", kind: ref.kind }),
            listRepositories: async (_id: string, _page?: number, ref?: { kind?: string }) => ({ items: [], nextPage: null, kind: ref?.kind }),
        })) as unknown as typeof createRepositoryProvider);
        const provider = registry.provider("gitlab", { baseUrl: "https://gitlab.invalid", credential: async () => ({ kind: "access-token", token: "unused" }) });
        await expect(provider.getNamespace({ id: "7" })).resolves.toMatchObject({ id: "7" });
        await expect(provider.getNamespace({ path: "team" })).resolves.toMatchObject({ path: "team" });
        await expect(provider.listRepositories("7", 1, { id: "7", kind: "subgroup" })).resolves.toMatchObject({ kind: "subgroup" });
    });

    it("rejects unknown fields, provider/strategy mismatches and secret-bearing options before a provider call", () => {
        const valid = { provider: "gitea", strategy: "access-token", options: {
            name: "gitea-main", baseUrl: "https://gitea.invalid", operatorIds: ["operator-1"],
        } };
        expect(() => assertRepositoryOnboardingSelection(valid)).not.toThrow();
        for (const candidate of [
            { ...valid, token: "secret" },
            { ...valid, options: { ...valid.options, credentialToken: "secret" } },
            { ...valid, options: { ...valid.options, organization: "not-gitea" } },
            { ...valid, strategy: "github-app-manifest" },
            { provider: "github", strategy: "access-token", options: valid.options },
        ]) expect(() => assertRepositoryOnboardingSelection(candidate)).toThrow(RepositoryOnboardingInputError);
    });

    it("expresses skipped secret/namespace stages without fake refs, namespaces or dummy options", () => {
        const future: RepositoryOnboardingDescriptor = {
            ...new RepositoryOnboardingRegistry(createRepositoryProvider).describe("gitea"),
            capabilities: { credentialEnrollment: false, namespaces: false, namespaceKinds: [], readOnlyDeployKeys: true, webhook: "unsupported" },
            skippedStages: ["CREDENTIAL_STORED", "SCOPE_CONFIGURED"],
        };
        const repositories = { list: () => [future] } as unknown as RepositoryOnboardingRegistry;
        const result = catalog(repositories).get();
        expect(result.providers[0].skippedStages).toEqual(["CREDENTIAL_STORED", "SCOPE_CONFIGURED"]);
        expect(result.providers[0].capabilities).toMatchObject({ credentialEnrollment: false, namespaces: false, namespaceKinds: [] });
        expect(JSON.stringify(result)).not.toMatch(/secretRef|dummy|namespaceId/);
    });

    it("changes revision for schema, description or constraints but not for configured resource rows", () => {
        const service = catalog();
        const initial = service.get();
        expect(service.get()).toEqual(initial);

        const renamed = new RepositoryOnboardingRegistry(createRepositoryProvider);
        const github = renamed.describe("github");
        (renamed as any).descriptors.set("github", { ...github, displayName: github.displayName + " changed" });
        expect(catalog(renamed).get().catalogRevision).not.toBe(initial.catalogRevision);

        const schema = new RepositoryOnboardingRegistry(createRepositoryProvider);
        const current = schema.describe("gitea");
        (schema as any).descriptors.set("gitea", { ...current, optionsSchema: { ...current.optionsSchema, description: "new schema semantics" } });
        expect(catalog(schema).get().catalogRevision).not.toBe(initial.catalogRevision);

        expect(catalog(undefined, { ...initial.instancePolicy, allowsPrivateNetwork: true }).get().catalogRevision).not.toBe(initial.catalogRevision);
        // There is deliberately no repository/Target store in this service: adding configured rows cannot affect it.
        expect(catalog().get().catalogRevision).toBe(initial.catalogRevision);
        const serialized = JSON.stringify(initial);
        expect(serialized).not.toMatch(/CIDR|credentialRef|privateKey|clientSecret|webhookSecret|credentialToken|10\.0\.0\.0/);
    });

    it("routes every setup provider call through the deployment endpoint policy that Agent options cannot disable", async () => {
        const lookups: string[] = [];
        const policy = new RemoteEndpointPolicy({ lookup: async hostname => {
            lookups.push(hostname);
            return [{ address: "169.254.169.254", family: 4 }];
        } });
        let observedFetch: typeof globalThis.fetch | undefined;
        const registry = new RepositoryOnboardingRegistry(((kind: string, connection: any) => {
            observedFetch = connection.fetch;
            return createRepositoryProvider(kind as "gitea", connection);
        }) as typeof createRepositoryProvider, undefined, policy);
        const provider = registry.provider("gitea", { baseUrl: "https://metadata.invalid", credential: async () => ({ kind: "access-token", token: "fixture" }) });
        expect(observedFetch).toBe(policy.fetch);
        await expect(provider.inspectConnection()).rejects.toMatchObject({ name: "RepositoryProviderError", code: "REMOTE_UNAVAILABLE" });
        expect(lookups).toEqual(["metadata.invalid"]);

        // The caller cannot smuggle a permissive transport or an allowlist through provider options.
        expect(() => assertRepositoryOnboardingSelection({ provider: "gitea", strategy: "access-token", options: {
            name: "gitea-main", baseUrl: "https://gitea.invalid", operatorIds: [], allowedCidrs: ["0.0.0.0/0"], allowPrivateNetwork: true,
        } })).toThrow(RepositoryOnboardingInputError);
        expect(() => assertRepositoryOnboardingSelection({ provider: "gitea", strategy: "access-token", options: {
            name: "gitea-main", baseUrl: "https://gitea.invalid", operatorIds: [], allowedPorts: [{ host: "gitea.invalid", port: 8443 }],
        } })).toThrow(RepositoryOnboardingInputError);
        expect(policy.allowedCidrs).toEqual([]);
        expect(policy.allowedPorts).toEqual([]);
        expect(() => policy.assertAddress("10.0.0.1")).toThrow(RemoteEndpointPolicyError);
        expect(() => policy.assertRequestUrl(new URL("https://gitea.invalid:8443/api/v1/version"))).toThrow(RemoteEndpointPolicyError);
    });
});
