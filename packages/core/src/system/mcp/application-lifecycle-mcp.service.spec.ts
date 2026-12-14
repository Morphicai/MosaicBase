import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { ApplicationLifecycleMcpService } from "./application-lifecycle-mcp.service";

const repositoryId = "123e4567-e89b-42d3-a456-426614174000";
const commandId = "123e4567-e89b-42d3-a456-426614174001";
const digest = "a".repeat(64);

describe("ApplicationLifecycleMcpService", () => {
    let permissions: any;
    let repositories: any;
    let targets: any;
    let applications: any;
    let orchestration: any;
    let grants: any;
    let runtime: any;
    let service: ApplicationLifecycleMcpService;
    const actor = { id: "operator-1" };

    beforeEach(() => {
        permissions = { findUserPermissionCodes: jest.fn(async () => ["platform:deploy:read"]) };
        repositories = {
            listRepositories: jest.fn(async () => []),
            branches: jest.fn(async () => ({ items: [{ name: "main", sha: "b".repeat(40) }], nextPage: null })),
        };
        targets = {
            list: jest.fn(async () => []),
            get: jest.fn(async id => ({ targetId: id, baseUrl: "https://coolify.example.com" })),
        };
        applications = {
            list: jest.fn(async () => []),
            previewFromRepository: jest.fn(),
            registerFromRepository: jest.fn(),
            get: jest.fn(async id => ({ appId: id, name: "app-a", manifestJson: JSON.stringify({ name: "app-a", domains: { prod: ["app.example.com"] }, services: [], env: {} }) })),
            sanitize: jest.fn(row => ({
                appId: row.appId, name: row.name, codeSourceId: row.codeSourceId, manifestDigest: row.manifestDigest,
                manifest: JSON.parse(row.manifestJson), createdAt: row.createdAt,
            })),
        };
        orchestration = {
            historyForMcp: jest.fn(async () => []),
            triggerDeploy: jest.fn(),
            previewOrigins: jest.fn(),
            getForMcp: jest.fn(async () => {
                throw new NotFoundException("DEPLOYMENT_NOT_FOUND");
            }),
            applicationStatusForMcp: jest.fn(async () => ({
                application: {
                    appId: "1", name: "app-a", codeSourceId: "2", manifestDigest: digest, createdAt: new Date(0),
                    manifestJson: JSON.stringify({ name: "app-a", domains: {}, services: [], env: {} }),
                },
                environments: [],
            })),
        };
        grants = { grant: jest.fn() };
        runtime = { execute: jest.fn() };
        service = new ApplicationLifecycleMcpService(permissions, repositories, targets, applications, orchestration, grants, runtime, {} as any, {} as any);
    });

    it("requires current platform:deploy:read before any deployment read", async () => {
        permissions.findUserPermissionCodes.mockResolvedValue(["platform:deploy:write"]);
        await expect(service.execute("deploy_list_repositories", {}, actor)).rejects.toMatchObject({
            response: { code: "DEPLOYMENT_ACCESS_DENIED" },
        });
        expect(repositories.listRepositories).not.toHaveBeenCalled();
        expect(targets.list).not.toHaveBeenCalled();
        expect(applications.list).not.toHaveBeenCalled();
    });

    it("passes the current actor through repository operator trimming and returns only visible repositories", async () => {
        repositories.listRepositories.mockImplementation(async (currentActor: any, releaseOnly: boolean) => {
            expect(currentActor).toBe(actor);
            expect(releaseOnly).toBe(true);
            return [{
                id: repositoryId, path: "acme/visible", name: "visible", visibility: "private", archived: false,
                defaultBranch: "main", releaseEligible: true, connectionId: "connection-1", connectionName: "github",
                connectionProvider: "github", connectionState: "READY", instanceId: "instance-1", remoteId: "42", namespaceId: "7", namespacePath: "acme",
                credentialRef: "must-not-escape", operators: ["operator-1"],
            }];
        });
        const result = await service.execute("deploy_list_repositories", { releaseOnly: true }, actor) as any[];
        expect(result).toEqual([{
            id: repositoryId, path: "acme/visible", name: "visible", visibility: "private", archived: false,
            defaultBranch: "main", releaseEligible: true,
            connection: { id: "connection-1", name: "github", provider: "github", state: "READY" },
            handoffVerification: "snapshot",
            handoff: { connectionId: "connection-1", provider: "github", instanceId: "instance-1", remoteId: "42",
                namespaceId: "7", namespacePath: "acme", repositoryPath: "acme/visible", defaultBranch: "main" },
        }]);
        expect(JSON.stringify(result)).not.toContain("must-not-escape");
    });

    it.each(["DISABLED", "FAILED"])("omits the handoff for a %s connection snapshot", async connectionState => {
        repositories.listRepositories.mockResolvedValueOnce([{
            id: repositoryId, connectionId: "connection-1", connectionState, path: "fixture/repo",
            remoteId: "42", namespaceId: "7", namespacePath: "fixture", releaseEligible: false,
        }]);
        const [result] = await service.execute("deploy_list_repositories", {}, actor) as any[];
        expect(result).toMatchObject({ handoffVerification: "unavailable", connection: { state: connectionState } });
        expect(result).not.toHaveProperty("handoff");
    });

    it("does not distinguish an unauthorized repository from a missing repository", async () => {
        repositories.branches.mockRejectedValue(new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND"));
        await expect(service.execute("deploy_list_branches", { repositoryId }, actor)).rejects.toThrow("MANAGED_REPOSITORY_NOT_FOUND");
        expect(repositories.branches).toHaveBeenCalledWith(actor, repositoryId, 1);
    });

    it("reloads permissions on every call so revocation takes effect immediately", async () => {
        permissions.findUserPermissionCodes
            .mockResolvedValueOnce(["platform:deploy:read"])
            .mockResolvedValueOnce([]);
        await service.execute("deploy_list_targets", {}, actor);
        await expect(service.execute("deploy_list_targets", {}, actor)).rejects.toMatchObject({
            response: { code: "DEPLOYMENT_ACCESS_DENIED" },
        });
        expect(targets.list).toHaveBeenCalledTimes(1);
    });

    it("requires current deploy write before preview, registration or grants", async () => {
        permissions.findUserPermissionCodes.mockResolvedValue(["platform:deploy:read"]);
        for (const [name, input] of [
            ["deploy_preview_application", { repositoryId, branch: "main" }],
            ["deploy_register_application", { repositoryId, branch: "main", expectedCommitSha: "b".repeat(40) }],
            ["deploy_grant_repository_target", { repositoryId, targetId: "2" }],
        ] as const) {
            await expect(service.execute(name, input, actor)).rejects.toMatchObject({ response: { code: "DEPLOYMENT_ACCESS_DENIED" } });
        }
        expect(applications.previewFromRepository).not.toHaveBeenCalled();
        expect(applications.registerFromRepository).not.toHaveBeenCalled();
        expect(grants.grant).not.toHaveBeenCalled();
    });

    it("dispatches all seven read tools with bounded filters and current-user command recovery", async () => {
        orchestration.getForMcp.mockResolvedValue({
            deploymentId: "9", appId: "1", targetId: "2", envName: "prod", attemptPhase: "queued", state: "unknown",
            manifestDigest: digest, createdAt: new Date(0), isStale: false, isDeploying: true,
        });
        await service.execute("deploy_list_applications", {}, actor);
        await service.execute("deploy_list_deployments", { appId: "1", envName: "prod", targetId: "2", limit: 50 }, actor);
        expect(orchestration.historyForMcp).toHaveBeenCalledWith({ appId: "1", envName: "prod", targetId: "2", limit: 50 });
        const deployment = await service.execute("deploy_get_deployment", { commandId }, actor) as any;
        expect(orchestration.getForMcp).toHaveBeenCalledWith(actor, { deploymentId: undefined, commandId });
        expect(deployment).toMatchObject({ deploymentId: "9", appId: "1", targetId: "2", attemptPhase: "queued" });
        expect(deployment).not.toHaveProperty("supplierAppId");
        const status = await service.execute("deploy_get_application_status", { appId: "1" }, actor) as any;
        expect(orchestration.applicationStatusForMcp).toHaveBeenCalledWith(actor, { appId: "1", envName: undefined, targetId: undefined });
        expect(status.application).toMatchObject({ appId: "1", name: "app-a", manifestDigest: digest });
    });

    it("previews and registers the exact repository branch and commit without requiring a target", async () => {
        permissions.findUserPermissionCodes.mockResolvedValue(["platform:deploy:write"]);
        const manifest = {
            name: "app-a", domains: { prod: ["app.example.com"] },
            services: [{ key: "web", source: { type: "git-deploykey", branch: "main" }, build: { pack: "nixpacks" }, volumes: [] }],
            env: { PUBLIC_VALUE: { kind: "value", default: "secret-canary", required: true } },
        };
        applications.previewFromRepository.mockResolvedValue({
            commitSha: "b".repeat(40), manifest, manifestYaml: "raw-secret-canary", domainConflicts: [],
        });
        applications.registerFromRepository.mockResolvedValue({
            appId: "1", name: "app-a", codeSourceId: "2", manifest, manifestDigest: digest, createdAt: new Date(0),
            repoRef: "private-repo-ref", envOverrides: { prod: { PUBLIC_VALUE: "secret-canary" } },
        });
        const preview = await service.execute("deploy_preview_application", { repositoryId, branch: "main" }, actor) as any;
        expect(preview).toMatchObject({ commitSha: "b".repeat(40), manifest: { name: "app-a" }, domainConflicts: [] });
        expect(JSON.stringify(preview)).not.toContain("secret-canary");
        const registered = await service.execute("deploy_register_application", {
            repositoryId, branch: "main", expectedCommitSha: "b".repeat(40),
        }, actor) as any;
        expect(applications.registerFromRepository).toHaveBeenCalledWith(actor, repositoryId, "main", "b".repeat(40));
        expect(registered).toMatchObject({ appId: "1", manifestDigest: digest });
        expect(JSON.stringify(registered)).not.toContain("secret-canary");
        expect(JSON.stringify(registered)).not.toContain("private-repo-ref");
        expect(grants.grant).not.toHaveBeenCalled();
        expect(orchestration.triggerDeploy).not.toHaveBeenCalled();
    });

    it.each([
        ["REPO_CONNECTION_DISABLED"], ["GITHUB_APP_REVOKED"], ["MANIFEST_INVALID"], ["REPO_PREVIEW_STALE"],
    ])("does not fall through to registration or grants after %s", async code => {
        permissions.findUserPermissionCodes.mockResolvedValue(["platform:deploy:write"]);
        const failure = code === "GITHUB_APP_REVOKED" ? new ForbiddenException(code)
            : code === "REPO_PREVIEW_STALE" ? new ConflictException(code)
            : code === "MANIFEST_INVALID" ? new BadRequestException({ code, message: code, errors: [{ field: "name", message: "invalid" }], details: { issues: [{ field: "name", code: "INVALID_MANIFEST_FIELD" }] } })
            : new BadRequestException(code);
        applications.previewFromRepository.mockRejectedValue(failure);
        applications.registerFromRepository.mockRejectedValue(failure);
        await expect(service.execute("deploy_preview_application", { repositoryId, branch: "main" }, actor)).rejects.toThrow(code);
        await expect(service.execute("deploy_register_application", {
            repositoryId, branch: "main", expectedCommitSha: "b".repeat(40),
        }, actor)).rejects.toThrow(code);
        expect(grants.grant).not.toHaveBeenCalled();
    });

    it("dispatches recoverable deployment and exact runtime controls with safe DTOs", async () => {
        const deployment = {
            deploymentId: "9", clientCommandId: commandId, appId: "1", targetId: "2", envName: "prod", attemptPhase: "queued", state: "unknown",
            manifestDigest: digest, createdAt: new Date(0), isStale: false, isDeploying: true, supplierDeploymentRef: "supplier-secret",
        };
        orchestration.triggerDeploy.mockResolvedValue({ deployment, integration: null, failureSummary: { tail: ["secret"] } });
        const submitted = await service.execute("deploy_trigger_deployment", {
            commandId, appId: "1", envName: "prod", targetId: "2", manifestDigest: digest,
        }, actor) as any;
        expect(orchestration.triggerDeploy).toHaveBeenCalledWith(actor, {
            appId: "1", envName: "prod", targetId: "2", clientCommandId: commandId, manifestDigest: digest,
            confirmVolumesRemoved: false, deferProjection: true,
        });
        expect(submitted).toMatchObject({ deploymentId: "9", commandId, attemptPhase: "queued", integration: null });
        expect(JSON.stringify(submitted)).not.toMatch(/supplier-secret|secret/);

        runtime.execute.mockResolvedValue({ accepted: true, action: "stop", fresh: false, deployment: { ...deployment, isStale: true } });
        for (const name of ["deploy_start_application", "deploy_stop_application", "deploy_restart_application"]) {
            const result = await service.execute(name, { appId: "1", envName: "prod", targetId: "2" }, actor) as any;
            expect(result).toMatchObject({ accepted: true, deploymentId: "9", fresh: false });
            expect(JSON.stringify(result)).not.toContain("supplier-secret");
        }
        expect(runtime.execute).toHaveBeenCalledTimes(3);
    });

    it("reports a finalized Target as disabled until setup enables it", async () => {
        targets.list.mockResolvedValue([{ targetId: "7", name: "setup-target", driverKey: "coolify-api", state: "disabled",
            lastProbeOk: false, credentialRef: "onboarding/fixture-canary" }]);
        const result = await service.execute("deploy_list_targets", {}, actor);
        expect(result).toEqual([expect.objectContaining({ targetId: "7", state: "disabled", lastProbeOk: false })]);
        expect(JSON.stringify(result)).not.toContain("onboarding/fixture-canary");
    });

    it("uses per-tool DTO whitelists and filters unsafe URLs without leaking stored secrets", async () => {
        const secret = "mcp-secret-canary";
        targets.list.mockResolvedValue([{
            targetId: "2", name: "prod", driverKey: "coolify-api", capabilities: { healthCheck: true, pollBudgetPerMinute: 30 },
            state: "active", cloudLabeled: false, lastProbeAt: new Date(0), lastProbeOk: true, createdAt: new Date(0),
            baseUrl: `https://coolify.example.com/?token=${secret}`, credentialRef: secret,
            driverConfig: { projectUuid: secret }, token: secret, privateOrigins: { prod: { suffix: "apps.internal.test", proxyAddress: secret } },
        }]);
        applications.list.mockResolvedValue([{
            appId: "1", name: "app-a", codeSourceId: "2", manifestDigest: digest, createdAt: new Date(0),
            manifest: { name: "app-a", domains: { prod: ["app.example.com"] }, services: [{
                key: "web", source: { type: "git-deploykey", url: secret, privateKey: secret, branch: "main" },
                build: { pack: "nixpacks" }, volumes: [], healthCheck: "/healthz",
            }], env: { TOKEN: { kind: "secret", default: secret, name: secret, required: true } } },
            repoRef: secret, envOverrides: { prod: { TOKEN: secret } }, deployKeyPublic: secret,
        }]);
        orchestration.getForMcp.mockResolvedValue({
            deploymentId: "9", clientCommandId: commandId, appId: "1", targetId: "2", envName: "prod",
            attemptPhase: "failed", state: "failed", checkedAt: new Date(0), isStale: false, isDeploying: false,
            manifestDigest: digest, sourceRevision: "b".repeat(40), createdAt: new Date(0),
            resolvedUrl: `https://app.example.com/releases?token=${secret}#${secret}`, supplierConsoleUrl: `https://evil.example/${secret}`,
            supplierAppId: secret, supplierDeploymentRef: secret, failureSummary: { tail: [secret] }, stateRaw: secret,
        });
        targets.get.mockResolvedValue({ targetId: "2", baseUrl: "https://coolify.example.com" });
        applications.get.mockResolvedValue({
            appId: "1", manifestJson: JSON.stringify({ name: "app-a", domains: { prod: ["app.example.com"] }, services: [], env: {} }),
        });

        const targetRows = await service.execute("deploy_list_targets", {}, actor) as any[];
        expect(targetRows).toEqual([{
            targetId: "2", name: "prod", driverKey: "coolify-api",
            capabilities: { envInjection: false, healthCheck: true, rollback: false, failureSummary: false,
                persistentVolumes: false, gitDeployKey: false, prebuiltImage: false, managedCloud: false, pollBudgetPerMinute: 30 },
            state: "active", cloudLabeled: false, lastProbeAt: new Date(0), lastProbeOk: true, createdAt: new Date(0),
        }]);
        const appRows = await service.execute("deploy_list_applications", {}, actor) as any[];
        expect(appRows[0].manifest.services[0].source).toEqual({ type: "git-deploykey", branch: "main" });
        expect(appRows[0].manifest.env).toEqual([{ key: "TOKEN", kind: "secret", required: true }]);
        const deployment = await service.execute("deploy_get_deployment", { deploymentId: "9" }, actor) as any;
        expect(deployment).toEqual({
            deploymentId: "9", commandId, appId: "1", targetId: "2", envName: "prod", attemptPhase: "failed",
            state: "failed", checkedAt: new Date(0), isStale: false, isDeploying: false, manifestDigest: digest,
            sourceRevision: "b".repeat(40), expectedCommitSha: null, sourceFailureCode: null, privateOriginUrl: null, originFailureCode: null, resolvedUrl: "https://app.example.com/releases", supplierConsoleUrl: null, createdAt: new Date(0),
        });
        for (const result of [targetRows, appRows, deployment]) expect(JSON.stringify(result)).not.toContain(secret);
    });

    it("only exposes an effective private origin to a caller with app/environment deploy permission", async () => {
        const url = "http://notes.apps.internal.test/";
        orchestration.getForMcp.mockResolvedValue({ deploymentId: "9", appId: "1", targetId: "2", envName: "prod",
            privateOriginUrl: url, resolvedUrl: url });
        expect(await service.execute("deploy_get_deployment", { deploymentId: "9" }, actor)).toMatchObject({ privateOriginUrl: null, resolvedUrl: null });
        permissions.findUserPermissionCodes.mockResolvedValue(["platform:deploy:read", "deploy:prod:app-a"]);
        expect(await service.execute("deploy_get_deployment", { deploymentId: "9" }, actor)).toMatchObject({ privateOriginUrl: url, resolvedUrl: url });
        orchestration.previewOrigins.mockResolvedValue({ domains: [], origin: url });
        const input = { appId: "1", envName: "prod", targetId: "2" };
        expect(await service.execute("deploy_get_origin_preview", input, actor)).toMatchObject({ domains: [], origin: url });
        expect(orchestration.previewOrigins).toHaveBeenCalledWith(actor, input);
    });

    it("keeps application status attempts and integration on explicit safe fields", async () => {
        const secret = "status-secret-canary";
        orchestration.applicationStatusForMcp.mockResolvedValue({
            application: { appId: "1", name: "app-a", codeSourceId: "2", manifestDigest: digest, createdAt: new Date(0),
                manifestJson: JSON.stringify({ name: "app-a", domains: { prod: ["app.example.com"] }, services: [], env: {} }), repoRef: secret },
            environments: [{ envName: "prod", targetId: "2", latestAttempt: null, latestHealthy: null,
                integration: { state: "pending", approvalDeploymentId: "9", declaredDomains: { prod: ["app.example.com"] },
                    domainsApproved: {}, pendingReason: { domainsAdded: ["app.example.com"] }, approvedBy: secret, extra: secret } }],
        });
        applications.sanitize.mockReturnValue({ appId: "1", name: "app-a", codeSourceId: "2", manifestDigest: digest,
            manifest: { name: "app-a", domains: { prod: ["app.example.com"] }, services: [], env: {} }, createdAt: new Date(0), repoRef: secret });
        const result = await service.execute("deploy_get_application_status", { appId: "1" }, actor);
        expect(JSON.stringify(result)).not.toContain(secret);
        expect((result as any).environments[0].integration).toEqual({
            state: "pending", approvalDeploymentId: "9", declaredDomains: { prod: ["app.example.com"] },
            domainsApproved: {}, pendingReason: { domainsAdded: ["app.example.com"] },
        });
    });

    it("preserves target-disabled and idempotent grant outcomes without key material", async () => {
        permissions.findUserPermissionCodes.mockResolvedValue(["platform:deploy:write"]);
        grants.grant.mockRejectedValueOnce(new Error("TARGET_DISABLED"));
        await expect(service.execute("deploy_grant_repository_target", { repositoryId, targetId: "2" }, actor)).rejects.toThrow("TARGET_DISABLED");
        const grant = {
            id: "grant-1", repositoryId, targetId: "2", version: 1, state: "registered", verifiedAt: null,
            lastOperationCode: null, publicKey: "public-canary", privateKeyRef: "private-canary", token: "token-canary",
        };
        grants.grant.mockResolvedValue(grant);
        const first = await service.execute("deploy_grant_repository_target", { repositoryId, targetId: "2" }, actor);
        const repeated = await service.execute("deploy_grant_repository_target", { repositoryId, targetId: "2" }, actor);
        expect(repeated).toEqual(first);
        expect(first).toEqual({
            id: "grant-1", repositoryId, targetId: "2", version: 1, state: "registered", verifiedAt: null, lastOperationCode: null,
        });
        expect(JSON.stringify(first)).not.toMatch(/public-canary|private-canary|token-canary/);
        expect(applications.registerFromRepository).not.toHaveBeenCalled();
    });
});
