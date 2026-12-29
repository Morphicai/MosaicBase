import { PrivateDeploymentOrigins1798000000000 } from "../../migrations/1798000000000-PrivateDeploymentOrigins";
import { ApplicationDisplayNameOverride1798200000000 } from "../../migrations/1798200000000-ApplicationDisplayNameOverride";
import { SecretsManagement1793200000000 } from "../../migrations/1793200000000-SecretsManagement";
import { ApplicationSecretEnrollment1797700000000 } from "../../migrations/1797700000000-ApplicationSecretEnrollment";
import { ApplicationSecretEnrollmentEntity } from "../deploy/entities/application-secret-enrollment.entity";
import { OnboardingRateLimitService } from "../deploy/onboarding/onboarding-rate-limit.service";
import { OnboardingCallbackService } from "../deploy/onboarding/onboarding-callback.service";
import { ConfigService } from "@nestjs/config";
import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { createRepositoryProvider, ProviderConnection, ProviderNamespace, RepositoryProviderError } from "@mosaic-base/repository-provider";
import { createHmac, randomUUID } from "node:crypto";
import { Connection, TableColumn, createConnection } from "typeorm";
import { DeployControlPlane1793300000000 } from "../../migrations/1793300000000-DeployControlPlane";
import { ApplicationDeliverySource1797800000000 } from "../../migrations/1797800000000-ApplicationDeliverySource";
import { ApplicationDeliveryEnvironment1797600000000 } from "../../migrations/1797600000000-ApplicationDeliveryEnvironment";
import { DeploymentAttempts1793400000000 } from "../../migrations/1793400000000-DeploymentAttempts";
import { UniqueManagedReleaseSource1795400000000 } from "../../migrations/1795400000000-UniqueManagedReleaseSource";
import { ApplicationLifecycleMcp1797200000000 } from "../../migrations/1797200000000-ApplicationLifecycleMcp";
import { ManagedRepositoryAccess1795300000000 } from "../../migrations/1795300000000-ManagedRepositoryAccess";
import { GitHubAppRepositoryIntegration1797100000000 } from "../../migrations/1797100000000-GitHubAppRepository";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../../migrations/1797300000000-RepositoryProviderOnboardingMcp";
import { RepositoryIdentityMigration1797400000000 } from "../../migrations/1797400000000-RepositoryIdentityMigration";
import { GitHubAppOnboardingConsolidation1797500000000 } from "../../migrations/1797500000000-GitHubAppOnboardingConsolidation";
import { UserType } from "../../shared/enums/user.enum";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { AuthService } from "../auth/auth.service";
import { DeployModule } from "../deploy/deploy.module";
import { DeployDriverRegistry } from "../deploy/contract/driver-registry";
import { DeployTargetEntity } from "../deploy/entities/deploy-target.entity";
import { DeploymentEntity } from "../deploy/entities/deployment.entity";
import { DeployIntegrationEntity } from "../deploy/entities/deploy-integration.entity";
import { DeploymentTargetOnboardingAdapter } from "../deploy/onboarding/deployment-target-onboarding.adapter";
import { DeployTargetService } from "../deploy/targets/deploy-target.service";
import { fakeCoolifyApi } from "../deploy/drivers/testing/fake-coolify-transport";
import { AppRegistrationService } from "../deploy/apps/app-registration.service";
import { DeployIntegrationService } from "../deploy/orchestration/integration-gate.service";
import { DeploymentOrchestrationService } from "../deploy/orchestration/deployment-orchestration.service";
import { DeploymentProjectionService } from "../deploy/projection/projection.service";
import { RepositoryGrantsService } from "../deploy/repositories/repository-grants.service";
import { ApplicationLifecycleMcpService } from "./application-lifecycle-mcp.service";
import { McpService } from "./mcp.service";
import { CodeSourceEntity } from "../deploy/entities/code-source.entity";
import { DeployableAppEntity } from "../deploy/entities/deployable-app.entity";
import { TokenRepositoryOnboardingAdapter } from "../deploy/onboarding/token-repository-onboarding.adapter";
import { OnboardingFlowService } from "../deploy/onboarding/onboarding-flow.service";
import { ONBOARDING_ENTITIES, OnboardingBindReceiptEntity, OnboardingFlowEntity, OnboardingRateLimitBucketEntity } from "../deploy/onboarding/onboarding.entity";
import { REMOTE_ENDPOINT_POLICY, RemoteEndpointPolicy } from "../deploy/onboarding/remote-endpoint-policy";
import { SECRET_ENROLLMENT_STORE, SecretEnrollmentStore } from "../deploy/onboarding/secret-enrollment-store";
import { SecretEnrollmentService } from "../deploy/onboarding/secret-enrollment.service";
import { GITHUB_APP_CLIENT, GitHubAppsService } from "../deploy/repositories/github-app.service";
import { ManagedRepositoriesService, REPOSITORY_PROVIDER_FACTORY } from "../deploy/repositories/managed-repositories.service";
import { RepositoryOnboardingCatalog } from "../deploy/repositories/repository-onboarding.catalog";
import { RepositoryOnboardingRegistry } from "../deploy/repositories/repository-onboarding.registry";
import { ManagedRepositoryEntity, REPOSITORY_ENTITIES, RepositoryConnectionEntity, RepositoryGrantEntity, RepositoryGrantKeyEntity } from "../deploy/repositories/storage.entity";
import { OAuthService } from "../oauth/oauth.service";
import { PermService } from "../perm/perm.service";
import { SecretsService } from "../secrets/secrets.service";
import { DeploymentOnboardingMcpService } from "./deployment-onboarding-mcp.service";
import { RepositoryManagementMcpService } from "./repository-management-mcp.service";
import { RepositoryCredentialService } from "../deploy/repositories/repository-credential.service";
import { REPOSITORY_MANAGEMENT_ENTITIES } from "../deploy/repositories/repository-management.entity";
import { RepositoryManagementCommand1798300000000 } from "../../migrations/1798300000000-RepositoryManagementCommand";
import { McpModule } from "./mcp.module";
import { McpToolsRegistry } from "./mcp-tools.registry";

const bootstrap = ["platform:deploy:bootstrap"];
const read = ["platform:deploy:read"];
const write = ["platform:deploy:write"];
const admin = { id: "1", type: UserType.SUPER_ADMIN };
const operator = { id: "2", type: UserType.ORDINARY_USER };
const outsider = { id: "3", type: UserType.ORDINARY_USER };
const credential = "test-provider-credential-canary";
const targetCredential = "tok-123";
const names: Record<string, ProviderNamespace> = {
    github: { id: "9", kind: "organization", path: "acme", parentId: null, depth: 0 },
    gitea: { id: "52", kind: "user", path: "alice", parentId: null, depth: 0 },
    gitlab: { id: "80", kind: "subgroup", path: "acme/tools", parentId: "79", depth: 1 },
};

const tokenCases: ["gitea" | "gitlab", ProviderNamespace][] = [
    ["gitea", names.gitea],
    ["gitea", { id: "53", kind: "organization", path: "acme", parentId: null, depth: 0 }],
    ["gitlab", { id: "54", kind: "user", path: "alice", parentId: null, depth: 0 }],
    ["gitlab", { id: "79", kind: "group", path: "acme", parentId: null, depth: 0 }],
    ["gitlab", names.gitlab],
];

function tokenProviderHttpFixture(provider: "gitea" | "gitlab", selection: ProviderNamespace) {
    const gitlab = provider === "gitlab";
    const personal = selection.kind === "user";
    const accountId = !gitlab && personal ? selection.id : "20";
    const owner = { id: selection.id, login: selection.path, type: personal ? "User" : "Organization" };
    const namespace = { id: selection.id, full_path: selection.path, parent_id: selection.parentId, kind: personal ? "user" : "group" };
    const address = "git@forge.example.test:" + selection.path + "/sample.git";
    const repository = gitlab ? { id: 42, namespace, name: "sample", visibility: "private", default_branch: "main",
        archived: false, path_with_namespace: selection.path + "/sample", ssh_url_to_repo: address, web_url: "https://fixture.invalid" }
        : { id: 42, owner, name: "sample", private: true, default_branch: "main", archived: false,
            full_name: selection.path + "/sample", ssh_url: address, html_url: "https://fixture.invalid" };
    const keys: { id: number; title: string; key: string; read_only?: boolean; can_push?: boolean }[] = [];
    const keyPath = gitlab ? "/projects/42/deploy_keys" : "/repos/" + selection.path + "/sample/keys";
    const listPath = gitlab ? personal ? "/users/alice/projects" : "/groups/" + selection.id + "/projects"
        : personal ? "/users/alice/repos" : "/orgs/" + selection.path + "/repos";
    const state = { discoveryAllowed: true, keyWrite: "denied" as "denied" | "accepted" | "lost-acknowledgement", revoked: false, keys, writes: 0, keyReads: 0, readbackWritable: false,
        moved: false, moveAfterListCheck: false, moveOnKeyRead: false };
    let checkingListScope = false;
    const fetch: typeof globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        const prefix = gitlab ? "/api/v4" : "/api/v1";
        expect(url.pathname.startsWith(prefix + "/")).toBe(true);
        const headers = new Headers(init?.headers);
        if (headers.get(gitlab ? "private-token" : "authorization") !== (gitlab ? credential : "token " + credential))
            throw new Error("Unexpected fixture authentication");
        const path = url.pathname.slice(prefix.length);
        const method = init?.method;
        const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
        if (state.revoked) return reply({ message: "upstream-body-canary" }, 401);
        if (method === "GET") {
            if (path === "/user") return reply({ id: accountId, login: "alice", username: "alice" });
            if (path === "/version") return reply({ version: gitlab ? "17.4.2" : "1.22.6" });
            if (!gitlab && !personal && path === "/user/orgs") return reply([{ id: selection.id, name: selection.path }]);
            if (gitlab && path === (personal ? "/namespaces/" : "/groups/") + selection.id) return reply(namespace);
            if (path === listPath) return state.discoveryAllowed ? reply([repository]) : reply({ message: "upstream-body-canary" }, 403);
            if (path === (gitlab ? "/projects/42" : "/repositories/42")) {
                const current = state.moved ? { ...repository, namespace: { ...namespace, full_path: "moved" } } : repository;
                if (checkingListScope) { checkingListScope = false; state.moved = true; }
                return reply(current);
            }
            if (path === keyPath) {
                checkingListScope = state.moveAfterListCheck;
                return reply(keys);
            }
            if (path === keyPath + "/13") {
                state.keyReads++;
                if (state.moveOnKeyRead) state.moved = true;
                if (!keys[0]) return reply({}, 404);
                return reply(state.readbackWritable ? { ...keys[0], ...(gitlab ? { can_push: true } : { read_only: false }) } : keys[0]);
            }
        }
        if (method === "POST" && path === keyPath) {
            state.writes++;
            const body = JSON.parse(String(init?.body));
            expect(gitlab ? body.can_push === false : body.read_only === true).toBe(true);
            if (state.keyWrite === "denied") return reply({ message: "upstream-body-canary" }, 403);
            keys.push({ ...body, id: 13 });
            return state.keyWrite === "accepted" ? reply(keys[0], 201) : reply({ message: "upstream-body-canary" }, 503);
        }
        if (method === "DELETE" && path === keyPath + "/13") {
            state.writes++;
            if (!keys.length) return reply({}, 404);
            keys.splice(0, 1);
            return new Response(null, { status: 204 });
        }
        throw new Error("Unexpected fixture Provider request");
    };
    return Object.assign(state, { fetch });
}

describe("Deployment onboarding MCP on migrated SQLite", () => {
    let db: Connection;
    let module: TestingModule;
    let service: DeploymentOnboardingMcpService;
    let catalog: RepositoryOnboardingCatalog;
    let held: string[];
    let namespace: ProviderNamespace;
    let revoked: boolean;
    let namespaceHidden: boolean;
    let installationSuspended: boolean;
    let probeGate: Promise<void> | undefined;
    let probeEntered: boolean;
    let grantCurrent: boolean;
    let remoteRetryAfter: number | undefined;
    let lastListed: jest.Mock;
    let providerHttp: typeof fetch | undefined;
    let githubClient: { convert: jest.Mock; inspect: jest.Mock };
    const registry = new McpToolsRegistry();
    let supplierCalls: string[];
    let invokeFixture: ((name: string, args: Record<string, unknown>) => Promise<any>) | undefined;
    let supplierReachable: boolean;
    let supplierRetryAfter: string | undefined;
    let manifestYaml: string;
    let commitSha: string;
    let logs: { createLog: jest.Mock };
    let secrets: SecretsService;

    beforeEach(async () => {
        held = ["platform:deploy:*"];
        revoked = false;
        namespaceHidden = false;
        installationSuspended = false;
        probeGate = undefined;
        probeEntered = false;
        grantCurrent = true;
        remoteRetryAfter = undefined;
        namespace = names.gitea;
        lastListed = jest.fn();
        providerHttp = undefined;
        supplierCalls = [];
        invokeFixture = undefined;
        supplierReachable = true;
        supplierRetryAfter = undefined;
        logs = { createLog: jest.fn(async () => null) };
        commitSha = "a".repeat(40);
        manifestYaml = `name: sample
domains: { default: sample.example.test }
services:
  - key: web
    source: { type: git-deploykey }
    build: { pack: dockerfile }
    port: 3000
`;
        const legacy = new Map<string, string>();
        const keys = new Map<string, { id: string; title: string; publicKey: string; readOnly: boolean }>();
        const supplier = fakeCoolifyApi();
        const policy = new RemoteEndpointPolicy();
        policy.fetch = async (input, init) => {
            const url = new URL(String(input));
            if (url.origin === "https://fixture.invalid" && providerHttp) return providerHttp(input, init);
            expect(url.origin).toBe("https://coolify.example.test");
            expect(new Headers(init?.headers).get("authorization")).toBe("Bearer " + targetCredential);
            supplierCalls.push(`${init?.method} ${url.pathname}`);
            if (!supplierReachable) throw new Error("fixture-network-canary");
            if (supplierRetryAfter !== undefined) return new Response("upstream-body-canary", { status: 429, headers: { "Retry-After": supplierRetryAfter } });
            const response = await supplier(url.origin, { method: init?.method as "GET", path: url.pathname + url.search,
                token: targetCredential, body: init?.body ? JSON.parse(String(init.body)) : undefined });
            return response.status === 204 ? new Response(null, { status: 204 }) : new Response(JSON.stringify(response.body ?? null), { status: response.status, headers: { "Content-Type": "application/json" } });
        };
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false,
            entities: [ApplicationSecretEnrollmentEntity, ...ONBOARDING_ENTITIES, ...REPOSITORY_ENTITIES, ...REPOSITORY_MANAGEMENT_ENTITIES, CodeSourceEntity, DeployableAppEntity, DeployTargetEntity, DeploymentEntity, DeployIntegrationEntity] });
        const runner = db.createQueryRunner();
        for (const migration of [new DeployControlPlane1793300000000(), new DeploymentAttempts1793400000000(),
            new ManagedRepositoryAccess1795300000000(), new UniqueManagedReleaseSource1795400000000(),
            new GitHubAppRepositoryIntegration1797100000000(), new ApplicationLifecycleMcp1797200000000(),
            new RepositoryProviderOnboardingMcp1797300000000(),
            new RepositoryIdentityMigration1797400000000(async () => { throw new Error("expected empty database"); }),
            new GitHubAppOnboardingConsolidation1797500000000(), new ApplicationDeliveryEnvironment1797600000000()]) await migration.up(runner);
        // The declaration migration also needs service directory tables outside this fixture.
        await runner.addColumn("op_deployment", new TableColumn({ name: "runtime_identity_digest", type: "varchar", length: "64", isNullable: true }));
        await runner.addColumn("op_deploy_integration", new TableColumn({ name: "directory_service_id", type: "int", isNullable: true }));
        await runner.addColumn("op_deploy_target", new TableColumn({ name: "runtime_invalidated_at", type: "datetime", isNullable: true }));
        await runner.addColumn("op_deployment", new TableColumn({ name: "runtime_invalidated_at", type: "datetime", isNullable: true }));
        await new ApplicationDeliverySource1797800000000().up(runner);
        await new SecretsManagement1793200000000().up(runner);
        await new ApplicationSecretEnrollment1797700000000().up(runner);
        await new PrivateDeploymentOrigins1798000000000().up(runner);
        await new ApplicationDisplayNameOverride1798200000000().up(runner);
        await new RepositoryManagementCommand1798300000000().up(runner);
        await runner.release();

        const stored = new Map<string, { value: string; caller: string }>();
        const store: SecretEnrollmentStore = {
            store: async ({ secretRef, value, caller }) => { stored.set(secretRef, { value, caller }); return { secretRef }; },
            resolve: async ({ secretRef, caller }) => {
                const entry = stored.get(secretRef);
                if (!entry || entry.caller !== caller) throw new Error("secret owner mismatch");
                return entry.value;
            },
        };
        const fixtureProvider = (kind: string, connection: ProviderConnection) => ({
            inspectConnection: async () => {
                // Only the first inspection after arming waits, so a concurrent call can still reach the remote.
                if (probeGate && !probeEntered) { probeEntered = true; await probeGate; }
                if (kind !== "github") expect(await connection.credential()).toEqual({ kind: "access-token", token: credential });
                if (revoked) throw new RepositoryProviderError("AUTHENTICATION_FAILED");
                if (remoteRetryAfter !== undefined) throw new RepositoryProviderError("RATE_LIMITED", 429, remoteRetryAfter);
                return { id: kind === "github" ? "77" : "20", username: "alice" };
            },
            negotiateVersion: async () => ({ version: "17.4.2", apiVersion: "fixture" }),
            getNamespace: async (ref: { id?: string; path?: string; kind?: string }) => {
                // GitHub answers a suspended installation before any namespace or permission applies.
                if (installationSuspended && kind === "github") throw new RepositoryProviderError("INSTALLATION_SUSPENDED", 403);
                const expected = Object.values(names).find(ns => ref.kind === ns.kind && (ref.id === ns.id || ref.path === ns.path));
                if (!expected) throw new RepositoryProviderError("NOT_ACCESSIBLE");
                if (namespaceHidden && expected.id === names.gitea.id) throw new RepositoryProviderError("FORBIDDEN");
                return expected;
            },
            listRepositories: async (...args: unknown[]) => {
                lastListed(...args);
                return { items: [remote(names[kind]), remote({ ...names[kind], id: "99" })], nextPage: Number(args[1]) + 1 };
            },
            listBranches: async () => ({ items: [{ name: "main", sha: commitSha }], nextPage: null }),
            readFileAtCommit: async (_id: string, sha: string) => ({ commitSha: sha, content: Buffer.from(manifestYaml) }),
            listDeployKeys: async () => ({ items: [...keys.values()], nextPage: null }),
            addReadOnlyDeployKey: async (_id: string, key: { title: string; publicKey: string }) => {
                const result = { ...key, id: "13", readOnly: true };
                keys.set(result.id, result);
                return result;
            },
            getDeployKey: async (_id: string, id: string) => keys.get(id),
            getRepository: async (id: string) => {
                if (id !== "42") throw new RepositoryProviderError("NOT_ACCESSIBLE");
                return remote(namespace);
            },
        }) as unknown as ReturnType<typeof createRepositoryProvider>;
        const factory: typeof createRepositoryProvider = (kind, connection) => {
            if (providerHttp && kind !== "github") {
                expect(connection.fetch).toBe(policy.fetch);
                return createRepositoryProvider(kind, connection);
            }
            return fixtureProvider(kind, connection);
        };
        githubClient = {
            convert: jest.fn(async () => ({ appId: "15", slug: "mosaic-acme", clientId: "fixture-client",
                privateKey: credential, clientSecret: credential, webhookSecret: credential })),
            inspect: jest.fn(async () => ({ id: "77", appId: "15", account: { id: "9", path: "acme", type: "Organization" },
                permissions: { contents: "read", administration: "write", metadata: "read" }, suspended: false, apiVersion: "2022-11-28" })),
        };
        const declared = Reflect.getMetadata("providers", DeployModule) as any[];
        const needed = [RepositoryOnboardingRegistry, DeployDriverRegistry, RepositoryOnboardingCatalog, OnboardingFlowService,
            TokenRepositoryOnboardingAdapter, SecretEnrollmentService, ManagedRepositoriesService, GitHubAppsService, RepositoryGrantsService,
            DeployTargetService, DeploymentTargetOnboardingAdapter, OnboardingRateLimitService, RepositoryCredentialService];
        expect(Reflect.getMetadata("providers", McpModule)).toContain(DeploymentOnboardingMcpService);
        expect(Reflect.getMetadata("exports", DeployModule)).toEqual(expect.arrayContaining(needed.slice(2)));
        secrets = {
            resolve: (secretRef: string, _env: string, caller: string) => secretRef.startsWith("onboarding/")
                ? store.resolve({ secretRef, caller }) : Promise.resolve(legacy.get(secretRef)),
            writeInternal: async (ref: string, _env: string, value: string) => { legacy.set(ref, value); return { version: 1 }; },
        } as unknown as SecretsService;
        module = await Test.createTestingModule({ providers: [
            DeploymentOnboardingMcpService, OnboardingCallbackService, RepositoryManagementMcpService,
            ...declared.filter(provider => needed.includes(provider.provide ?? provider)),
            ...[...ONBOARDING_ENTITIES, ...REPOSITORY_ENTITIES, ...REPOSITORY_MANAGEMENT_ENTITIES, DeployTargetEntity, DeploymentEntity].map(entity => ({ provide: getRepositoryToken(entity), useValue: db.getRepository(entity) })),
            { provide: PermService, useValue: { findUserPermissionCodes: async () => held } },
            { provide: AuthService, useValue: { validateUser: async () => ({ ...admin, perms: held }) } },
            { provide: ConfigService, useValue: { get: (key: string) => key === "MOSAIC_ADMIN_PUBLIC_URL" ? "https://admin.example.test" : undefined } },
            { provide: OAuthService, useValue: { issuer: "https://site.example.test", isSetupCallbackGrantCurrent: async () => grantCurrent } },
            { provide: GITHUB_APP_CLIENT, useValue: githubClient },
            { provide: REPOSITORY_PROVIDER_FACTORY, useValue: factory },
            { provide: REMOTE_ENDPOINT_POLICY, useValue: policy },
            { provide: SECRET_ENROLLMENT_STORE, useValue: store },
            { provide: SecretsService, useValue: secrets },
            { provide: OperationLogService, useValue: logs },
        ] }).compile();
        service = module.get(DeploymentOnboardingMcpService);
        catalog = module.get(RepositoryOnboardingCatalog);
    });
    afterEach(async () => {
        await module?.close();
        await db?.close();
    });

    function remote(ns: ProviderNamespace) {
        return { id: "42", namespace: ns, path: ns.path + "/sample", name: "sample", visibility: "private", archived: false, defaultBranch: "main",
            webUrl: "https://fixture.invalid/" + credential, sshUrl: `git@forge.example.test:${ns.path}/sample.git`, description: credential };
    }

    function call(name: string, input: Record<string, unknown> = {}, actor = admin, scopes = bootstrap, client = "client-1") {
        if (invokeFixture) return invokeFixture(name, input);
        const tool = registry.findByName(name)!;
        if (!registry.allowsScopes(tool, scopes)) throw new Error("insufficient_scope");
        registry.validateToolInput(tool, input);
        return service.execute(name, input, actor, client, scopes) as Promise<any>;
    }

    function start(provider: keyof typeof names = "gitea") {
        const { flowVersion, catalogRevision } = catalog.get();
        const options = { name: provider + "-main", baseUrl: "https://fixture.invalid", operatorIds: [operator.id] };
        return { flowVersion, catalogRevision, commandId: randomUUID(), resource: provider === "github"
            ? { provider, strategy: "github-app-manifest", options: { ...options, baseUrl: "https://github.com", organization: "acme", webhookEnabled: false } }
            : { provider, strategy: "access-token", options } };
    }

    function advance(flow: any, action: string, input?: Record<string, unknown>, commandId = randomUUID()) {
        return call("deploy_advance_setup", { flowId: flow.flowId, expectedRevision: flow.revision, action, commandId, ...(input ? { input } : {}) });
    }

    async function enroll(provider: "gitea" | "gitlab", selection = names[provider]) {
        const flow = await call("deploy_start_setup", start(provider));
        const cmd = randomUUID();
        const waiting = await advance(flow, "external-authorization", undefined, cmd);
        expect(waiting.browserAction).toMatchObject({ kind: "credential-enrollment", method: "GET" });
        const recovered = await call("deploy_get_setup", { commandId: cmd });
        const ticket = new URL(recovered.browserAction.url).pathname.split("/").pop()!;
        expect(recovered.browserAction.url).toMatch(/^https:\/\/admin\.example\.test\/api\/deploy\/onboarding\/enrollments\//);
        const enrollment = module.get(SecretEnrollmentService);
        await expect(enrollment.form(outsider.id, ticket)).rejects.toThrow("SETUP_ACCESS_DENIED");
        const form = await enrollment.form(admin.id, ticket);
        await enrollment.submit(admin.id, ticket, { csrfToken: form.csrfToken, credential, origin: "https://admin.example.test" });
        const stored = await call("deploy_get_setup", { flowId: flow.flowId });
        expect(stored).toMatchObject({ state: "CREDENTIAL_STORED", credentials: [{ kind: "access-token", state: "stored" }] });
        expect(JSON.stringify(stored)).not.toContain(credential);
        const verified = await advance(stored, "verify");
        const scoped = await advance(verified, "configure", { namespaces: [{ id: selection.id, kind: selection.kind }] });
        return advance(scoped, "complete");
    }

    it("discovers empty support, keeps commands isolated and recovers across unrelated catalog changes", async () => {
        const initial = await call("deploy_get_setup_catalog");
        expect(initial.providers.map((row: any) => row.kind)).toEqual(["github", "gitea", "gitlab"]);
        expect(initial.targetDrivers.map((row: any) => row.driverKey)).toEqual(["coolify-api"]);
        expect(await call("deploy_list_repository_connections")).toEqual([]);
        const args = start();
        const flow = await call("deploy_start_setup", args);
        jest.spyOn(catalog, "get").mockReturnValue({ ...initial, catalogRevision: "b".repeat(64) });
        expect(await call("deploy_start_setup", args)).toEqual(flow);
        await expect(call("deploy_start_setup", { ...args, commandId: randomUUID() })).rejects.toThrow("SETUP_CATALOG_STALE");
        await expect(call("deploy_get_setup", { commandId: args.commandId }, admin, bootstrap, "client-2")).rejects.toThrow("SETUP_FLOW_NOT_FOUND");
        await expect(call("deploy_get_setup", { flowId: flow.flowId }, { ...admin, id: "4" })).rejects.toThrow("SETUP_FLOW_NOT_FOUND");
        await expect(advance(flow, "external-authorization")).resolves.toMatchObject({ state: "WAITING_EXTERNAL_AUTHORIZATION", catalogRevision: args.catalogRevision });
        await db.getRepository(OnboardingFlowEntity).update(flow.flowId, { descriptorSnapshot: { strategy: "unknown" } });
        const current = await call("deploy_get_setup", { flowId: flow.flowId });
        await expect(advance(current, "verify")).resolves.toMatchObject({ state: "FAILED", retryable: false,
            failureCode: "SETUP_ADAPTER_INCOMPATIBLE", nextActions: ["admin:reconcile"] });
        held = [];
        await expect(call("deploy_get_setup", { flowId: flow.flowId })).rejects.toThrow("SETUP_ACCESS_DENIED");
        await expect(call("deploy_start_setup", args)).rejects.toThrow("SETUP_ACCESS_DENIED");
    });

    async function storedTarget(name = "target-fixture", cloudConfirmed = false) {
        const args = start();
        const flow = await call("deploy_start_setup", { ...args, resource: { driverKey: "coolify-api", strategy: "access-token",
            options: { name, baseUrl: "https://coolify.example.test", projectUuid: "project-1",
                serverUuid: "server-1", cloudConfirmed } } });
        const waiting = await advance(flow, "external-authorization");
        expect(waiting).toMatchObject({ resourceType: "target", state: "WAITING_EXTERNAL_AUTHORIZATION", targetId: null,
            browserAction: { kind: "credential-enrollment" } });
        const ticket = new URL(waiting.browserAction.url).pathname.split("/").pop()!;
        const enrollment = module.get(SecretEnrollmentService);
        await enrollment.submit(admin.id, ticket, { csrfToken: ticket, credential: targetCredential, origin: "https://admin.example.test" });
        return call("deploy_get_setup", { flowId: flow.flowId });
    }

    async function finalizeTarget(name?: string) {
        let flow = await storedTarget(name);
        for (const action of ["verify", "configure", "finalize"]) flow = await advance(flow, action);
        return flow;
    }

    it("recovers Target phases and prevents adoption, stale probes, or an early Admin enable", async () => {
        const stored = await storedTarget();
        const targets = module.get(DeployTargetService);
        const targetRepo = db.getRepository(DeployTargetEntity);
        const verifyCommand = randomUUID();
        const verified = await advance(stored, "verify", undefined, verifyCommand);
        expect(verified).toMatchObject({ state: "IDENTITY_VERIFIED", capabilities: { gitDeployKey: true }, targetId: null });
        expect(supplierCalls).toEqual(["GET /api/v1/teams/current", "GET /api/v1/projects/project-1", "GET /api/v1/servers/server-1"]);
        expect(await advance(stored, "verify", undefined, verifyCommand)).toEqual(verified);
        expect(supplierCalls).toHaveLength(3);
        const configure = randomUUID();
        const scoped = await advance(verified, "configure", undefined, configure);
        expect(await advance(verified, "configure", undefined, configure)).toEqual(scoped);
        const finalize = randomUUID();
        const [saved, second] = await Promise.all([advance(scoped, "finalize", undefined, finalize),
            advance(scoped, "finalize", undefined, finalize).catch(error => error)]);
        expect(saved.state).toBe("SCOPE_CONFIGURED");
        expect(second.code ?? second.targetId).toMatch(/^(SETUP_COMMAND_IN_PROGRESS|[0-9]+)$/);
        expect(await advance(scoped, "finalize", undefined, finalize)).toEqual(saved);
        expect(await targetRepo.findOneOrFail(saved.targetId)).toMatchObject({ state: "disabled", lastProbeAt: null, lastProbeOk: false });
        await expect(targets.enable(admin, saved.targetId)).rejects.toThrow("TARGET_ONBOARDING_NOT_READY");
        await expect(advance(saved, "enable")).rejects.toThrow("SETUP_STATE_CONFLICT");
        expect(() => advance(saved, "probe", { targetId: "99" })).toThrow("SETUP_INPUT_INVALID");

        const probe = randomUUID();
        let checked = await advance(saved, "probe", undefined, probe);
        expect(await advance(saved, "probe", undefined, probe)).toEqual(checked);
        const old = new Date(Date.now() - 90_000);
        await db.getRepository(OnboardingFlowEntity).update(stored.flowId, { targetProbedAt: old });
        await expect(advance(checked, "enable")).rejects.toThrow("SETUP_STATE_CONFLICT");
        supplierReachable = false;
        const failed = await advance(checked, "probe");
        expect(failed).toMatchObject({ state: "FAILED", failureCode: "SETUP_REMOTE_UNAVAILABLE", targetProbedAt: null, retryable: true });
        expect(JSON.stringify(failed)).not.toContain("fixture-network-canary");
        expect(await targetRepo.findOneOrFail(saved.targetId)).toMatchObject({ state: "disabled", lastProbeOk: false });
        supplierReachable = true;
        checked = await advance(failed, "probe");
        held = [];
        await expect(advance(checked, "enable")).rejects.toThrow("SETUP_ACCESS_DENIED");
        held = ["*"];
        const enable = randomUUID();
        const ready = await advance(checked, "enable", undefined, enable);
        expect(await advance(checked, "enable", undefined, enable)).toEqual(ready);
        expect(ready).toMatchObject({ state: "READY", targetId: saved.targetId });
        expect(await targetRepo.count()).toBe(1);
        expect((await targetRepo.findOneOrFail(saved.targetId)).state).toBe("active");
        const recorded = logs.createLog.mock.calls.map(([entry]) => entry);
        expect(recorded.filter(row => row.action === "target-setup-finalize")).toHaveLength(1);
        expect(recorded).toContainEqual(expect.objectContaining({ action: "target-setup-enable", afterData:
            expect.objectContaining({ flowId: stored.flowId, targetId: saved.targetId, state: "READY" }) }));
        expect(JSON.stringify(recorded)).not.toMatch(/tok-123|credentialRef|secretRef|fixture-network-canary/);

        const existing = await targets.create(admin, { name: "admin-target", baseUrl: "fake://local", driverKey: "fake", credentialToken: "raw" });
        const collision = await finalizeTarget("admin-target");
        expect(collision).toMatchObject({ state: "FAILED", failureCode: "TARGET_NAME_TAKEN", targetId: null });
        expect(await targetRepo.count()).toBe(2);
        expect((await targetRepo.findOneOrFail(existing.targetId)).state).toBe("active");
    });


    it("composes Target and repository setup with a first deployment and recovers its original digest", async () => {
        const permissions = module.get(PermService);
        const repos = module.get(ManagedRepositoriesService);
        const targets = module.get(DeployTargetService);
        const grant = new RepositoryGrantsService(db.getRepository(RepositoryGrantEntity), db.getRepository(RepositoryGrantKeyEntity),
            repos, targets, secrets, logs as any);
        const gate = new DeployIntegrationService(db.getRepository(DeployIntegrationEntity), {} as any, logs as any, {} as any);
        const applications = new AppRegistrationService(db.getRepository(DeployableAppEntity), logs as any,
            db.getRepository(CodeSourceEntity), gate, permissions, repos);
        const deployments = db.getRepository(DeploymentEntity);
        const orchestration = new DeploymentOrchestrationService(db.getRepository(DeployableAppEntity), db.getRepository(DeployTargetEntity),
            deployments, module.get(DeployDriverRegistry), secrets, gate, new DeploymentProjectionService(deployments, {}),
            targets, permissions, logs as any, undefined, grant);
        const lifecycle = new ApplicationLifecycleMcpService(permissions, repos, targets, applications, orchestration, grant, {} as any, {} as any, {} as any);
        const mcp = new McpService(registry, { log: async () => undefined } as any,
            { issuer: "https://fixture.example.test", resource: "https://fixture.example.test/mcp",
                verifyAccessToken: async () => ({ userId: admin.id, clientId: "client-1", credentialVersion: 0,
                    grantId: "fixture-grant", expiresAt: Math.floor(Date.now() / 1000) + 300, scopes: [...bootstrap, ...read, ...write] }) } as any,
            {} as any, {} as any, {} as any, { validateUser: async () => ({ ...admin, credentialVersion: 0 }) } as any, lifecycle, service, {} as any, {} as any);
        const invoke = (name: string, args: Record<string, unknown> = {}) => mcp.callTool("fixture-access", name, args) as Promise<any>;
        invokeFixture = invoke;
        held = ["*"];
        const support = await invoke("deploy_get_setup_catalog");
        expect(support.targetDrivers.map((row: any) => row.driverKey)).toEqual(["coolify-api"]);
        expect(await invoke("deploy_list_targets")).toEqual([]);
        expect(await invoke("deploy_list_repository_connections")).toEqual([]);
        const repository = await enroll("gitea");
        const targetScoped = await finalizeTarget();
        const target = await advance(await advance(targetScoped, "probe"), "enable");
        const connectionId = repository.connectionId;
        const scope = await invoke("deploy_list_repository_namespaces", { connectionId });
        const namespaceId = scope.items[0].id;
        const discovery = await invoke("deploy_discover_repositories", { connectionId, namespaceId });
        const bound = await invoke("deploy_bind_repository", { connectionId, expectedNamespaceId: namespaceId,
            remoteId: discovery.items[0].remoteId, commandId: randomUUID() });
        const args = { repositoryId: bound.repositoryId, branch: "main" };
        const preview = await invoke("deploy_preview_application", args);
        const app = await invoke("deploy_register_application", { ...args, expectedCommitSha: preview.commitSha });
        await expect(invoke("deploy_register_application", { ...args, expectedCommitSha: preview.commitSha })).rejects.toThrow("APP_NAME_TAKEN");
        await expect(invoke("deploy_grant_repository_target", { repositoryId: bound.repositoryId, targetId: target.targetId }))
            .resolves.toMatchObject({ state: "registered" });
        const command = { appId: app.appId, targetId: target.targetId, envName: "default", manifestDigest: preview.manifestDigest, expectedCommitSha: preview.commitSha,
            commandId: randomUUID() };
        const first = await invoke("deploy_trigger_deployment", command);
        expect(first).toMatchObject({ attemptPhase: "queued" });
        expect(await invoke("deploy_get_deployment", { commandId: command.commandId })).toMatchObject({ deploymentId: first.deploymentId });
        expect(await invoke("deploy_get_application_status", { appId: app.appId, envName: "default", targetId: target.targetId }))
            .toMatchObject({ environments: [{ envName: "default", targetId: target.targetId, latestHealthy: null,
                latestAttempt: { deploymentId: first.deploymentId, attemptPhase: "queued" } }] });
        commitSha = "b".repeat(40);
        manifestYaml = manifestYaml.replace("port: 3000", "port: 3001");
        const changed = await invoke("deploy_preview_application", args);
        expect(changed.manifestDigest).not.toBe(preview.manifestDigest);
        expect((await invoke("deploy_trigger_deployment", command)).deploymentId).toBe(first.deploymentId);
        await expect(invoke("deploy_trigger_deployment", { ...command, commandId: randomUUID(), manifestDigest: changed.manifestDigest }))
            .rejects.toThrow("DEPLOY_CONFIGURATION_CHANGED");
        expect(supplierCalls.filter(entry => entry === "POST /api/v1/deploy")).toHaveLength(1);
        expect(await deployments.count()).toBe(1);
    });

    it.each(tokenCases)("uses production %s for readable setup and explicit repository grants (%j)", async (provider, selection) => {
        const supplier = tokenProviderHttpFixture(provider, selection);
        providerHttp = supplier.fetch;
        supplier.discoveryAllowed = false;
        const denied = await enroll(provider, selection);
        expect(denied).toMatchObject({ state: "FAILED", connectionId: null });
        expect(await db.getRepository(RepositoryConnectionEntity).count()).toBe(0);
        supplier.discoveryAllowed = true;
        const flow = await enroll(provider, selection);
        expect(flow).toMatchObject({ state: "READY", connectionId: expect.any(String) });
        const page = await call("deploy_discover_repositories", { connectionId: flow.connectionId, namespaceId: selection.id }, operator, read);
        expect(page.items).toEqual([expect.objectContaining({ provider, namespaceId: selection.id,
            namespacePath: selection.path, remoteId: "42" })]);
        await expect(call("deploy_discover_repositories", { connectionId: flow.connectionId, namespaceId: "999" }, operator, read))
            .rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        const bind = { connectionId: flow.connectionId, expectedNamespaceId: selection.id, remoteId: "42", commandId: randomUUID() };
        const bound = await call("deploy_bind_repository", bind, operator, write);
        await expect(call("deploy_bind_repository", bind, operator, write)).resolves.toMatchObject({ repositoryId: bound.repositoryId });
        expect(supplier.writes).toBe(0);
        expect(supplier.keyReads).toBe(0);

        const targets = module.get(DeployTargetService);
        const target = await advance(await advance(await finalizeTarget(), "probe"), "enable");
        const repoService = module.get(ManagedRepositoriesService);
        const grants = new RepositoryGrantsService(db.getRepository(RepositoryGrantEntity), db.getRepository(RepositoryGrantKeyEntity),
            repoService, targets, secrets, logs as any);
        const lifecycle = new ApplicationLifecycleMcpService(module.get(PermService), repoService, targets,
            {} as any, {} as any, grants, {} as any, {} as any, {} as any);
        const args = { repositoryId: bound.repositoryId, targetId: target.targetId };
        const grant = (actor = operator) => lifecycle.execute("deploy_grant_repository_target", args, actor);
        const source = await db.getRepository(CodeSourceEntity).save({ name: "fixture-managed-source", kind: "managed-git",
            managedRepositoryId: bound.repositoryId, configJson: "{}" });
        const release = () => grants.resolveReleaseSource(String(source.codeSourceId), args.targetId, { type: "git-deploykey" }, "fixture");
        await expect(grant(outsider)).rejects.toThrow("MANAGED_REPOSITORY_NOT_FOUND");
        held = read;
        await expect(grant()).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        held = ["platform:deploy:*"];
        expect(supplier.writes).toBe(0);
        if (provider === "gitlab") {
            supplier.moveAfterListCheck = true;
            await expect(grant()).rejects.toThrow("REPO_NAMESPACE_NOT_ALLOWED");
            expect(supplier.writes).toBe(0);
            supplier.moveAfterListCheck = false;
            supplier.moved = false;
        }
        await expect(grant()).rejects.toThrow("FORBIDDEN");
        expect(await db.getRepository(RepositoryGrantEntity).findOne(args)).toMatchObject({ state: "pending", lastOperationCode: "FORBIDDEN" });
        await expect(release()).rejects.toThrow("MANAGED_REPOSITORY_GRANT_REQUIRED");
        expect(supplier.keys).toHaveLength(0);
        await expect(call("deploy_discover_repositories", { connectionId: flow.connectionId, namespaceId: selection.id }, operator, read))
            .resolves.toMatchObject({ items: [expect.objectContaining({ remoteId: "42" })] });

        supplier.keyWrite = "lost-acknowledgement";
        await expect(grant()).rejects.toThrow("REMOTE_UNAVAILABLE");
        expect(supplier.keys).toHaveLength(1);
        await expect(release()).rejects.toThrow("MANAGED_REPOSITORY_GRANT_REQUIRED");
        const writes = supplier.writes;
        if (provider === "gitlab") {
            supplier.moveOnKeyRead = true;
            await expect(grant()).rejects.toThrow("REPO_NAMESPACE_NOT_ALLOWED");
            supplier.moveOnKeyRead = false;
            supplier.moved = false;
            await expect(release()).rejects.toThrow("MANAGED_REPOSITORY_GRANT_REQUIRED");
        }
        supplier.readbackWritable = true;
        await expect(grant()).rejects.toThrow("REPO_GRANT_KEY_NOT_READ_ONLY");
        await expect(release()).rejects.toThrow("MANAGED_REPOSITORY_GRANT_REQUIRED");
        supplier.readbackWritable = false;
        const confirmed = await grant();
        expect(confirmed).toMatchObject({ state: "registered", verifiedAt: null, lastOperationCode: null });
        expect(JSON.stringify(confirmed)).not.toMatch(/credential|privateKey|publicKey|secretRef|upstream-body-canary/);
        expect(supplier.writes).toBe(writes);
        expect(supplier.keyReads).toBe(provider === "gitlab" ? 3 : 2);
        await expect(grants.resolveReleaseSource(String(source.codeSourceId), "999", { type: "git-deploykey" }, "fixture"))
            .rejects.toThrow("MANAGED_REPOSITORY_GRANT_REQUIRED");
        if (provider === "gitlab") {
            supplier.moveOnKeyRead = true;
            await expect(release()).rejects.toThrow("REPO_NAMESPACE_NOT_ALLOWED");
            supplier.moveOnKeyRead = false;
            supplier.moved = false;
        }
        const first = await release();
        expect(first).toMatchObject({ type: "git-deploykey", branch: "main" });
        if (!first || first.type !== "git-deploykey" || !first.managedKeyId) throw new Error("Missing managed fixture reference");
        await grants.confirmSuccessfulBuild(first.managedKeyId, args.targetId);
        await expect(grant()).resolves.toMatchObject({ state: "verified" });

        supplier.keys.length = 0;
        supplier.keyWrite = "denied";
        await expect(grant()).rejects.toThrow("FORBIDDEN");
        await expect(release()).rejects.toThrow("MANAGED_REPOSITORY_GRANT_REQUIRED");
        const beforeRevocation = supplier.writes;
        supplier.revoked = true;
        await expect(grant()).rejects.toThrow("AUTHENTICATION_FAILED");
        await expect(call("deploy_bind_repository", bind, operator, write)).rejects.toThrow("AUTHENTICATION_FAILED");
        expect(supplier.writes).toBe(beforeRevocation);
        await expect(lifecycle.execute("deploy_list_repositories", {}, operator)).resolves.toEqual([]);
        await expect(repoService.details(admin, bound.repositoryId)).resolves.toMatchObject({ id: bound.repositoryId });
    });

    it("enrolls two token providers and returns only the explicit live namespace and handoff", async () => {
        const before = await call("deploy_get_setup_catalog");
        const gitea = await enroll("gitea");
        const gitlab = await enroll("gitlab");
        expect(await call("deploy_get_setup_catalog")).toEqual(before);
        expect((await call("deploy_list_repository_connections", {}, operator, read)).map((row: any) => row.provider)).toEqual(["gitea", "gitlab"]);
        expect(await call("deploy_list_repository_connections", {}, outsider, read)).toEqual([]);
        for (const [kind, flow] of [["gitea", gitea], ["gitlab", gitlab]] as const) {
            const found = await call("deploy_list_repository_namespaces", { connectionId: flow.connectionId }, operator, read);
            expect(found.items).toEqual([{ ...names[kind], instanceId: flow.instanceId }]);
            const page = await call("deploy_discover_repositories", { connectionId: flow.connectionId, namespaceId: names[kind].id, page: 999 }, operator, read);
            expect(page).toEqual({ items: [{ connectionId: flow.connectionId, provider: kind, instanceId: flow.instanceId,
                namespaceId: names[kind].id, remoteId: "42", namespacePath: names[kind].path,
                repositoryPath: names[kind].path + "/sample", defaultBranch: "main" }], nextPage: 1000 });
            expect(lastListed).toHaveBeenLastCalledWith(names[kind].id, 999, { id: names[kind].id, kind: names[kind].kind });
        }
        const lookup = { connectionId: gitea.connectionId, namespaceId: names.gitea.id };
        await expect(call("deploy_discover_repositories", lookup, outsider, read)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        await expect(call("deploy_discover_repositories", { ...lookup, connectionId: randomUUID() }, operator, read)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        await expect(call("deploy_discover_repositories", { ...lookup, namespaceId: "99" }, operator, read)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        namespaceHidden = true;
        expect(await call("deploy_list_repository_namespaces", { connectionId: gitea.connectionId }, operator, read))
            .toEqual({ items: [], nextPage: null });
        await expect(call("deploy_discover_repositories", lookup, operator, read)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        revoked = true;
        await expect(call("deploy_discover_repositories", lookup, operator, read)).rejects.toThrow("AUTHENTICATION_FAILED");
    });

    it("uses persisted flow revocation in MCP lists even when the connection snapshot is stale", async () => {
        const healthy = await enroll("gitea");
        const healthyBinding = await call("deploy_bind_repository", { connectionId: healthy.connectionId,
            expectedNamespaceId: names.gitea.id, remoteId: "42", commandId: randomUUID() }, operator, write);
        const flow = await call("deploy_start_setup", start("github"));
        const { browserAction: { url, manifest } } = await advance(flow, "external-authorization");
        const github = module.get(GitHubAppsService);
        await github.convert(new URL(url).pathname.split("/").pop()!, "fixture-code");
        await github.install(new URL(manifest.setup_url).searchParams.get("state")!, "77");
        const { connectionId } = await call("deploy_get_setup", { flowId: flow.flowId });
        namespace = names.github;
        const bound = await call("deploy_bind_repository", { connectionId,
            expectedNamespaceId: namespace.id, remoteId: "42", commandId: randomUUID() }, operator, write);

        const repositories = module.get(ManagedRepositoriesService);
        const lifecycle = new ApplicationLifecycleMcpService(module.get(PermService), repositories,
            module.get(DeployTargetService), {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
        await expect(lifecycle.execute("deploy_list_repositories", {}, operator)).resolves.toEqual(expect.arrayContaining([
            expect.objectContaining({ id: bound.repositoryId, releaseEligible: true }),
        ]));

        await db.getRepository(OnboardingFlowEntity).update(flow.flowId, { state: "REVOKED", failureCode: "GITHUB_APP_REVOKED" });
        await expect(db.getRepository(RepositoryConnectionEntity).findOne(connectionId)).resolves.toMatchObject({
            enabled: true, lastCheckCode: "IDENTITY_VERIFIED",
        });
        for (const releaseOnly of [false, true]) {
            await expect(lifecycle.execute("deploy_list_repositories", { releaseOnly }, operator)).resolves.toEqual([
                expect.objectContaining({ id: healthyBinding.repositoryId, releaseEligible: true }),
            ]);
        }
        await expect(lifecycle.execute("deploy_list_repositories", {}, outsider)).resolves.toEqual([]);
        await expect(call("deploy_list_repository_connections", {}, operator, read)).resolves.toEqual([
            expect.objectContaining({ connectionId: healthy.connectionId, state: "READY", verification: "snapshot" }),
            expect.objectContaining({ connectionId, state: "REVOKED", verification: "snapshot" }),
        ]);
        await expect(call("deploy_list_repository_connections", {}, outsider, read)).resolves.toEqual([]);
        await expect(call("deploy_list_repository_namespaces", { connectionId }, operator, read)).rejects.toThrow("GITHUB_APP_REVOKED");
        await expect(call("deploy_discover_repositories", { connectionId, namespaceId: namespace.id }, operator, read)).rejects.toThrow("GITHUB_APP_REVOKED");
        await expect(lifecycle.execute("deploy_list_branches", { repositoryId: bound.repositoryId }, operator)).rejects.toThrow("GITHUB_APP_REVOKED");
        await expect(repositories.details(admin, bound.repositoryId)).resolves.toMatchObject({ id: bound.repositoryId, releaseEligible: false });
    });

    it("reuses the GitHub Manifest callbacks and checks the original actor again", async () => {
        const selection = start("github");
        const startFlow = await call("deploy_start_setup", { ...selection,
            resource: { ...selection.resource, options: { ...selection.resource.options, webhookEnabled: true } } });
        const waiting = await advance(startFlow, "external-authorization");
        const { url, manifest } = waiting.browserAction;
        const createState = new URL(url).pathname.split("/").pop()!;
        const installState = new URL(manifest.setup_url).searchParams.get("state")!;
        expect(waiting.browserAction.method).toBe("GET");
        expect(waiting.browserAction.url).toMatch(/^https:\/\/admin\.example\.test\/api\/deploy\/onboarding\/github-manifest\/[A-Za-z0-9_-]{40,64}$/);
        expect(manifest.redirect_url).toBe("https://site.example.test/api/system/deploy/repositories/github/callback");
        const github = module.get(GitHubAppsService);
        held = [];
        await expect(github.convert(createState, "fixture-code")).rejects.toThrow("SETUP_ACCESS_DENIED");
        expect(githubClient.convert).not.toHaveBeenCalled();
        held = ["platform:deploy:*"];
        await github.convert(createState, "fixture-code", { requestId: "github-create", source: "fixture-peer" });
        const installing = await call("deploy_get_setup", { flowId: startFlow.flowId });
        expect(installing).toMatchObject({ state: "WAITING_EXTERNAL_AUTHORIZATION",
            browserAction: { kind: "github-installation", url: "https://github.com/apps/mosaic-acme/installations/new" } });
        await github.install(installState, "77", { requestId: "github-install", source: "fixture-peer" });
        const ready = await call("deploy_get_setup", { flowId: startFlow.flowId });
        expect(ready.state).toBe("READY");
        expect(JSON.stringify(ready)).not.toContain(credential);
        namespace = names.github;
        const listed = await call("deploy_list_repository_namespaces", { connectionId: ready.connectionId });
        expect(listed.items).toEqual([{ ...names.github, instanceId: ready.instanceId }]);
        expect((await call("deploy_discover_repositories", { connectionId: ready.connectionId, namespaceId: "9" })).items)
            .toEqual([expect.objectContaining({ provider: "github", repositoryPath: "acme/sample" })]);
        const body = Buffer.from(JSON.stringify({ action: "suspend", installation: { id: 77 } }));
        const headers = { "x-github-event": "installation", "x-hub-signature-256": "sha256=" + createHmac("sha256", credential).update(body).digest("hex") };
        await github.webhook(startFlow.flowId, body, headers, { requestId: "github-webhook", source: "fixture-peer" });
        expect(await call("deploy_get_setup", { flowId: startFlow.flowId })).toMatchObject({ state: "REVOKED" });
        const records = logs.createLog.mock.calls.map(([row]) => row).filter(row => row.module === "deployment-onboarding");
        expect(records.map(row => row.afterData.request_id)).toEqual(["github-create", "github-install", "github-webhook"]);
        expect(records[2].afterData).toMatchObject({ from_state: "READY", to_state: "REVOKED" });
        for (const canary of [credential, createState, installState, "fixture-code", headers["x-hub-signature-256"]])
            expect(JSON.stringify(records)).not.toContain(canary);
    });

    it("records a suspended installation from the failed remote call when no webhook is configured", async () => {
        const startFlow = await call("deploy_start_setup", start("github"));
        const waiting = await advance(startFlow, "external-authorization");
        const createState = new URL(waiting.browserAction.url).pathname.split("/").pop()!;
        const installState = new URL(waiting.browserAction.manifest.setup_url).searchParams.get("state")!;
        const github = module.get(GitHubAppsService);
        await github.convert(createState, "fixture-code", { requestId: "github-create", source: "fixture-peer" });
        await github.install(installState, "77", { requestId: "github-install", source: "fixture-peer" });
        const ready = await call("deploy_get_setup", { flowId: startFlow.flowId });
        expect(ready.state).toBe("READY");

        // Manual mode has no webhook, so a suspension first surfaces on the next remote read.
        installationSuspended = true;
        await expect(call("deploy_discover_repositories", { connectionId: ready.connectionId, namespaceId: "9" })).rejects.toThrow("INSTALLATION_SUSPENDED");
        await expect(call("deploy_list_repository_connections")).resolves.toEqual([expect.objectContaining({ connectionId: ready.connectionId, state: "REVOKED" })]);
        await expect(call("deploy_discover_repositories", { connectionId: ready.connectionId, namespaceId: "9" })).rejects.toThrow("GITHUB_APP_REVOKED");

        // Recovery stays governed: remote verification refuses an installation that is still suspended.
        const repositories = module.get(ManagedRepositoriesService);
        const active = await githubClient.inspect.getMockImplementation()!();
        githubClient.inspect.mockResolvedValueOnce({ ...active, suspended: true });
        await expect(repositories.updateConnection(admin, ready.connectionId, { enabled: true })).rejects.toThrow("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
        await expect(call("deploy_list_repository_connections")).resolves.toEqual([expect.objectContaining({ connectionId: ready.connectionId, state: "REVOKED" })]);

        // Once the organization lifts the suspension, the same governed path restores the connection.
        installationSuspended = false;
        await repositories.updateConnection(admin, ready.connectionId, { enabled: true });
        await expect(call("deploy_list_repository_connections")).resolves.toEqual([expect.objectContaining({ connectionId: ready.connectionId, state: "READY" })]);
        expect((await call("deploy_discover_repositories", { connectionId: ready.connectionId, namespaceId: "9" })).items)
            .toEqual([expect.objectContaining({ provider: "github", repositoryPath: "acme/sample" })]);

        // An Admin probe that meets the suspension during its namespace check keeps the revoked verdict and fences once.
        const flows = db.getRepository(OnboardingFlowEntity);
        const connections = db.getRepository(RepositoryConnectionEntity);
        installationSuspended = true;
        const before = (await flows.findOneOrFail({ where: { id: startFlow.flowId } })).revision;
        await expect(repositories.probeConnection(admin, ready.connectionId)).resolves.toMatchObject({ lastCheckCode: "GITHUB_APP_REVOKED" });
        expect((await flows.findOneOrFail({ where: { id: startFlow.flowId } })).revision).toBe(before + 1);
        await expect(connections.findOneOrFail({ where: { id: ready.connectionId } })).resolves.toMatchObject({ lastCheckCode: "GITHUB_APP_REVOKED" });

        // A later transient failure of that probe never clears the recorded revocation.
        remoteRetryAfter = 30;
        await expect(repositories.probeConnection(admin, ready.connectionId)).resolves.toMatchObject({ lastCheckCode: "GITHUB_APP_REVOKED" });
        await expect(connections.findOneOrFail({ where: { id: ready.connectionId } })).resolves.toMatchObject({ lastCheckCode: "GITHUB_APP_REVOKED" });

        installationSuspended = false;
        await repositories.updateConnection(admin, ready.connectionId, { enabled: true });
        // Without a revocation on record, an ordinary failed probe persists its own code.
        await expect(repositories.probeConnection(admin, ready.connectionId)).resolves.toMatchObject({ lastCheckCode: "RATE_LIMITED" });
        await expect(connections.findOneOrFail({ where: { id: ready.connectionId } })).resolves.toMatchObject({ lastCheckCode: "RATE_LIMITED" });
    });

    it("keeps a recorded revocation against operator probes, stale probes, replaced credentials and plain edits", async () => {
        const startFlow = await call("deploy_start_setup", start("github"));
        const waiting = await advance(startFlow, "external-authorization");
        const createState = new URL(waiting.browserAction.url).pathname.split("/").pop()!;
        const installState = new URL(waiting.browserAction.manifest.setup_url).searchParams.get("state")!;
        const github = module.get(GitHubAppsService);
        await github.convert(createState, "fixture-code", { requestId: "github-create", source: "fixture-peer" });
        await github.install(installState, "77", { requestId: "github-install", source: "fixture-peer" });
        const ready = await call("deploy_get_setup", { flowId: startFlow.flowId });
        const repositories = module.get(ManagedRepositoriesService);
        const connections = db.getRepository(RepositoryConnectionEntity);
        const flows = db.getRepository(OnboardingFlowEntity);
        const internal = repositories as unknown as { recordRevokedCheck: (target: unknown, code: string, at: Date, flow?: OnboardingFlowEntity) => Promise<boolean> };
        const row = (id: string) => connections.findOneOrFail({ where: { id } });
        const park = async (startProbe: () => Promise<unknown>) => {
            probeEntered = false;
            let release!: () => void;
            probeGate = new Promise<void>(resolve => { release = resolve; });
            const parked = { promise: startProbe(), release };
            for (let tick = 0; !probeEntered && tick < 100000; tick++) await Promise.resolve();
            expect(probeEntered).toBe(true);
            return parked;
        };
        const finish = (parked: { release: () => void }) => { parked.release(); probeGate = undefined; };
        const connectionId = ready.connectionId;

        // A successful probe by an ordinary operator verifies the remote state but may not lift a GitHub revocation.
        installationSuspended = true;
        await expect(call("deploy_discover_repositories", { connectionId, namespaceId: "9" })).rejects.toThrow("INSTALLATION_SUSPENDED");
        installationSuspended = false;
        await expect(repositories.probeConnection(operator, connectionId)).resolves.toMatchObject({ lastCheckCode: "GITHUB_APP_REVOKED" });
        expect((await row(connectionId)).lastCheckCode).toBe("GITHUB_APP_REVOKED");
        await repositories.updateConnection(admin, connectionId, { enabled: true });
        expect((await row(connectionId)).lastCheckCode).toBe("IDENTITY_VERIFIED");

        // A probe that started earlier holds a stale entity; it must not overwrite the revocation recorded meanwhile.
        for (const staleOutcome of ["success", "failure"]) {
            const parked = await park(() => repositories.probeConnection(operator, connectionId));
            installationSuspended = true;
            await expect(call("deploy_discover_repositories", { connectionId, namespaceId: "9" })).rejects.toThrow("INSTALLATION_SUSPENDED");
            installationSuspended = false;
            remoteRetryAfter = staleOutcome === "failure" ? 30 : undefined;
            finish(parked);
            await expect(parked.promise).resolves.toMatchObject({ lastCheckCode: "GITHUB_APP_REVOKED" });
            expect((await row(connectionId)).lastCheckCode).toBe("GITHUB_APP_REVOKED");
            remoteRetryAfter = undefined;
            await repositories.updateConnection(admin, connectionId, { enabled: true });
            expect((await row(connectionId)).lastCheckCode).toBe("IDENTITY_VERIFIED");
        }

        const beforeEnable = await park(() => repositories.probeConnection(operator, connectionId));
        const beforeEnableRevision = (await flows.findOneOrFail({ where: { id: startFlow.flowId } })).revision;
        githubClient.inspect.mockClear();
        await repositories.updateConnection(admin, connectionId, { enabled: true });
        expect(githubClient.inspect).not.toHaveBeenCalled();
        expect((await flows.findOneOrFail({ where: { id: startFlow.flowId } })).revision).toBe(beforeEnableRevision);
        installationSuspended = true;
        finish(beforeEnable);
        await expect(beforeEnable.promise).resolves.toMatchObject({ lastCheckCode: "GITHUB_APP_REVOKED" });
        expect((await row(connectionId)).lastCheckCode).toBe("GITHUB_APP_REVOKED");
        installationSuspended = false;
        await repositories.updateConnection(admin, connectionId, { enabled: true });

        const beforeRecovery = await park(() => repositories.probeConnection(operator, connectionId));
        installationSuspended = true;
        await expect(call("deploy_discover_repositories", { connectionId, namespaceId: "9" })).rejects.toThrow("INSTALLATION_SUSPENDED");
        installationSuspended = false;
        await repositories.updateConnection(admin, connectionId, { enabled: true });
        remoteRetryAfter = 30;
        finish(beforeRecovery);
        await expect(beforeRecovery.promise).resolves.toMatchObject({ lastCheckCode: "IDENTITY_VERIFIED" });
        expect((await row(connectionId)).lastCheckCode).toBe("IDENTITY_VERIFIED");
        remoteRetryAfter = undefined;

        // Visibility is judged against the locked row after the supplier call returns.
        const parked = await park(() => repositories.probeConnection(operator, connectionId));
        await repositories.updateConnection(admin, connectionId, { operatorIds: [outsider.id] });
        installationSuspended = true;
        finish(parked);
        await expect(parked.promise).rejects.toThrow("REPO_CONNECTION_NOT_FOUND");
        expect((await row(connectionId)).lastCheckCode).toBe("GITHUB_APP_REVOKED");
        installationSuspended = false;
        await repositories.updateConnection(admin, connectionId, { operatorIds: [operator.id], enabled: true });

        // A verdict for a credential that is no longer current cannot advance the flow revision.
        const flow = await flows.findOneOrFail({ where: { id: startFlow.flowId } });
        expect(await internal.recordRevokedCheck({ id: connectionId, credentialRef: "replaced", provider: "github" }, "GITHUB_APP_REVOKED", new Date(), flow)).toBe(false);
        expect((await flows.findOneOrFail({ where: { id: startFlow.flowId } })).revision).toBe(flow.revision);
        expect((await row(connectionId)).lastCheckCode).toBe("IDENTITY_VERIFIED");

        // A revocation that could not be written is not reported as recorded.
        const write = jest.spyOn(internal, "recordRevokedCheck").mockRejectedValueOnce(new Error("storage unavailable"));
        installationSuspended = true;
        await expect(repositories.probeConnection(operator, connectionId)).rejects.toThrow("storage unavailable");
        expect((await row(connectionId)).lastCheckCode).toBe("IDENTITY_VERIFIED");
        write.mockRestore();

        // Token connections: a plain edit never restores a stale check state, and rotation moves to a new reference.
        const token = (await enroll("gitea")).connectionId;
        const first = await row(token);
        revoked = true;
        await expect(repositories.probeConnection(admin, token)).resolves.toMatchObject({ lastCheckCode: "AUTHENTICATION_FAILED" });
        revoked = false;
        await repositories.updateConnection(admin, token, { operatorIds: [operator.id, outsider.id] });
        expect(await row(token)).toMatchObject({ lastCheckCode: "AUTHENTICATION_FAILED", operators: [operator.id, outsider.id] });
        const writeToken = jest.spyOn(secrets, "writeInternal");
        await repositories.updateConnection(admin, token, { credentialToken: credential });
        const rotated = await row(token);
        expect(writeToken).toHaveBeenCalledWith(rotated.credentialRef, "default", credential,
            `repo-connection-rotate:${token}`, expect.anything(), { type: "repo-provider", id: token });
        writeToken.mockRestore();
        expect(rotated).toMatchObject({ lastCheckCode: "IDENTITY_VERIFIED" });
        expect(rotated.credentialRef).not.toBe(first.credentialRef);
        expect(await internal.recordRevokedCheck(first, "AUTHENTICATION_FAILED", new Date())).toBe(false);
        expect((await row(token)).lastCheckCode).toBe("IDENTITY_VERIFIED");

        // A probe whose credential is replaced while it runs can neither apply nor report its result.
        const rotating = await park(() => repositories.probeConnection(admin, token));
        await repositories.updateConnection(admin, token, { credentialToken: credential });
        finish(rotating);
        await expect(rotating.promise).rejects.toThrow("REPO_CONNECTION_CREDENTIAL_CHANGED");
    });


    it("requires an operator or bootstrap super admin, recovers bind receipts and denies drift and revocation", async () => {
        const flow = await enroll("gitea");
        const input = { commandId: randomUUID(), connectionId: flow.connectionId, remoteId: "42", expectedNamespaceId: names.gitea.id };
        await expect(call("deploy_bind_repository", input, outsider, write)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        await expect(call("deploy_bind_repository", input, admin, write)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        await expect(call("deploy_bind_repository", input, operator, bootstrap)).rejects.toThrow("SETUP_ACCESS_DENIED");
        await expect(call("deploy_start_setup", start(), operator)).rejects.toThrow("SETUP_ACCESS_DENIED");
        expect(() => call("deploy_start_setup", start(), operator, write)).toThrow("insufficient_scope");
        expect(() => call("deploy_advance_setup", { flowId: flow.flowId }, operator, write)).toThrow("insufficient_scope");
        const [bound, racing] = await Promise.all([call("deploy_bind_repository", input, operator, write),
            call("deploy_bind_repository", input, operator, write).catch(error => error)]);
        expect(bound).toMatchObject({ state: "created", repositoryPath: "alice/sample", remoteId: "42" });
        expect(racing.code ? racing.code : racing.repositoryId).toBe(racing.code ? "SETUP_COMMAND_IN_PROGRESS" : bound.repositoryId);
        expect(await call("deploy_bind_repository", input, operator, write)).toEqual(bound);
        const alias = { ...input, commandId: randomUUID() };
        expect(await call("deploy_bind_repository", alias)).toEqual(bound);
        expect(await call("deploy_get_setup", { commandId: alias.commandId })).toEqual(bound);
        await expect(call("deploy_get_setup", { commandId: alias.commandId }, admin, bootstrap, "client-2")).rejects.toThrow("SETUP_FLOW_NOT_FOUND");
        await expect(call("deploy_bind_repository", { ...input, remoteId: "43" }, operator, write)).rejects.toThrow("SETUP_COMMAND_REUSED");
        expect(await db.getRepository(ManagedRepositoryEntity).count()).toBe(1);
        expect(await db.getRepository(OnboardingBindReceiptEntity).count()).toBe(1);
        for (const entity of [RepositoryGrantEntity, CodeSourceEntity, DeployableAppEntity])
            expect(await db.getRepository(entity).count()).toBe(0);
        const connections = db.getRepository(RepositoryConnectionEntity);
        expect((await connections.findOneOrFail(flow.connectionId)).operators).toEqual([operator.id]);
        held = [];
        await expect(call("deploy_bind_repository", input, operator, write)).rejects.toThrow("SETUP_ACCESS_DENIED");
        held = ["*"];
        namespace = { ...names.gitea, id: "99" };
        await expect(call("deploy_bind_repository", input, operator, write)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        await expect(call("deploy_get_setup", { commandId: alias.commandId })).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        await connections.update(flow.connectionId, { operators: [] });
        await expect(call("deploy_bind_repository", input, operator, write)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
    });

    it("rebinds an explicitly unbound repository after grant revocation and preserves old command receipts", async () => {
        const supplier = tokenProviderHttpFixture("gitea", names.gitea);
        supplier.keyWrite = "accepted";
        providerHttp = supplier.fetch;
        const flow = await enroll("gitea");
        const identity = { connectionId: flow.connectionId, remoteId: "42", expectedNamespaceId: names.gitea.id };
        const initial = { ...identity, commandId: randomUUID() };
        // Use the same authorized bootstrap actor and OAuth client for both historical reads.
        const bound = await call("deploy_bind_repository", initial);
        const aliasInput = { ...identity, commandId: randomUUID() };
        expect(await call("deploy_bind_repository", aliasInput)).toEqual(bound);
        const target = await advance(await advance(await finalizeTarget(), "probe"), "enable");
        const grant = await module.get(RepositoryGrantsService).grant(admin, bound.repositoryId, target.targetId);
        expect(grant).toMatchObject({ state: "registered" });
        const manage = (action: string, input?: Record<string, unknown>) =>
            call("deploy_manage_repository", { repositoryId: bound.repositoryId, commandId: randomUUID(), action, ...(input ? { input } : {}) });
        await expect(manage("unbind")).rejects.toThrow("MANAGED_REPOSITORY_IN_USE");
        expect(await manage("revoke-grant", { targetId: target.targetId })).toMatchObject({ grant: { state: "revoked" } });
        expect(supplier.keys).toHaveLength(0);
        const unbind = { action: "unbind", repositoryId: bound.repositoryId, commandId: randomUUID() };
        expect(await call("deploy_manage_repository", unbind)).toMatchObject({ unbound: true });
        const receipts = db.getRepository(OnboardingBindReceiptEntity);
        const repositories = db.getRepository(ManagedRepositoryEntity);
        expect(await receipts.findOneOrFail(bound.receiptId)).toMatchObject({ state: "created" }); // Pre-fix shape on existing installations.
        expect((await repositories.findOneOrFail(bound.repositoryId)).bound).toBe(false);
        const history = await call("deploy_get_setup", { commandId: initial.commandId });
        expect(history).toMatchObject({ state: "created", receiptId: bound.receiptId, repositoryId: bound.repositoryId });
        expect(history).not.toHaveProperty("repositoryPath");
        expect(await call("deploy_bind_repository", initial)).toEqual(history);
        expect(await call("deploy_get_setup", { commandId: aliasInput.commandId })).toEqual(history);
        await expect(call("deploy_bind_repository", { ...initial, remoteId: "43" })).rejects.toThrow("SETUP_COMMAND_REUSED");
        await expect(call("deploy_get_setup", { commandId: initial.commandId }, admin, bootstrap, "client-2")).rejects.toThrow("SETUP_FLOW_NOT_FOUND");
        await expect(call("deploy_bind_repository", { ...identity, commandId: randomUUID() }, outsider, write)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        expect(() => call("deploy_bind_repository", { ...identity, commandId: randomUUID() }, operator, read)).toThrow("insufficient_scope");
        expect((await repositories.findOneOrFail(bound.repositoryId)).bound).toBe(false);
        expect(await call("deploy_discover_repositories", { connectionId: flow.connectionId, namespaceId: names.gitea.id }, operator, read))
            .toMatchObject({ items: [{ remoteId: "42" }] });

        const writes = supplier.writes;
        const next = await call("deploy_bind_repository", { ...identity, commandId: randomUUID() }, operator, write);
        expect(next).toMatchObject({ state: "created", repositoryId: bound.repositoryId, repositoryPath: "alice/sample" });
        expect(next.receiptId).not.toBe(bound.receiptId);
        expect(await receipts.count()).toBe(1);
        expect(await repositories.count()).toBe(1);
        expect((await repositories.findOneOrFail(bound.repositoryId)).bound).toBe(true);
        expect(await call("deploy_get_setup", { commandId: initial.commandId })).toEqual(bound);
        expect(await call("deploy_get_setup", { commandId: aliasInput.commandId })).toEqual(bound);
        expect(await call("deploy_manage_repository", unbind)).toMatchObject({ unbound: true });
        expect((await repositories.findOneOrFail(bound.repositoryId)).bound).toBe(true);
        expect(supplier.writes).toBe(writes);
    });

    it("serializes distinct commands rebinding the same unbound repository and rechecks operator access under the claim lock", async () => {
        const flow = await enroll("gitea");
        const identity = { connectionId: flow.connectionId, remoteId: "42", expectedNamespaceId: names.gitea.id };
        const bind = (commandId = randomUUID()) => call("deploy_bind_repository", { ...identity, commandId }, operator, write);
        const original = await bind();
        const repositoryService = module.get(ManagedRepositoriesService);
        await repositoryService.unbind(operator, original.repositoryId);
        const connections = db.getRepository(RepositoryConnectionEntity);
        const historicalReceipt = await db.getRepository(OnboardingBindReceiptEntity).findOneOrFail(original.receiptId);
        const verify = repositoryService.verifySetupBinding.bind(repositoryService);
        const check = jest.spyOn(repositoryService, "verifySetupBinding").mockImplementationOnce(async (...args) => {
            const result = await verify(...args);
            await connections.update(flow.connectionId, { operators: [] });
            return result;
        });
        try { await expect(bind()).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND"); }
        finally { check.mockRestore(); }
        expect(await db.getRepository(OnboardingBindReceiptEntity).findOneOrFail(original.receiptId)).toEqual(historicalReceipt);
        expect((await db.getRepository(ManagedRepositoryEntity).findOneOrFail(original.repositoryId)).bound).toBe(false);
        await connections.update(flow.connectionId, { operators: [operator.id] });

        const mutate = jest.spyOn(repositoryService, "bindSetupRepository");
        const commands = [randomUUID(), randomUUID()];
        const racing = await Promise.all(commands.map(id => bind(id).catch(error => error)));
        const accepted = racing.find(result => result.state === "created");
        expect(accepted).toMatchObject({ repositoryId: original.repositoryId, state: "created" });
        for (const [index, result] of racing.entries()) {
            if (result.code) {
                expect(result.code).toBe("SETUP_COMMAND_IN_PROGRESS");
                await expect(bind(commands[index])).resolves.toEqual(accepted);
            } else expect(result).toEqual(accepted);
        }
        expect(mutate).toHaveBeenCalledTimes(1);
        expect(await db.getRepository(OnboardingBindReceiptEntity).count()).toBe(1);
        expect(await db.getRepository(ManagedRepositoryEntity).count()).toBe(1);
    });

    it("charges only new setup commands and keeps recovery available after a shared bucket is full", async () => {
        const args = start();
        const started = await call("deploy_start_setup", args);
        const limiter = module.get(OnboardingRateLimitService);
        for (let i = 1; i < 60; i++) await limiter.consume("setup", { actor: admin.id });
        const before = await db.getRepository(OnboardingFlowEntity).count();
        await expect(call("deploy_start_setup", { ...args, commandId: randomUUID() })).rejects.toMatchObject({ code: "SETUP_RATE_LIMITED" });
        expect(await db.getRepository(OnboardingFlowEntity).count()).toBe(before);
        expect(await call("deploy_start_setup", args)).toEqual(started);
        held = [];
        await expect(call("deploy_start_setup", args)).rejects.toThrow("SETUP_ACCESS_DENIED");
    });

    it("limits discovery by instance and keeps an independent instance usable", async () => {
        const gitea = await enroll("gitea");
        const gitlab = await enroll("gitlab");
        const discover = (connectionId: string, namespaceId: string, page: number) =>
            call("deploy_discover_repositories", { connectionId, namespaceId, page }, operator, read);
        lastListed.mockClear();
        for (let page = 1; page <= 30; page++) await discover(gitea.connectionId, names.gitea.id, page);
        await expect(discover(gitea.connectionId, names.gitea.id, 31)).rejects.toMatchObject({ code: "SETUP_RATE_LIMITED" });
        expect(lastListed).toHaveBeenCalledTimes(30);
        await expect(discover(gitlab.connectionId, names.gitlab.id, 1)).resolves.toMatchObject({ nextPage: 2 });
    });

    it("meters new bind work, recovers a prior receipt, and denies an operator revoked after binding", async () => {
        const flow = await enroll("gitea");
        const args = { commandId: randomUUID(), connectionId: flow.connectionId, remoteId: "42", expectedNamespaceId: names.gitea.id };
        const accepted = await call("deploy_bind_repository", args, operator, write);
        const limiter = module.get(OnboardingRateLimitService);
        for (let i = 1; i < 20; i++) await limiter.consume("bind", { actor: operator.id });
        await expect(call("deploy_bind_repository", { ...args, commandId: randomUUID() }, operator, write))
            .rejects.toMatchObject({ code: "SETUP_RATE_LIMITED" });
        expect(await call("deploy_bind_repository", args, operator, write)).toEqual(accepted);
        expect(await db.getRepository(ManagedRepositoryEntity).count()).toBe(1);
        await db.getRepository(RepositoryConnectionEntity).update(flow.connectionId, { operators: [] });
        await expect(call("deploy_bind_repository", args, operator, write)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
    });

    it("does not re-probe on recovery and bounds upstream Target and Provider Retry-After", async () => {
        const finalized = await finalizeTarget();
        const commandId = randomUUID();
        const probed = await advance(finalized, "probe", undefined, commandId);
        const limiter = module.get(OnboardingRateLimitService);
        for (let i = 6; i < 20; i++) await limiter.consume("setup", { flow: finalized.flowId });
        const calls = supplierCalls.length;
        await expect(advance(probed, "probe")).rejects.toThrow("SETUP_RATE_LIMITED");
        expect(await advance(finalized, "probe", undefined, commandId)).toEqual(probed);
        expect(supplierCalls).toHaveLength(calls);

        const another = await finalizeTarget("throttled-target");
        supplierRetryAfter = "9999";
        const targetCommand = randomUUID();
        await expect(advance(another, "probe", undefined, targetCommand)).rejects.toMatchObject({
            code: "SETUP_RATE_LIMITED", options: { retryAfter: 300, state: "FAILED" },
        });
        const retryCalls = supplierCalls.length;
        await expect(advance(another, "probe", undefined, targetCommand)).rejects.toThrow("SETUP_RATE_LIMITED");
        expect(supplierCalls).toHaveLength(retryCalls);
        expect(await call("deploy_get_setup", { commandId: targetCommand })).toMatchObject({
            state: "FAILED", failureCode: "SETUP_RATE_LIMITED", retryAfter: 300,
        });

        const repo = await enroll("gitea");
        remoteRetryAfter = 450;
        await expect(call("deploy_discover_repositories", { connectionId: repo.connectionId, namespaceId: names.gitea.id }, operator, read))
            .rejects.toMatchObject({ code: "SETUP_RATE_LIMITED", options: { retryAfter: 300, retryable: true } });
    });

    it("audits callback correlation through denial and enrollment with no credential or ticket material", async () => {
        const started = await call("deploy_start_setup", start());
        const waiting = await service.execute("deploy_advance_setup", { flowId: started.flowId, commandId: randomUUID(),
            expectedRevision: 0, action: "external-authorization" }, admin, "client-1", bootstrap,
            { requestId: "mcp-start-browser", grantId: "grant-1", metadata: {} }) as any;
        const ticket = new URL(waiting.browserAction.url).pathname.split("/").pop()!;
        const enrollment = module.get(SecretEnrollmentService);
        const args = { csrfToken: ticket, credential, origin: "https://admin.example.test" };
        grantCurrent = false;
        await expect(enrollment.submit(admin.id, ticket, args, { requestId: "callback-denied", source: "fixture-peer" }))
            .rejects.toThrow("SETUP_ACCESS_DENIED");
        grantCurrent = true;
        const limiter = module.get(OnboardingRateLimitService);
        for (let i = 0; i < 12; i++) await limiter.consume("callback", { flow: started.flowId });
        await expect(enrollment.submit(admin.id, ticket, args, { requestId: "callback-limited", source: "fixture-peer" }))
            .rejects.toThrow("SETUP_RATE_LIMITED");
        expect(await enrollment.form(admin.id, ticket)).toMatchObject({ flowId: started.flowId });
        await db.getRepository(OnboardingRateLimitBucketEntity).clear();
        await expect(enrollment.submit(admin.id, ticket, args, { requestId: "callback-accepted", source: "fixture-peer" }))
            .resolves.toMatchObject({ state: "CREDENTIAL_STORED" });
        for (let i = 1; i < 12; i++) await limiter.consume("callback", { flow: started.flowId });
        await expect(enrollment.submit(admin.id, ticket, args, { requestId: "callback-recovery", source: "fixture-peer" }))
            .resolves.toMatchObject({ state: "CREDENTIAL_STORED" });
        await expect(enrollment.submit(admin.id, ticket, { ...args, credential: "different-canary" },
            { requestId: "callback-mismatch", source: "fixture-peer" })).rejects.toThrow("SETUP_COMMAND_REUSED");

        const records = logs.createLog.mock.calls.map(([row]) => row).filter(row => row.module === "deployment-onboarding");
        expect(records.map(row => [row.afterData.request_id, row.errorMessage])).toEqual([
            ["callback-denied", "SETUP_ACCESS_DENIED"], ["callback-limited", "SETUP_RATE_LIMITED"],
            ["callback-accepted", undefined], ["callback-recovery", undefined], ["callback-mismatch", "SETUP_COMMAND_REUSED"],
        ]);
        expect(records[2].afterData).toMatchObject({ origin_request_id: "mcp-start-browser", grant_id: "grant-1",
            client_id: "client-1", flow_id: started.flowId, from_state: "WAITING_EXTERNAL_AUTHORIZATION", to_state: "CREDENTIAL_STORED" });
        const serialized = JSON.stringify(records);
        for (const canary of [ticket, credential, "different-canary", "fixture-peer", "fixture.invalid", "secretRef"]) expect(serialized).not.toContain(canary);
    });

    it("rejects excess invalid callbacks by direct source and audits the refusal", async () => {
        const limiter = module.get(OnboardingRateLimitService);
        for (let i = 0; i < 119; i++) await limiter.consume("ingress", { source: "fixture-peer" });
        const enrollment = module.get(SecretEnrollmentService);
        await expect(enrollment.form(admin.id, "invalid-ticket", { requestId: "invalid-ticket", source: "fixture-peer" }))
            .rejects.toThrow("SETUP_CALLBACK_INVALID");
        await expect(enrollment.form(admin.id, "different-invalid-ticket", { requestId: "source-limited", source: "fixture-peer" }))
            .rejects.toMatchObject({ code: "SETUP_RATE_LIMITED", options: { retryable: true } });
        await expect(enrollment.form(admin.id, "invalid-ticket", { requestId: "independent-peer", source: "other-peer" }))
            .rejects.toThrow("SETUP_CALLBACK_INVALID");
        expect(logs.createLog).toHaveBeenCalledWith(expect.objectContaining({ errorMessage: "SETUP_RATE_LIMITED",
            afterData: expect.objectContaining({ request_id: "source-limited" }) }), { redactFailure: true });
        expect(JSON.stringify(logs.createLog.mock.calls)).not.toMatch(/different-invalid-ticket|fixture-peer|other-peer/);
    });

});
