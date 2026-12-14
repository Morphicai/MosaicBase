import { PrivateDeploymentOrigins1798000000000 } from "../../../migrations/1798000000000-PrivateDeploymentOrigins";
import { ApplicationDisplayNameOverride1798200000000 } from "../../../migrations/1798200000000-ApplicationDisplayNameOverride";
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { createRepositoryProvider, RepositoryProviderError } from "@mosaic-base/repository-provider";
import type { ProviderConnection, RepositoryProvider } from "@mosaic-base/repository-provider";
import { DeployControlPlane1793300000000 } from "../../../migrations/1793300000000-DeployControlPlane";
import { ManagedRepositoryAccess1795300000000 } from "../../../migrations/1795300000000-ManagedRepositoryAccess";
import { UniqueManagedReleaseSource1795400000000 } from "../../../migrations/1795400000000-UniqueManagedReleaseSource";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../../../migrations/1797300000000-RepositoryProviderOnboardingMcp";
import { RepositoryIdentityMigration1797400000000 } from "../../../migrations/1797400000000-RepositoryIdentityMigration";
import { GitHubAppRepositoryIntegration1797100000000 } from "../../../migrations/1797100000000-GitHubAppRepository";
import { GitHubAppOnboardingConsolidation1797500000000 } from "../../../migrations/1797500000000-GitHubAppOnboardingConsolidation";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { CodeSourceEntity } from "../entities/code-source.entity";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { DeployDriverRegistry } from "../contract/driver-registry";
import { CoolifyApiDriver } from "../drivers/coolify-driver";
import { COOLIFY_TARGET_DRIVER_DESCRIPTOR } from "../drivers/coolify-descriptor";
import { GitHubAppFlowEntity } from "../repositories/github-app.entity";
import { ManagedRepositoryEntity, REPOSITORY_ENTITIES, RepositoryConnectionEntity } from "../repositories/storage.entity";
import { RepositoryOnboardingCatalog } from "../repositories/repository-onboarding.catalog";
import { RepositoryOnboardingRegistry } from "../repositories/repository-onboarding.registry";
import { SecretsService } from "../../secrets/secrets.service";
import { OnboardingError, OnboardingFlowService } from "./onboarding-flow.service";
import { ONBOARDING_ENTITIES, OnboardingFlowEntity } from "./onboarding.entity";
import { RemoteEndpointPolicy } from "./remote-endpoint-policy";
import { SecretEnrollmentService } from "./secret-enrollment.service";
import { SecretsServiceEnrollmentStore } from "./secret-enrollment-store";
import { TokenRepositoryOnboardingAdapter } from "./token-repository-onboarding.adapter";

const actor = { actorId: "1", clientId: "admin:1" };
const userNamespace = { id: "21", path: "alice", kind: "user", parentId: null, depth: 0 };
const orgNamespace = { id: "31", path: "acme", kind: "organization", parentId: null, depth: 0 };
const sha = "a".repeat(40);

describe("access-token repository onboarding adapter", () => {
    let db: Connection;
    let onboarding: OnboardingFlowService;
    let secretEnrollment: SecretEnrollmentService;
    let adapter: TokenRepositoryOnboardingAdapter;
    let catalog: RepositoryOnboardingCatalog;
    let registry: RepositoryOnboardingRegistry;
    let provider: RepositoryProvider;
    let providerConnection: ProviderConnection | undefined;
    const credentials = new Map<string, string>();
    let logs: { createLog: jest.Mock };

    function makeCatalog() {
        const drivers = new DeployDriverRegistry();
        const driver = new CoolifyApiDriver();
        drivers.registerVerified(driver, { driverKey: driver.driverKey, cases: [], passed: true }, COOLIFY_TARGET_DRIVER_DESCRIPTOR);
        return new RepositoryOnboardingCatalog(registry, drivers);
    }

    beforeEach(async () => {
        credentials.clear();
        providerConnection = undefined;
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false,
            entities: [...REPOSITORY_ENTITIES, ...ONBOARDING_ENTITIES, CodeSourceEntity, DeployableAppEntity] });
        const runner = db.createQueryRunner();
        await new DeployControlPlane1793300000000().up(runner);
        await new ManagedRepositoryAccess1795300000000().up(runner);
        await new UniqueManagedReleaseSource1795400000000().up(runner);
        await new GitHubAppRepositoryIntegration1797100000000().up(runner);
        await new RepositoryProviderOnboardingMcp1797300000000().up(runner);
        await new RepositoryIdentityMigration1797400000000(async () => { throw new Error("no existing rows expected"); }).up(runner);
        await new GitHubAppOnboardingConsolidation1797500000000().up(runner);
        await new PrivateDeploymentOrigins1798000000000().up(runner);
        await new ApplicationDisplayNameOverride1798200000000().up(runner);
        await runner.release();
        logs = { createLog: jest.fn(async () => null) };
        const secrets = {
            writeInternal: jest.fn(async (ref, _environment, value) => { credentials.set(ref, value); return { version: 1 }; }),
            resolve: jest.fn(async ref => credentials.get(ref)),
        };
        onboarding = new OnboardingFlowService(db.getRepository(OnboardingFlowEntity), db.getRepository("op_onboarding_command"),
            db.getRepository("op_onboarding_callback_ticket"), db.getRepository("op_onboarding_bind_receipt"));
        secretEnrollment = new SecretEnrollmentService(db.getRepository(OnboardingFlowEntity), db.getRepository("op_onboarding_secret_enrollment"),
            new SecretsServiceEnrollmentStore(secrets as unknown as SecretsService), onboarding, logs as unknown as OperationLogService);
        provider = {
            inspectConnection: jest.fn(async () => ({ id: "21", username: "alice" })),
            negotiateVersion: jest.fn(async () => ({ version: "1.22.1", apiVersion: "v1" })),
            getNamespace: jest.fn(async (ref: { id?: string; path?: string; kind?: string }) => {
                // The requested kind is authoritative for the dispatch; a server answer that disagrees is a drift.
                if (ref.kind === "user") return ref.path === "alice" || ref.id === userNamespace.id ? userNamespace : orgNamespace;
                if (ref.kind === "subgroup") return { id: "12", path: "org/child", kind: "subgroup", parentId: "11", depth: 1 };
                return orgNamespace;
            }) as jest.Mock,
            listRepositories: jest.fn(async () => ({ items: [], nextPage: null })),
        } as unknown as RepositoryProvider;
        const factory = ((kind: string, connection: ProviderConnection) => {
            providerConnection = connection;
            if (kind === "github") return createRepositoryProvider("github", connection);
            return provider;
        }) as typeof createRepositoryProvider;
        registry = new RepositoryOnboardingRegistry(factory, ["github", "gitea", "gitlab"], new RemoteEndpointPolicy());
        catalog = makeCatalog();
        adapter = new TokenRepositoryOnboardingAdapter(db.getRepository(RepositoryConnectionEntity), registry, secretEnrollment);
    });
    afterEach(async () => { await db?.close(); });

    async function startTokenFlow(kind: "gitea" | "gitlab", baseUrl = "https://forge.invalid", name = `${kind}-main`) {
        const support = catalog.get();
        const flow = await onboarding.start({ ...actor, commandId: randomUUID(), flowVersion: support.flowVersion,
            catalogRevision: support.catalogRevision, resource: { provider: kind, strategy: "access-token",
                options: { name, baseUrl, operatorIds: ["2"] } } }, support);
        return onboarding.advance({ ...actor, flowId: flow.flowId, commandId: randomUUID(), expectedRevision: flow.revision,
            action: "external-authorization" }, { supportsSnapshot: () => true, execute: async () => ({}) });
    }

    it("walks a Gitea access-token flow from credential storage to common READY with version negotiation", async () => {
        const waiting = await startTokenFlow("gitea");
        const secretRef = `onboarding/TOKEN_${waiting.flowId.replace(/-/g, "").toUpperCase()}`;
        await secretEnrollment.store({ flowId: waiting.flowId, kind: "access-token", secretRef, value: "gitea-fixture-token",
            caller: `onboarding-flow:${waiting.flowId}`, ownerType: "onboarding-flow" });
        const stored = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: waiting.revision, action: "credential-stored" }, { supportsSnapshot: () => true, execute: async () => ({}) });
        expect(stored.state).toBe("CREDENTIAL_STORED");

        const verified = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: stored.revision, action: "verify" }, adapter);
        expect(verified).toMatchObject({ state: "IDENTITY_VERIFIED", remoteIdentity: { id: "21", username: "alice", kind: "gitea" },
            capabilities: { version: "1.22.1", apiVersion: "v1", tokenVerified: true } });
        expect(providerConnection?.baseUrl).toBe("https://forge.invalid");
        expect(await providerConnection!.credential()).toEqual({ kind: "access-token", token: "gitea-fixture-token" });

        const scoped = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: verified.revision, action: "configure", input: { namespaces: [{ path: "alice", kind: "user" }] } }, adapter);
        expect(scoped.state).toBe("SCOPE_CONFIGURED");
        expect((scoped.remoteIdentity as any).namespaces).toEqual([userNamespace]);

        const ready = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: scoped.revision, action: "complete" }, adapter);
        expect(ready).toMatchObject({ state: "READY", capabilities: { namespacesReadVerified: true } });
        expect(provider.listRepositories).toHaveBeenCalledWith("21", 1, { id: "21", kind: "user" });
        const connection = await db.getRepository(RepositoryConnectionEntity).findOneOrFail({ id: ready.connectionId! });
        expect(connection).toMatchObject({ provider: "gitea", authMode: "access-token", identityId: "21", identityName: "alice",
            enabled: true, lastCheckCode: "IDENTITY_VERIFIED", credentialRef: secretRef });
        expect(connection.namespaces).toEqual([{ id: "21", instanceId: connection.instanceId, kind: "user", path: "alice", parentId: null, depth: 0 }]);
        expect(JSON.stringify(ready)).not.toContain("gitea-fixture-token");
        expect(JSON.stringify(logs.createLog.mock.calls)).not.toContain("gitea-fixture-token");
    });

    async function scopedTokenFixture() {
        const waiting = await startTokenFlow("gitea");
        const caller = `onboarding-flow:${waiting.flowId}`;
        await secretEnrollment.store({ flowId: waiting.flowId, kind: "access-token",
            secretRef: `onboarding/TOKEN_${waiting.flowId.replace(/-/g, "").toUpperCase()}`,
            value: "fixture-token", caller, ownerType: "onboarding-flow" });
        const advance = (expectedRevision: number, action: "credential-stored" | "verify" | "configure" | "complete", input = {}, commandId = randomUUID()) =>
            onboarding.advance({ ...actor, flowId: waiting.flowId, commandId, expectedRevision, action, input }, adapter);
        const stored = await advance(waiting.revision, "credential-stored");
        const verified = await advance(stored.revision, "verify");
        const scoped = await advance(verified.revision, "configure", { namespaces: [{ path: "alice", kind: "user" }] });
        return { waiting, scoped, advance };
    }

    it.each(["version", "namespace", "discovery denied"])("blocks completion after %s", async scenario => {
        const { scoped, advance } = await scopedTokenFixture();
        if (scenario === "version") (provider.negotiateVersion as jest.Mock).mockResolvedValueOnce({ version: "1.23.0", apiVersion: "v1" });
        if (scenario === "namespace") (provider.getNamespace as jest.Mock).mockResolvedValueOnce({ ...userNamespace, depth: 1 });
        if (scenario === "discovery denied")
            (provider.listRepositories as jest.Mock).mockRejectedValueOnce(new RepositoryProviderError("FORBIDDEN"));
        const failureCode = scenario === "version" ? "SETUP_ADAPTER_INCOMPATIBLE"
            : scenario === "namespace" ? "SETUP_SCOPE_INVALID" : "FORBIDDEN";
        await expect(advance(scoped.revision, "complete")).resolves.toMatchObject({ state: "FAILED", failureCode, connectionId: null });
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
    });

    it("rolls back a new connection if the completion receipt cannot be saved", async () => {
        const { scoped, advance } = await scopedTokenFixture();
        await db.query(`CREATE TRIGGER fixture_reject_receipt BEFORE UPDATE ON op_onboarding_command
            WHEN NEW.state = 'completed' BEGIN SELECT RAISE(ABORT, 'fixture receipt write failed'); END`);
        const commandId = randomUUID();
        await expect(advance(scoped.revision, "complete", {}, commandId)).rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
        expect(await onboarding.get({ ...actor, commandId })).toMatchObject({
            state: "SCOPE_CONFIGURED", connectionId: null, failureCode: "SETUP_OUTCOME_UNCONFIRMED",
        });
    });

    it("rejects a verify when the token identity cannot be resolved and keeps the flow retryable", async () => {
        const waiting = await startTokenFlow("gitea");
        const secretRef = `onboarding/TOKEN_${waiting.flowId.replace(/-/g, "").toUpperCase()}`;
        await secretEnrollment.store({ flowId: waiting.flowId, kind: "access-token", secretRef, value: "gitea-fixture-token",
            caller: `onboarding-flow:${waiting.flowId}`, ownerType: "onboarding-flow" });
        const stored = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: waiting.revision, action: "credential-stored" }, { supportsSnapshot: () => true, execute: async () => ({}) });
        (provider.inspectConnection as jest.Mock).mockRejectedValueOnce(new Error("upstream secret body"));
        await expect(onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: stored.revision, action: "verify" }, adapter)).rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
        const current = await onboarding.flows.findOneOrFail(waiting.flowId);
        expect(current.unconfirmedAction).toBe("verify");
        expect(JSON.stringify(current)).not.toContain("upstream secret body");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
    });

    it("rejects a scope that drifts from the requested namespace kind", async () => {
        const waiting = await startTokenFlow("gitea");
        const secretRef = `onboarding/TOKEN_${waiting.flowId.replace(/-/g, "").toUpperCase()}`;
        await secretEnrollment.store({ flowId: waiting.flowId, kind: "access-token", secretRef, value: "gitea-fixture-token",
            caller: `onboarding-flow:${waiting.flowId}`, ownerType: "onboarding-flow" });
        const stored = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: waiting.revision, action: "credential-stored" }, { supportsSnapshot: () => true, execute: async () => ({}) });
        const verified = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: stored.revision, action: "verify" }, adapter);
        const scoped = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: verified.revision, action: "configure",
            input: { namespaces: [{ path: "acme", kind: "user" }] } }, adapter);
        expect(scoped.state).toBe("FAILED");
        expect(scoped.failureCode).toBe("SETUP_SCOPE_INVALID");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
    });

    it("isolates identical remote IDs across two provider instances", async () => {
        const first = await startTokenFlow("gitea", "https://one.invalid");
        const second = await startTokenFlow("gitea", "https://two.invalid", "gitea-second");
        expect(first.instanceId).not.toBe(second.instanceId);
        for (const [index, flow] of [first, second].entries()) {
            const secretRef = `onboarding/TOKEN_${flow.flowId.replace(/-/g, "").toUpperCase()}`;
            await secretEnrollment.store({ flowId: flow.flowId, kind: "access-token", secretRef, value: `token-${index}`,
                caller: `onboarding-flow:${flow.flowId}`, ownerType: "onboarding-flow" });
            const stored = await onboarding.advance({ ...actor, flowId: flow.flowId, commandId: randomUUID(),
                expectedRevision: flow.revision, action: "credential-stored" }, { supportsSnapshot: () => true, execute: async () => ({}) });
            const verified = await onboarding.advance({ ...actor, flowId: flow.flowId, commandId: randomUUID(),
                expectedRevision: stored.revision, action: "verify" }, adapter);
            const scoped = await onboarding.advance({ ...actor, flowId: flow.flowId, commandId: randomUUID(),
                expectedRevision: verified.revision, action: "configure", input: { namespaces: [{ path: "alice", kind: "user" }] } }, adapter);
            await onboarding.advance({ ...actor, flowId: flow.flowId, commandId: randomUUID(),
                expectedRevision: scoped.revision, action: "complete" }, adapter);
        }
        const rows = await db.getRepository(RepositoryConnectionEntity).find({ order: { baseUrl: "ASC" } });
        expect(rows.map(row => [row.baseUrl, row.identityId])).toEqual([["https://one.invalid", "21"], ["https://two.invalid", "21"]]);
        expect(new Set(rows.map(row => row.instanceKey)).size).toBe(2);
        expect(new Set(rows.map(row => row.instanceId)).size).toBe(2);
        const bindings = await db.getRepository(ManagedRepositoryEntity).count();
        expect(bindings).toBe(0);
    });

    it("persists GitLab full_path, parent and depth through configure and complete", async () => {
        const waiting = await startTokenFlow("gitlab", "https://gitlab.invalid", "gitlab-main");
        const secretRef = `onboarding/TOKEN_${waiting.flowId.replace(/-/g, "").toUpperCase()}`;
        await secretEnrollment.store({ flowId: waiting.flowId, kind: "access-token", secretRef, value: "gitlab-fixture-token",
            caller: `onboarding-flow:${waiting.flowId}`, ownerType: "onboarding-flow" });
        const stored = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: waiting.revision, action: "credential-stored" }, { supportsSnapshot: () => true, execute: async () => ({}) });
        const verified = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: stored.revision, action: "verify" }, adapter);
        const subgroup = { id: "12", path: "org/child", kind: "subgroup", parentId: "11", depth: 1 };
        const scoped = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: verified.revision, action: "configure",
            input: { namespaces: [{ path: "org/child", kind: "subgroup" }] } }, adapter);
        expect(scoped.state).toBe("SCOPE_CONFIGURED");
        expect((scoped.remoteIdentity as any).namespaces).toEqual([subgroup]);
        const ready = await onboarding.advance({ ...actor, flowId: waiting.flowId, commandId: randomUUID(),
            expectedRevision: scoped.revision, action: "complete" }, adapter);
        const connection = await db.getRepository(RepositoryConnectionEntity).findOneOrFail({ id: ready.connectionId! });
        expect(connection.provider).toBe("gitlab");
        expect(connection.namespaces).toEqual([{ id: "12", instanceId: connection.instanceId, kind: "subgroup",
            path: "org/child", parentId: "11", depth: 1 }]);
    });

    it("fails closed when a GitLab instance reports an unusable version or insufficient permissions", async () => {
        const versionFlow = await startTokenFlow("gitlab", "https://gitlab.invalid", "gitlab-version");
        await secretEnrollment.store({ flowId: versionFlow.flowId, kind: "access-token",
            secretRef: `onboarding/TOKEN_${versionFlow.flowId.replace(/-/g, "").toUpperCase()}`, value: "gitlab-fixture-token",
            caller: `onboarding-flow:${versionFlow.flowId}`, ownerType: "onboarding-flow" });
        const versionStored = await onboarding.advance({ ...actor, flowId: versionFlow.flowId, commandId: randomUUID(),
            expectedRevision: versionFlow.revision, action: "credential-stored" }, { supportsSnapshot: () => true, execute: async () => ({}) });
        (provider.negotiateVersion as jest.Mock).mockRejectedValueOnce(
            new RepositoryProviderError("INVALID_RESPONSE"));
        const versionResult = await onboarding.advance({ ...actor, flowId: versionFlow.flowId, commandId: randomUUID(),
            expectedRevision: versionStored.revision, action: "verify" }, adapter);
        expect(versionResult).toMatchObject({ state: "FAILED", failureCode: "INVALID_RESPONSE" });

        const deniedFlow = await startTokenFlow("gitlab", "https://gitlab.invalid", "gitlab-denied");
        await secretEnrollment.store({ flowId: deniedFlow.flowId, kind: "access-token",
            secretRef: `onboarding/TOKEN_${deniedFlow.flowId.replace(/-/g, "").toUpperCase()}`, value: "gitlab-fixture-token",
            caller: `onboarding-flow:${deniedFlow.flowId}`, ownerType: "onboarding-flow" });
        const deniedStored = await onboarding.advance({ ...actor, flowId: deniedFlow.flowId, commandId: randomUUID(),
            expectedRevision: deniedFlow.revision, action: "credential-stored" }, { supportsSnapshot: () => true, execute: async () => ({}) });
        (provider.inspectConnection as jest.Mock).mockRejectedValueOnce(new RepositoryProviderError("FORBIDDEN", 403));
        const deniedResult = await onboarding.advance({ ...actor, flowId: deniedFlow.flowId, commandId: randomUUID(),
            expectedRevision: deniedStored.revision, action: "verify" }, adapter);
        expect(deniedResult).toMatchObject({ state: "FAILED", failureCode: "FORBIDDEN" });
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
    });
});
