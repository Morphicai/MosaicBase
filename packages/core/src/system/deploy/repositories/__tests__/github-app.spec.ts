import "reflect-metadata";
import { createHmac, randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { createRepositoryProvider } from "@mosaic-base/repository-provider";
import type { ProviderConnection, RepositoryProvider } from "@mosaic-base/repository-provider";
import { UserType } from "../../../../shared/enums/user.enum";
import { OperationLogService } from "../../../../shared/services/operation-log.service";
import { DeployControlPlane1793300000000 } from "../../../../migrations/1793300000000-DeployControlPlane";
import { ManagedRepositoryAccess1795300000000 } from "../../../../migrations/1795300000000-ManagedRepositoryAccess";
import { UniqueManagedReleaseSource1795400000000 } from "../../../../migrations/1795400000000-UniqueManagedReleaseSource";
import { GitHubAppRepositoryIntegration1797100000000 } from "../../../../migrations/1797100000000-GitHubAppRepository";
import { SecretsService } from "../../../secrets/secrets.service";
import { CodeSourceEntity } from "../../entities/code-source.entity";
import { DeployableAppEntity } from "../../entities/deployable-app.entity";
import { GitHubAppFlowEntity } from "../github-app.entity";
import { GitHubAppClient, GitHubAppsService } from "../github-app.service";
import { ManagedRepositoriesService } from "../managed-repositories.service";
import { ManagedRepositoryEntity, REPOSITORY_ENTITIES, RepositoryConnectionEntity, RepositoryCreateReceiptEntity, RepositoryGrantEntity } from "../storage.entity";

const admin = { id: "1", type: UserType.SUPER_ADMIN };
const writer = { id: "2", type: UserType.ORDINARY_USER };
const credentials = new Map<string, string>();
const converted = { appId: "12345", slug: "mosaic-acme", clientId: "Iv1.fixture", clientSecret: "client-secret",
    privateKey: "private-key", webhookSecret: "webhook-secret" };
const installation = { id: "77", appId: "12345", account: { id: "9", path: "acme", type: "Organization" },
    permissions: { contents: "read", administration: "write", metadata: "read" }, suspended: false };

describe("GitHub App repository integration", () => {
    let db: Connection;
    let service: GitHubAppsService;
    let repositories: ManagedRepositoriesService;
    let client: jest.Mocked<GitHubAppClient>;
    let secrets: { writeInternal: jest.Mock; resolve: jest.Mock };
    let providerConnection: ProviderConnection | undefined;

    beforeEach(async () => {
        credentials.clear();
        providerConnection = undefined;
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false,
            entities: [...REPOSITORY_ENTITIES, CodeSourceEntity, DeployableAppEntity] });
        const runner = db.createQueryRunner();
        await new DeployControlPlane1793300000000().up(runner);
        await new ManagedRepositoryAccess1795300000000().up(runner);
        await new UniqueManagedReleaseSource1795400000000().up(runner);
        await new GitHubAppRepositoryIntegration1797100000000().up(runner);
        await runner.release();
        secrets = {
            writeInternal: jest.fn(async (ref, _env, value) => { credentials.set(ref, value); return { version: 1 }; }),
            resolve: jest.fn(async ref => credentials.get(ref)),
        };
        const logs = { createLog: jest.fn(async () => null) } as unknown as OperationLogService;
        client = {
            convert: jest.fn(async (..._args: Parameters<GitHubAppClient["convert"]>) => converted),
            inspect: jest.fn(async (..._args: Parameters<GitHubAppClient["inspect"]>) => installation),
        };
        service = new GitHubAppsService(db.getRepository(GitHubAppFlowEntity), db.getRepository(RepositoryConnectionEntity),
            secrets as unknown as SecretsService, logs, client);
        const factory = ((kind: string, connection: ProviderConnection) => {
            providerConnection = connection;
            return { inspectConnection: jest.fn(async () => { await connection.credential(); return { id: "77", username: "acme" }; }) } as unknown as RepositoryProvider;
        }) as typeof createRepositoryProvider;
        repositories = new ManagedRepositoriesService(db.getRepository(RepositoryConnectionEntity), db.getRepository(ManagedRepositoryEntity),
            db.getRepository(RepositoryCreateReceiptEntity), db.getRepository(RepositoryGrantEntity), db.getRepository(GitHubAppFlowEntity),
            secrets as unknown as SecretsService, logs, factory);
    });
    afterEach(async () => { await db?.close(); });

    async function begin(webhookEnabled = true) {
        const result = await service.begin(admin, { name: "acme-github", organization: "acme", publicApiUrl: "http://localhost:8084/api",
            adminOrigin: "https://admin.example.test", webhookEnabled, operatorIds: ["2"] });
        return { result, createState: new URL(result.creationUrl).searchParams.get("state")!,
            setupState: new URL(result.manifest.setup_url).searchParams.get("state")! };
    }

    it("stores returned credentials, requires installation before connection, and accepts only idempotent callback replays", async () => {
        const { result, createState, setupState } = await begin();
        expect(result.manifest.default_permissions).toEqual({ contents: "read", administration: "write", metadata: "read" });
        expect(result.manifest.hook_attributes.active).toBe(true);
        expect(JSON.stringify(result)).not.toContain("private-key");
        await expect(service.convert(createState, "conversion-code")).resolves.toContain("githubState=created");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
        await expect(service.convert(createState, "conversion-code")).resolves.toContain("githubState=created");
        expect(client.convert).toHaveBeenCalledTimes(1);
        expect([...credentials.values()].sort()).toEqual(["client-secret", "private-key", "webhook-secret"]);

        await expect(service.install(setupState, "77")).resolves.toContain("githubState=installed");
        await expect(service.install(setupState, "77")).resolves.toContain("githubState=installed");
        expect(client.inspect).toHaveBeenCalledTimes(1);
        const connection = await db.getRepository(RepositoryConnectionEntity).findOneOrFail({ name: "acme-github" });
        expect(connection).toMatchObject({ provider: "github", authMode: "github-app", identityId: "77", enabled: true });
        expect((await repositories.listConnections(writer)).map(row => row.id)).toEqual([connection.id]);
        await expect(service.install(setupState, "78")).rejects.toThrow("GITHUB_APP_INSTALLATION_CHANGED");
        await repositories.probeConnection(writer, connection.id);
        expect(providerConnection?.baseUrl).toBe("https://github.com");
        await expect(providerConnection!.credential()).resolves.toEqual({ kind: "github-app", appId: "12345", installationId: "77", privateKey: "private-key" });
    });

    it("rejects expired and in-progress creation callbacks without contacting GitHub", async () => {
        const { result, createState } = await begin();
        await db.getRepository(GitHubAppFlowEntity).update(result.id, { expiresAt: new Date(Date.now() - 1000) });
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("GITHUB_APP_FLOW_EXPIRED");
        expect(client.convert).not.toHaveBeenCalled();
        expect((await service.list(admin))[0].state).toBe("expired");

        const second = await begin();
        await db.getRepository(GitHubAppFlowEntity).update(second.result.id, { state: "converting" });
        await expect(service.convert(second.createState, "conversion-code")).rejects.toThrow("GITHUB_APP_FLOW_IN_PROGRESS");
        expect(client.convert).not.toHaveBeenCalled();
        await expect(service.convert("unknown-state", "conversion-code")).rejects.toThrow("GITHUB_APP_STATE_INVALID");
    });

    it("keeps installation unavailable after an organization or permission mismatch", async () => {
        const { result, createState, setupState } = await begin();
        await service.convert(createState, "conversion-code");
        client.inspect.mockResolvedValueOnce({ ...installation, account: { id: "10", path: "other", type: "Organization" } });
        await expect(service.install(setupState, "77")).rejects.toThrow("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
        expect((await service.list(admin))[0]).toMatchObject({ state: "created", lastError: "GITHUB_APP_INSTALLATION_SCOPE_MISMATCH" });

        client.inspect.mockResolvedValueOnce({ ...installation, permissions: { contents: "read", administration: "read", metadata: "read" } });
        await expect(service.install(setupState, "77")).rejects.toThrow("GITHUB_APP_PERMISSIONS_INSUFFICIENT");
        await service.install(setupState, "77");
        expect(await db.getRepository(RepositoryConnectionEntity).count({ name: result.name })).toBe(1);
    });

    it("verifies webhooks, disables revoked installations, and never turns push into automatic deployment", async () => {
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
        const flow = await db.getRepository(GitHubAppFlowEntity).findOneOrFail(result.id);
        const connection = await db.getRepository(RepositoryConnectionEntity).findOneOrFail(flow.connectionId!);
        expect(flow.state).toBe("revoked");
        expect(connection.enabled).toBe(false);
        await expect(repositories.updateConnection(admin, connection.id, { enabled: true })).rejects.toThrow("GITHUB_APP_REVOKED");
        await expect(repositories.probeConnection(admin, connection.id)).resolves.toMatchObject({ lastCheckCode: "GITHUB_APP_REVOKED", enabled: false });

        const push = Buffer.from(JSON.stringify({ ref: "refs/heads/main", installation: { id: 77 } }));
        const pushSignature = "sha256=" + createHmac("sha256", "webhook-secret").update(push).digest("hex");
        await expect(service.webhook(result.id, push, { "x-hub-signature-256": pushSignature, "x-github-event": "push" }))
            .resolves.toEqual({ accepted: true, automaticDeployment: false });
    });

    it("supports an explicit manual-only private-network flow", async () => {
        const { result, createState, setupState } = await begin(false);
        expect(result.webhookMode).toBe("manual");
        expect(result.manifest.hook_attributes).toBeUndefined();
        expect(result.manifest.default_events).toBeUndefined();
        client.convert.mockResolvedValueOnce({ ...converted, webhookSecret: null });
        await service.convert(createState, "conversion-code");
        await service.install(setupState, "77");
        expect(await db.getRepository(RepositoryConnectionEntity).count({ provider: "github", enabled: true })).toBe(1);
    });

    it("marks a converted app unconfirmed if secure credential persistence fails", async () => {
        const { result, createState } = await begin();
        secrets.writeInternal.mockRejectedValueOnce(new Error("database unavailable"));
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("GITHUB_APP_CREDENTIAL_SAVE_FAILED");
        expect((await service.list(admin))[0]).toMatchObject({ state: "unconfirmed", lastError: "GITHUB_APP_CREDENTIAL_SAVE_FAILED" });
        await expect(service.convert(createState, "conversion-code")).rejects.toThrow("GITHUB_APP_FLOW_UNCONFIRMED");
        expect(client.convert).toHaveBeenCalledTimes(1);
        expect(result.connectionId).toBeNull();
    });
});
