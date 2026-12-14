import { PrivateDeploymentOrigins1798000000000 } from "../../../../migrations/1798000000000-PrivateDeploymentOrigins";
import { ApplicationDisplayNameOverride1798200000000 } from "../../../../migrations/1798200000000-ApplicationDisplayNameOverride";
import { ConfigService } from "@nestjs/config";
import "reflect-metadata";
import { createHmac, randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { createRepositoryProvider, RepositoryProviderError } from "@mosaic-base/repository-provider";
import type { ProviderConnection, RepositoryProvider } from "@mosaic-base/repository-provider";
import { AuthService } from "../../../auth/auth.service";
import { UserType } from "../../../../shared/enums/user.enum";
import { OperationLogService } from "../../../../shared/services/operation-log.service";
import { DeployControlPlane1793300000000 } from "../../../../migrations/1793300000000-DeployControlPlane";
import { ManagedRepositoryAccess1795300000000 } from "../../../../migrations/1795300000000-ManagedRepositoryAccess";
import { UniqueManagedReleaseSource1795400000000 } from "../../../../migrations/1795400000000-UniqueManagedReleaseSource";
import { GitHubAppRepositoryIntegration1797100000000 } from "../../../../migrations/1797100000000-GitHubAppRepository";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../../../../migrations/1797300000000-RepositoryProviderOnboardingMcp";
import { RepositoryIdentityMigration1797400000000 } from "../../../../migrations/1797400000000-RepositoryIdentityMigration";
import { GitHubAppOnboardingConsolidation1797500000000 } from "../../../../migrations/1797500000000-GitHubAppOnboardingConsolidation";
import { SecretsService } from "../../../secrets/secrets.service";
import { CodeSourceEntity } from "../../entities/code-source.entity";
import { DeployableAppEntity } from "../../entities/deployable-app.entity";
import { DeployDriverRegistry } from "../../contract/driver-registry";
import { CoolifyApiDriver } from "../../drivers/coolify-driver";
import { COOLIFY_TARGET_DRIVER_DESCRIPTOR } from "../../drivers/coolify-descriptor";
import { GitHubAppFlowEntity } from "../github-app.entity";
import { GitHubAppClient, GitHubAppsService } from "../github-app.service";
import { ManagedRepositoriesService } from "../managed-repositories.service";
import { ManagedRepositoryEntity, REPOSITORY_ENTITIES, RepositoryConnectionEntity, RepositoryCreateReceiptEntity, RepositoryGrantEntity } from "../storage.entity";
import { ONBOARDING_ENTITIES, OnboardingCallbackTicketEntity, OnboardingFlowEntity } from "../../onboarding/onboarding.entity";
import { RemoteEndpointPolicy } from "../../onboarding/remote-endpoint-policy";
import { OnboardingFlowService } from "../../onboarding/onboarding-flow.service";
import { RepositoryOnboardingCatalog } from "../repository-onboarding.catalog";
import { RepositoryOnboardingRegistry } from "../repository-onboarding.registry";
import { SecretEnrollmentService } from "../../onboarding/secret-enrollment.service";
import { SecretsServiceEnrollmentStore } from "../../onboarding/secret-enrollment-store";

const admin = { id: "1", type: UserType.SUPER_ADMIN };
const writer = { id: "2", type: UserType.ORDINARY_USER };
const credentials = new Map<string, string>();
const converted = { appId: "12345", slug: "mosaic-acme", clientId: "Iv1.fixture", clientSecret: "client-secret",
    privateKey: "private-key", webhookSecret: "webhook-secret" };
const installation = { id: "77", appId: "12345", account: { id: "9", path: "acme", type: "Organization" },
    permissions: { contents: "read", administration: "write", metadata: "read" }, suspended: false, apiVersion: "2022-11-28" };

function catalog() {
    const drivers = new DeployDriverRegistry();
    const driver = new CoolifyApiDriver();
    drivers.registerVerified(driver, { driverKey: driver.driverKey, cases: [], passed: true }, COOLIFY_TARGET_DRIVER_DESCRIPTOR);
    return new RepositoryOnboardingCatalog(new RepositoryOnboardingRegistry(createRepositoryProvider), drivers);
}

describe("GitHub App repository integration", () => {
    let db: Connection;
    let service: GitHubAppsService;
    let repositories: ManagedRepositoriesService;
    let onboarding: OnboardingFlowService;
    let secretEnrollment: SecretEnrollmentService;
    let client: jest.Mocked<GitHubAppClient>;
    let secrets: { writeInternal: jest.Mock; resolve: jest.Mock };
    let logs: { createLog: jest.Mock };
    let validateUser: jest.Mock;
    let inspectProvider: jest.Mock;
    let providerConnection: ProviderConnection | undefined;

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
        secrets = {
            writeInternal: jest.fn(async (ref, _env, value) => { credentials.set(ref, value); return { version: 1 }; }),
            resolve: jest.fn(async ref => credentials.get(ref)),
        };
        logs = { createLog: jest.fn(async () => null) };
        client = {
            convert: jest.fn(async (..._args: Parameters<GitHubAppClient["convert"]>) => converted),
            inspect: jest.fn(async (..._args: Parameters<GitHubAppClient["inspect"]>) => installation),
        };
        onboarding = new OnboardingFlowService(db.getRepository(OnboardingFlowEntity), db.getRepository("op_onboarding_command"),
            db.getRepository("op_onboarding_callback_ticket"), db.getRepository("op_onboarding_bind_receipt"));
        secretEnrollment = new SecretEnrollmentService(db.getRepository(OnboardingFlowEntity), db.getRepository("op_onboarding_secret_enrollment"),
            new SecretsServiceEnrollmentStore(secrets as unknown as SecretsService), onboarding, logs as unknown as OperationLogService);
        validateUser = jest.fn(async () => admin);
        service = new GitHubAppsService(db.getRepository(GitHubAppFlowEntity), db.getRepository(RepositoryConnectionEntity),
            secretEnrollment, logs as unknown as OperationLogService, client, onboarding, catalog(), new RemoteEndpointPolicy(), { validateUser } as unknown as AuthService,
            new ConfigService({ MOSAIC_ADMIN_PUBLIC_URL: "https://admin.example.test" }), { issuer: "http://localhost:8084" } as any);
        inspectProvider = jest.fn(async (connection: ProviderConnection) => {
            await connection.credential();
            return { id: "77", username: "acme" };
        });
        const factory = ((kind: string, connection: ProviderConnection) => {
            providerConnection = connection;
            return {
                inspectConnection: () => inspectProvider(connection),
                listRepositories: jest.fn(async () => { await connection.credential(); return { items: [], nextPage: null }; }),
            } as unknown as RepositoryProvider;
        }) as typeof createRepositoryProvider;
        repositories = new ManagedRepositoriesService(db.getRepository(RepositoryConnectionEntity), db.getRepository(ManagedRepositoryEntity),
            db.getRepository(RepositoryCreateReceiptEntity), db.getRepository(RepositoryGrantEntity), db.getRepository(GitHubAppFlowEntity),
            secrets as unknown as SecretsService, logs as unknown as OperationLogService, factory, service, secretEnrollment, new RemoteEndpointPolicy());
    });
    afterEach(async () => { await db?.close(); });

    async function begin(webhookEnabled = true, organization = "acme") {
        const result = await service.begin(admin, { name: "acme-github", organization, webhookEnabled, operatorIds: ["2"] });
        return { result, createState: new URL(result.creationUrl).searchParams.get("state")!,
            setupState: new URL(result.manifest.setup_url).searchParams.get("state")! };
    }

    it("uses the common flow, stores credentials before installation, and accepts only idempotent callback replays", async () => {
        const { result, createState, setupState } = await begin(true, "Acme");
        expect(result.manifest.default_permissions).toEqual({ contents: "read", administration: "write", metadata: "read" });
        expect(result.manifest.hook_attributes.active).toBe(true);
        for (const canary of [converted.privateKey, converted.clientSecret, converted.webhookSecret])
            expect(JSON.stringify(result)).not.toContain(canary);
        await expect(service.convert(createState, "conversion-code")).resolves.toContain("githubState=created");
        expect(client.convert).toHaveBeenCalledWith({ baseUrl: "https://github.com", fetch: expect.any(Function) }, "conversion-code");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
        expect((await onboarding.flows.findOneOrFail(result.id)).state).toBe("WAITING_EXTERNAL_AUTHORIZATION");
        expect(await db.getRepository("op_onboarding_callback_ticket").findOneOrFail({ flowId: result.id, action: "github-create" }))
            .toMatchObject({ state: "consumed", result: { flowId: result.id, state: "CREDENTIAL_STORED" } });
        expect((await secretEnrollment.receipts(result.id)).map(row => row.kind).sort()).toEqual(["client-secret", "private-key", "webhook-secret"]);
        await expect(service.convert(createState, "conversion-code")).resolves.toContain("githubState=created");
        await expect(service.convert(createState, "other-conversion-code")).rejects.toThrow("GITHUB_APP_CALLBACK_REUSED");
        expect(client.convert).toHaveBeenCalledTimes(1);
        expect([...credentials.values()].sort()).toEqual(["client-secret", "private-key", "webhook-secret"]);
        expect(JSON.stringify(logs.createLog.mock.calls)).not.toContain(converted.privateKey);
        expect(JSON.stringify(logs.createLog.mock.calls)).not.toContain(converted.clientSecret);
        expect(JSON.stringify(logs.createLog.mock.calls)).not.toContain(converted.webhookSecret);

        await expect(service.install(setupState, "77")).resolves.toContain("githubState=installed");
        await expect(service.install(setupState, "77")).resolves.toContain("githubState=installed");
        expect(client.inspect).toHaveBeenCalledTimes(1);
        const connection = await db.getRepository(RepositoryConnectionEntity).findOneOrFail({ name: "acme-github" });
        expect(connection).toMatchObject({ provider: "github", authMode: "github-app", identityId: "77", enabled: true });
        expect(connection.namespaces[0]).toMatchObject({ id: "9", instanceId: connection.instanceId, kind: "organization", path: "acme", parentId: null, depth: 0 });
        expect((await onboarding.flows.findOneOrFail(result.id)).state).toBe("READY");
        expect((await repositories.listConnections(writer)).map(row => row.id)).toEqual([connection.id]);
        await expect(service.install(setupState, "78")).rejects.toThrow("GITHUB_APP_INSTALLATION_CHANGED");
        await repositories.probeConnection(writer, connection.id);
        expect(providerConnection?.baseUrl).toBe("https://github.com");
        await expect(providerConnection!.credential()).resolves.toEqual({ kind: "github-app", appId: "12345", installationId: "77", privateKey: "private-key" });
    });

    it("reopens only for the initiating Admin, keeps callback URLs out of lists, and cancels old tickets", async () => {
        const { result, createState, setupState } = await begin(false);
        expect(result.manifest).toMatchObject({
            redirect_url: "http://localhost:8084/api/system/deploy/repositories/github/callback",
            url: "https://admin.example.test",
        });
        expect(result.manifest).not.toHaveProperty("hook_attributes");
        const items = await service.list(admin);
        expect(items[0]).toMatchObject({ state: "creating", canManage: true });
        expect(items[0]).not.toHaveProperty("creationUrl");
        expect(items[0]).not.toHaveProperty("manifest");
        expect(JSON.stringify(items)).not.toContain(createState);
        await expect(service.reopenCreation({ ...admin, id: "other" }, result.id)).rejects.toThrow("GITHUB_APP_FLOW_NOT_FOUND");
        const context = (await onboarding.flows.findOneOrFail(result.id)).context!;
        await onboarding.flows.update(result.id, { context: { ...context, publicApiUrl: "https://admin.example.test/api" } });
        await expect(service.reopenCreation(admin, result.id)).rejects.toThrow("GITHUB_APP_CALLBACK_ADDRESS_CHANGED");
        await onboarding.flows.update(result.id, { context });
        const reopened = await service.reopenCreation(admin, result.id);
        const reopenedState = new URL(reopened.creationUrl).searchParams.get("state")!;
        expect(reopened.id).toBe(result.id);
        expect(reopenedState).not.toBe(createState);

        await expect(service.cancel(admin, result.id)).resolves.toMatchObject({ state: "cancelled" });
        await expect(service.cancel(admin, result.id)).resolves.toMatchObject({ state: "cancelled" });
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("GITHUB_APP_FLOW_CANCELLED");
        await expect(service.convert(reopenedState, "conversion-code")).rejects.toThrow("GITHUB_APP_FLOW_CANCELLED");
        await expect(service.install(setupState, "77")).rejects.toThrow("GITHUB_APP_FLOW_CANCELLED");
        expect(client.convert).not.toHaveBeenCalled();
        expect(client.inspect).not.toHaveBeenCalled();
        expect((await begin(false)).result.id).not.toBe(result.id);
    });

    it("archives a cancelled record once and rejects stale callbacks", async () => {
        const { result, createState, setupState } = await begin();
        await expect(service.archive(writer, result.id)).rejects.toThrow("REPO_CONNECTION_ADMIN_REQUIRED");
        await expect(service.archive(admin, result.id)).rejects.toThrow("GITHUB_APP_ARCHIVE_NOT_READY");
        await service.cancel(admin, result.id);

        await expect(service.archive(admin, result.id)).resolves.toEqual({ archived: true });
        await expect(service.archive(admin, result.id)).resolves.toEqual({ archived: true });
        expect(await service.list(admin)).toEqual([]);
        expect(await db.getRepository(GitHubAppFlowEntity).findOne(result.id)).toBeDefined();
        expect(logs.createLog.mock.calls.filter(([row]) => row.action === "github-app-archived")).toHaveLength(1);
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("GITHUB_APP_ARCHIVED");
        await expect(service.install(setupState, "77")).rejects.toThrow("GITHUB_APP_ARCHIVED");
        expect(client.convert).not.toHaveBeenCalled();
    });

    it("requires a disabled connection with no repository or grant references before archiving", async () => {
        const { result, createState, setupState } = await begin();
        await service.convert(createState, "conversion-code");
        await service.install(setupState, "77");
        const connection = await db.getRepository(RepositoryConnectionEntity).findOneOrFail({ name: "acme-github" });
        await expect(service.archive(admin, result.id)).rejects.toThrow("GITHUB_APP_ARCHIVE_NOT_READY");
        await repositories.updateConnection(admin, connection.id, { enabled: false });
        const repo = db.getRepository(ManagedRepositoryEntity);
        const repositoryId = randomUUID();
        await repo.insert({
            id: repositoryId, connectionId: connection.id, instanceKey: connection.instanceKey, remoteId: "42", namespaceId: "9",
            namespacePath: "acme", namespaceKind: "organization", namespaceDepth: 0, name: "demo", path: "acme/demo",
            description: "", visibility: "private", sshUrl: "git@github.com:acme/demo.git", webUrl: "https://github.com/acme/demo",
            defaultBranch: "main", bound: true, lastCheckedAt: new Date(), createdBy: admin.id,
        });
        await expect(service.archive(admin, result.id)).rejects.toThrow("GITHUB_APP_ARCHIVE_IN_USE");

        const grants = db.getRepository(RepositoryGrantEntity);
        const grantId = randomUUID();
        await grants.insert({ id: grantId, repositoryId, targetId: "1", state: "verified", currentVersion: 1, createdBy: admin.id });
        await repo.update(repositoryId, { bound: false });
        await expect(service.archive(admin, result.id)).rejects.toThrow("GITHUB_APP_ARCHIVE_IN_USE");
        await grants.update(grantId, { state: "revoked" });

        const inspections = client.inspect.mock.calls.length;
        await expect(service.archive(admin, result.id)).resolves.toEqual({ archived: true });
        expect(await service.list(admin)).toEqual([]);
        expect(await repositories.listConnections(admin)).toEqual([]);
        await expect(repositories.updateConnection(admin, connection.id, { enabled: true })).rejects.toThrow("REPO_CONNECTION_NOT_FOUND");
        await expect(service.recover(admin, connection.id)).rejects.toThrow("GITHUB_APP_ARCHIVED");
        expect(client.inspect.mock.calls.length).toBe(inspections);
        expect(await db.getRepository(RepositoryConnectionEntity).findOneOrFail(connection.id)).toMatchObject({ enabled: false, identityId: "77" });
    });

    it("hands an unused create ticket to the hosted manifest page without issuing another create ticket", async () => {
        const { result, createState } = await begin(false);
        const handoff = await service.manifestHandoff(createState);
        expect(handoff.creationUrl).toBe(result.creationUrl);
        const { setup_url: handoffSetup, ...manifest } = handoff.manifest;
        const { setup_url: originalSetup, ...original } = result.manifest;
        expect(manifest).toEqual(original);
        expect(new URL(handoffSetup).pathname).toBe(new URL(originalSetup).pathname);
        expect(new URL(handoffSetup).searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{40,64}$/);
        expect(handoff.organization).toBe("acme");
        expect(new URL(handoff.creationUrl).searchParams.get("state")).toBe(createState);
        expect(handoff.expiresAt.getTime()).toBeGreaterThan(Date.now());
        expect(JSON.stringify(handoff)).not.toMatch(/privateKey|clientSecret|webhookSecret/);
        await expect(service.manifestHandoff("x".repeat(43))).rejects.toThrow("SETUP_CALLBACK_INVALID");
        await expect(service.manifestHandoff("short")).rejects.toThrow("SETUP_CALLBACK_INVALID");
        await service.cancel(admin, result.id);
        await expect(service.manifestHandoff(createState)).rejects.toThrow("GITHUB_APP_FLOW_STATE_INVALID");
    });

    it("reports only an expired create ticket as gone without advancing the flow or issuing tickets", async () => {
        const { result, createState } = await begin(false);
        const tickets = db.getRepository(OnboardingCallbackTicketEntity);
        const create = await tickets.findOneOrFail({ flowId: result.id, action: "github-create" });
        await tickets.update(create.id, { expiresAt: new Date(Date.now() - 1000) });
        const flowBefore = await onboarding.flows.findOneOrFail(result.id);
        const ticketsBefore = await tickets.find({ where: { flowId: result.id }, order: { id: "ASC" } });
        const auditCount = logs.createLog.mock.calls.length;

        await expect(service.manifestHandoff(createState)).rejects.toMatchObject({
            status: 410, response: { code: "SETUP_FLOW_EXPIRED", message: "SETUP_FLOW_EXPIRED" },
        });
        expect(await onboarding.flows.findOneOrFail(result.id)).toEqual(flowBefore);
        expect(await tickets.find({ where: { flowId: result.id }, order: { id: "ASC" } })).toEqual(ticketsBefore);
        expect(logs.createLog).toHaveBeenCalledTimes(auditCount);
        expect(client.convert).not.toHaveBeenCalled();
        expect(client.inspect).not.toHaveBeenCalled();
        expect(secrets.writeInternal).not.toHaveBeenCalled();
    });

    it("fences cancellation during conversion and rejects even consumed callbacks after cancelling a created App", async () => {
        const { result, createState, setupState } = await begin();
        let release!: () => void;
        const paused = new Promise<void>(resolve => { release = resolve; });
        let started!: () => void;
        const inFlight = new Promise<void>(resolve => { started = resolve; });
        client.convert.mockImplementationOnce(async () => { started(); await paused; return converted; });
        const creating = service.convert(createState, "conversion-code");
        await inFlight;
        try { await expect(service.cancel(admin, result.id)).rejects.toThrow("GITHUB_APP_FLOW_IN_PROGRESS"); }
        finally { release(); }
        await expect(creating).resolves.toContain("githubState=created");
        await expect(service.cancel(admin, result.id)).resolves.toMatchObject({ state: "cancelled", installUrl: null });
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("GITHUB_APP_FLOW_CANCELLED");
        await expect(service.install(setupState, "77")).rejects.toThrow("GITHUB_APP_FLOW_CANCELLED");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
    });

    it("keeps an installation callback and cancellation from committing competing outcomes", async () => {
        const { result, createState, setupState } = await begin();
        await service.convert(createState, "conversion-code");
        let release!: () => void;
        const paused = new Promise<void>(resolve => { release = resolve; });
        let started!: () => void;
        const inFlight = new Promise<void>(resolve => { started = resolve; });
        client.inspect.mockImplementationOnce(async () => { started(); await paused; return installation; });
        const installing = service.install(setupState, "77");
        await inFlight;
        try { await expect(service.cancel(admin, result.id)).rejects.toThrow("GITHUB_APP_FLOW_IN_PROGRESS"); }
        finally { release(); }
        await expect(installing).resolves.toContain("githubState=installed");
        await expect(service.cancel(admin, result.id)).rejects.toThrow("GITHUB_APP_FLOW_STATE_INVALID");
        expect((await service.list(admin))[0]).toMatchObject({ state: "installed" });
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(1);
    });

    it("recovers a lost installation callback after verifying App, organization and permissions", async () => {
        const { result, createState, setupState } = await begin();
        await service.convert(createState, "conversion-code");
        expect((await service.list(admin))[0]).toMatchObject({
            state: "created", installUrl: expect.stringMatching(/^https:\/\/github\.com\/apps\/[^/]+\/installations\/new$/),
        });
        client.inspect.mockResolvedValueOnce({ ...installation, appId: "999" });
        await expect(service.verifyInstallation(admin, result.id, "77")).rejects.toThrow("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
        client.inspect.mockResolvedValueOnce({ ...installation, account: { ...installation.account, path: "wrong-org" } });
        await expect(service.verifyInstallation(admin, result.id, "77")).rejects.toThrow("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
        client.inspect.mockResolvedValueOnce({ ...installation, permissions: { ...installation.permissions, administration: "read" } });
        await expect(service.verifyInstallation(admin, result.id, "77")).rejects.toThrow("GITHUB_APP_PERMISSIONS_INSUFFICIENT");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
        const installed = await service.verifyInstallation(admin, result.id, "77");
        expect(installed).toMatchObject({
            state: "installed", appId: converted.appId, installationId: "77",
            checkedAt: expect.any(Date), configuredAt: expect.any(Date),
        });
        expect(installed.managementUrl).toBe("https://github.com/organizations/acme/settings/installations/77");
        await expect(service.install(setupState, "77")).resolves.toContain("githubState=installed");
        await expect(service.install(setupState, "77")).resolves.toContain("githubState=installed");
        await expect(service.install(setupState, "78")).rejects.toThrow("GITHUB_APP_INSTALLATION_CHANGED");
        expect(client.inspect).toHaveBeenCalledTimes(4);
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(1);

        await repositories.updateConnection(admin, installed.connectionId!, { enabled: false });
        expect((await service.list(admin))[0]).toMatchObject({ state: "disabled", managementUrl: installed.managementUrl });
        await repositories.updateConnection(admin, installed.connectionId!, { enabled: true });
        expect((await service.list(admin))[0]).toMatchObject({ state: "installed" });
    });

    it("rejects expired and in-progress creation callbacks without contacting GitHub", async () => {
        const { result, createState } = await begin();
        await onboarding.flows.update(result.id, { expiresAt: new Date(Date.now() - 1000) });
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("GITHUB_APP_FLOW_EXPIRED");
        expect(client.convert).not.toHaveBeenCalled();
        expect((await service.list(admin))[0].state).toBe("expired");

        const second = await begin();
        await onboarding.flows.update(second.result.id, { unconfirmedAction: "credential-stored" });
        await expect(service.convert(second.createState, "conversion-code")).rejects.toThrow("GITHUB_APP_FLOW_IN_PROGRESS");
        expect(client.convert).not.toHaveBeenCalled();
        await expect(service.convert("unknown-state", "conversion-code")).rejects.toThrow("GITHUB_APP_STATE_INVALID");
    });

    it("keeps installation unavailable after an organization or permission mismatch and permits a governed retry", async () => {
        const { result, createState, setupState } = await begin();
        await service.convert(createState, "conversion-code");
        client.inspect.mockResolvedValueOnce({ ...installation, id: "78" });
        await expect(service.install(setupState, "77")).rejects.toThrow("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
        client.inspect.mockResolvedValueOnce({ ...installation, appId: "999" });
        await expect(service.install(setupState, "77")).rejects.toThrow("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
        client.inspect.mockResolvedValueOnce({ ...installation, account: { id: "10", path: "other", type: "Organization" } });
        await expect(service.install(setupState, "77")).rejects.toThrow("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
        expect(await onboarding.flows.findOneOrFail(result.id)).toMatchObject({ state: "FAILED", resumeState: "WAITING_EXTERNAL_AUTHORIZATION",
            failureCode: "GITHUB_APP_INSTALLATION_SCOPE_MISMATCH", retryable: true });

        client.inspect.mockResolvedValueOnce({ ...installation, permissions: { contents: "read", administration: "read", metadata: "read" } });
        await expect(service.install(setupState, "77")).rejects.toThrow("GITHUB_APP_PERMISSIONS_INSUFFICIENT");
        await service.install(setupState, "77");
        expect(await db.getRepository(RepositoryConnectionEntity).count({ name: result.name })).toBe(1);
        expect((await onboarding.flows.findOneOrFail(result.id)).state).toBe("READY");
    });

    it("verifies webhooks, makes REVOKED terminal for MCP, and reverifies installation during Admin recovery", async () => {
        const { result, createState, setupState } = await begin();
        await service.convert(createState, "conversion-code");
        await service.install(setupState, "77");
        const body = Buffer.from(JSON.stringify({ action: "deleted", installation: { id: 77 } }));
        await expect(service.webhook(result.id, body, { "x-hub-signature-256": "sha256=bad" })).rejects.toThrow("GITHUB_WEBHOOK_SIGNATURE_INVALID");
        const signature = "sha256=" + createHmac("sha256", "webhook-secret").update(body).digest("hex");
        await expect(service.webhook(result.id, body, { "x-hub-signature-256": signature, "x-github-event": "installation" }))
            .resolves.toEqual({ accepted: true, automaticDeployment: false });
        await expect(service.webhook(result.id, body, { "x-hub-signature-256": signature, "x-github-event": "installation" }))
            .resolves.toEqual({ accepted: true, automaticDeployment: false });
        const flow = await onboarding.flows.findOneOrFail(result.id);
        const connection = await db.getRepository(RepositoryConnectionEntity).findOneOrFail(flow.connectionId!);
        expect(flow).toMatchObject({ state: "REVOKED" });
        expect(onboarding.view(flow).nextActions).toEqual(["admin:recover-or-reconcile"]);
        expect(connection.enabled).toBe(false);
        client.inspect.mockRejectedValueOnce(new Error("GITHUB_APP_REVOKED"));
        await expect(repositories.updateConnection(admin, connection.id, { enabled: true })).rejects.toThrow("GITHUB_APP_REVOKED");
        await expect(repositories.probeConnection(admin, connection.id)).resolves.toMatchObject({ lastCheckCode: "GITHUB_APP_REVOKED", enabled: false });
        await repositories.updateConnection(admin, connection.id, { enabled: true });
        expect((await onboarding.flows.findOneOrFail(flow.id)).state).toBe("READY");
        expect(await repositories.setupConnections(admin)).toEqual([expect.objectContaining({ connectionId: connection.id, state: "READY" })]);

        const push = Buffer.from(JSON.stringify({ ref: "refs/heads/main", installation: { id: 77 } }));
        const pushSignature = "sha256=" + createHmac("sha256", "webhook-secret").update(push).digest("hex");
        await expect(service.webhook(result.id, push, { "x-hub-signature-256": pushSignature, "x-github-event": "push" }))
            .resolves.toEqual({ accepted: true, automaticDeployment: false });
    });

    async function installedFlow() {
        const { result, createState, setupState } = await begin();
        await service.convert(createState, "conversion-code");
        await service.install(setupState, "77");
        return onboarding.flows.findOneOrFail(result.id);
    }

    function persistRevocation(flowId: string) {
        return db.transaction(async manager => {
            const flow = await onboarding.revoke(flowId, manager);
            await manager.getRepository(RepositoryConnectionEntity).update(flow.connectionId!, {
                enabled: false, lastCheckCode: "GITHUB_APP_REVOKED",
            });
            return flow;
        });
    }

    it("rejects recovery when the revocation revision changes during installation verification", async () => {
        const installed = await installedFlow();
        const revoked = await persistRevocation(installed.id);
        const connections = db.getRepository(RepositoryConnectionEntity);
        client.inspect.mockImplementationOnce(async () => {
            await persistRevocation(installed.id);
            return installation;
        });

        await expect(repositories.updateConnection(admin, installed.connectionId!, { enabled: true, operatorIds: ["3"] }))
            .rejects.toThrow("GITHUB_APP_FLOW_STATE_INVALID");
        await expect(onboarding.flows.findOneOrFail(installed.id)).resolves.toMatchObject({
            state: "REVOKED", revision: revoked.revision + 1, resumeState: "READY",
        });
        await expect(connections.findOneOrFail(installed.connectionId!)).resolves.toMatchObject({
            enabled: false, lastCheckCode: "GITHUB_APP_REVOKED", operators: ["2"],
        });
    });

    it("fences a READY enable and checks the current Admin before committing", async () => {
        const installed = await installedFlow();
        const id = installed.connectionId!;
        validateUser.mockResolvedValueOnce(writer);
        await expect(repositories.updateConnection(admin, id, { enabled: true, operatorIds: ["3"] }))
            .rejects.toThrow("REPO_CONNECTION_ADMIN_REQUIRED");
        await expect(onboarding.flows.findOneOrFail(installed.id)).resolves.toMatchObject({ revision: installed.revision, state: "READY" });

        const inspections = client.inspect.mock.calls.length;
        await repositories.updateConnection(admin, id, { enabled: false });
        await expect(repositories.updateConnection(admin, id, { enabled: true, operatorIds: ["3"] }))
            .resolves.toMatchObject({ enabled: true, lastCheckCode: "IDENTITY_VERIFIED", operatorIds: ["3"] });

        validateUser.mockImplementationOnce(async () => {
            await persistRevocation(installed.id);
            return admin;
        });
        await expect(repositories.updateConnection(admin, id, { enabled: true, operatorIds: ["4"] }))
            .rejects.toThrow("GITHUB_APP_FLOW_STATE_INVALID");
        expect(client.inspect).toHaveBeenCalledTimes(inspections);
        await expect(db.getRepository(RepositoryConnectionEntity).findOneOrFail(id)).resolves.toMatchObject({
            enabled: false, lastCheckCode: "GITHUB_APP_REVOKED", operators: ["3"],
        });
    });

    it.each(["AUTHENTICATION_FAILED", "GITHUB_APP_REVOKED"])(
        "reverifies a READY flow whose connection reports %s",
        async lastCheckCode => {
            const installed = await installedFlow();
            const id = installed.connectionId!;
            const connections = db.getRepository(RepositoryConnectionEntity);
            await connections.update(id, { lastCheckCode });
            const enable = () => repositories.updateConnection(admin, id, { enabled: true, operatorIds: [writer.id, "3"] });
            await expect(repositories.setupConnections(writer)).resolves.toMatchObject([{ connectionId: id, state: "REVOKED" }]);

            client.inspect.mockRejectedValueOnce(new RepositoryProviderError("AUTHENTICATION_FAILED"));
            await expect(enable()).rejects.toThrow("AUTHENTICATION_FAILED");
            client.inspect.mockResolvedValueOnce({ ...installation, id: "88" });
            await expect(enable()).rejects.toThrow("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
            await expect(connections.findOneOrFail(id)).resolves.toMatchObject({ lastCheckCode, operators: [writer.id] });
            await expect(onboarding.flows.findOneOrFail(installed.id)).resolves.toMatchObject({ state: "READY", revision: installed.revision });
            await expect(repositories.discover(writer, id, "9", 1)).rejects.toThrow(lastCheckCode);

            await expect(enable()).resolves.toMatchObject({ enabled: true, lastCheckCode: "IDENTITY_VERIFIED", operatorIds: [writer.id, "3"] });
            await expect(repositories.setupConnections(writer)).resolves.toMatchObject([{ connectionId: id, state: "READY" }]);
            await expect(repositories.discover(writer, id, "9", 1)).resolves.toEqual({ items: [], nextPage: null });
        },
    );

    it("keeps a newer connection check and rolls back the flow compare-and-set", async () => {
        const installed = await installedFlow();
        const id = installed.connectionId!;
        const connections = db.getRepository(RepositoryConnectionEntity);
        await connections.update(id, { lastCheckCode: "AUTHENTICATION_FAILED", lastCheckedAt: new Date("2026-01-01T00:00:00Z") });
        const lastCheckedAt = new Date("2026-01-01T00:00:01Z");
        client.inspect.mockImplementationOnce(async () => {
            await connections.update(id, { lastCheckedAt });
            return installation;
        });

        await expect(repositories.updateConnection(admin, id, { enabled: true, operatorIds: ["3"] }))
            .rejects.toThrow("GITHUB_APP_CONNECTION_CONFLICT");
        await expect(connections.findOneOrFail(id)).resolves.toMatchObject({
            lastCheckCode: "AUTHENTICATION_FAILED", lastCheckedAt, operators: [writer.id],
        });
        await expect(onboarding.flows.findOneOrFail(installed.id)).resolves.toMatchObject({ state: "READY", revision: installed.revision });
    });

    it("fences a repeated authentication failure even at the same stored timestamp", async () => {
        const installed = await installedFlow();
        const id = installed.connectionId!;
        const connections = db.getRepository(RepositoryConnectionEntity);
        const lastCheckedAt = new Date("2026-01-01T00:00:00Z");
        await connections.update(id, { lastCheckCode: "AUTHENTICATION_FAILED", lastCheckedAt });
        client.inspect.mockImplementationOnce(async () => {
            inspectProvider.mockRejectedValueOnce(new RepositoryProviderError("AUTHENTICATION_FAILED"));
            await expect(repositories.probeConnection(writer, id)).resolves.toMatchObject({ lastCheckCode: "AUTHENTICATION_FAILED" });
            // Model a database storing both checks at the same timestamp precision.
            await connections.update(id, { lastCheckedAt });
            return installation;
        });

        await expect(repositories.updateConnection(admin, id, { enabled: true, operatorIds: ["3"] }))
            .rejects.toThrow("GITHUB_APP_FLOW_STATE_INVALID");
        await expect(connections.findOneOrFail(id)).resolves.toMatchObject({
            lastCheckCode: "AUTHENTICATION_FAILED", lastCheckedAt, operators: [writer.id],
        });
        await expect(onboarding.flows.findOneOrFail(installed.id)).resolves.toMatchObject({ state: "READY", revision: installed.revision + 1 });
    });

    it("rolls back flow and operator updates when the connection write fails and can retry", async () => {
        const installed = await installedFlow();
        const id = installed.connectionId!;
        const revoked = await persistRevocation(installed.id);
        await db.query("CREATE TRIGGER reject_fixture_enable BEFORE UPDATE OF enabled ON op_repo_connection " +
            "WHEN NEW.enabled = 1 BEGIN SELECT RAISE(ABORT, 'fixture connection write failed'); END");
        const enable = () => repositories.updateConnection(admin, id, { enabled: true, operatorIds: ["3"] });
        await expect(enable()).rejects.toThrow("fixture connection write failed");
        await expect(onboarding.flows.findOneOrFail(installed.id)).resolves.toMatchObject({ state: "REVOKED", revision: revoked.revision });
        await expect(db.getRepository(RepositoryConnectionEntity).findOneOrFail(id)).resolves.toMatchObject({
            enabled: false, lastCheckCode: "GITHUB_APP_REVOKED", operators: ["2"],
        });

        await db.query("DROP TRIGGER reject_fixture_enable");
        await expect(enable()).resolves.toMatchObject({ enabled: true, lastCheckCode: "IDENTITY_VERIFIED", operatorIds: ["3"] });
        await expect(onboarding.flows.findOneOrFail(installed.id)).resolves.toMatchObject({ state: "READY", revision: revoked.revision + 1 });
    });

    it("reverifies a flow left disabled by a previous interrupted recovery", async () => {
        const installed = await installedFlow();
        const revoked = await persistRevocation(installed.id);
        await onboarding.flows.update(installed.id, { state: "DISABLED", revision: revoked.revision + 1, resumeState: null,
            failureCode: null, retryable: true });
        const inspections = client.inspect.mock.calls.length;
        await expect(repositories.updateConnection(admin, installed.connectionId!, { enabled: true }))
            .resolves.toMatchObject({ enabled: true, lastCheckCode: "IDENTITY_VERIFIED", operatorIds: ["2"] });
        expect(client.inspect).toHaveBeenCalledTimes(inspections + 1);
        await expect(onboarding.flows.findOneOrFail(installed.id)).resolves.toMatchObject({
            state: "READY", revision: revoked.revision + 2, retryable: false,
        });
    });

    it("supports an explicit manual-only private-network flow", async () => {
        const { result, createState, setupState } = await begin(false);
        expect((await service.list(admin))[0].webhookMode).toBe("manual");
        expect(result.manifest).not.toHaveProperty("hook_attributes");
        expect(result.manifest).not.toHaveProperty("default_events");
        client.convert.mockResolvedValueOnce({ ...converted, webhookSecret: null });
        await service.convert(createState, "conversion-code");
        await service.install(setupState, "77");
        expect(await db.getRepository(RepositoryConnectionEntity).count({ provider: "github", enabled: true })).toBe(1);
        expect([...credentials.values()].sort()).toEqual(["client-secret", "private-key"]);
        expect((await secretEnrollment.receipts(result.id)).map(row => row.kind).sort()).toEqual(["client-secret", "private-key"]);
        await expect(service.webhook(result.id, Buffer.from("{}"), {})).rejects.toThrow("GITHUB_APP_FLOW_NOT_FOUND");
    });

    it("negotiates the GitHub API version and installation permissions before reaching common READY", async () => {
        const { result, createState, setupState } = await begin();
        await service.convert(createState, "conversion-code");
        await service.install(setupState, "77");
        const flow = await onboarding.flows.findOneOrFail(result.id);
        expect(flow.state).toBe("READY");
        expect(flow.capabilities).toMatchObject({ apiVersion: "2022-11-28", organization: true, contentsRead: true, administrationWrite: true });
        expect(flow.remoteIdentity).toMatchObject({ appId: "12345", installationId: "77", namespaceId: "9" });
        const connection = await db.getRepository(RepositoryConnectionEntity).findOneOrFail({ name: "acme-github" });
        expect(connection).toMatchObject({ provider: "github", authMode: "github-app", enabled: true, identityId: "77" });
        expect(connection.namespaces).toEqual([{ id: "9", instanceId: connection.instanceId, kind: "organization",
            path: "acme", parentId: null, depth: 0 }]);
    });

    it("rejects a suspended or downgraded-version installation without creating a connection", async () => {
        const first = await begin();
        await service.convert(first.createState, "conversion-code");
        client.inspect.mockResolvedValueOnce({ ...installation, suspended: true });
        await expect(service.install(first.setupState, "77")).rejects.toThrow("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);

        const second = await begin();
        await service.convert(second.createState, "conversion-code");
        client.inspect.mockResolvedValueOnce({ ...installation, apiVersion: "2021-11-15" });
        await expect(service.install(second.setupState, "77")).rejects.toThrow("REMOTE_REJECTED");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
        expect((await onboarding.flows.findOneOrFail(second.result.id)).state).toBe("FAILED");
    });

    it.each(["REMOTE_UNAVAILABLE", "INVALID_RESPONSE"] as const)("keeps Manifest ticket ownership after %s", async code => {
        const { createState } = await begin();
        client.convert.mockRejectedValueOnce(new RepositoryProviderError(code));
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("GITHUB_APP_FLOW_UNCONFIRMED");
        expect((await onboarding.findTicket(createState, "github-create")).state).toBe("consumed");
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("GITHUB_APP_FLOW_UNCONFIRMED");
        await expect(service.convert(createState, "different-code")).rejects.toThrow("GITHUB_APP_FLOW_UNCONFIRMED");
        expect(client.convert).toHaveBeenCalledTimes(1);
    });

    it("distinguishes an explicit Manifest rejection from uncertainty", async () => {
        const { createState } = await begin();
        client.convert.mockRejectedValueOnce(new RepositoryProviderError("FORBIDDEN", 403));
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("FORBIDDEN");
        expect((await onboarding.findTicket(createState, "github-create")).state).toBe("active");
        expect((await service.list(admin))[0]).toMatchObject({ lastError: "FORBIDDEN" });
    });

    it("rolls back GitHub connection and installation details if the completion receipt cannot be saved", async () => {
        const { result, createState, setupState } = await begin();
        await service.convert(createState, "conversion-code");
        await db.query(`CREATE TRIGGER fixture_reject_ready_receipt BEFORE UPDATE ON op_onboarding_command
            WHEN NEW.state = 'completed' AND json_extract(NEW.result_json, '$.state') = 'READY'
            BEGIN SELECT RAISE(ABORT, 'fixture receipt write failed'); END`);
        await expect(service.install(setupState, "77")).rejects.toThrow("GITHUB_APP_FLOW_UNCONFIRMED");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
        expect(await db.getRepository(GitHubAppFlowEntity).findOneOrFail(result.id)).toMatchObject({ installationId: null, connectionId: null });
        expect(await onboarding.flows.findOneOrFail(result.id)).toMatchObject({
            state: "SCOPE_CONFIGURED", failureCode: "SETUP_OUTCOME_UNCONFIRMED", connectionId: null,
        });
    });

    it("marks a converted app unconfirmed if secure credential persistence fails", async () => {
        const { result, createState } = await begin();
        secrets.writeInternal.mockRejectedValueOnce(new Error("database unavailable"));
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("GITHUB_APP_CREDENTIAL_SAVE_FAILED");
        expect((await service.list(admin))[0]).toMatchObject({ state: "unconfirmed", lastError: "GITHUB_APP_CREDENTIAL_SAVE_FAILED" });
        expect(await secretEnrollment.receipts(result.id)).toEqual([]);
        expect((await db.getRepository(GitHubAppFlowEntity).findOneOrFail(result.id)).appId).toBeNull();
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("GITHUB_APP_FLOW_UNCONFIRMED");
        expect(client.convert).toHaveBeenCalledTimes(1);
        expect(result.connectionId).toBeNull();
    });
});
