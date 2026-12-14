import { McpAuditService } from "./mcp-audit.service";

describe("McpAuditService", () => {
    it("persists the requestId whitelist and failed status without values or result", async () => {
        const operationLog = { createLog: jest.fn(async () => ({})) };
        const service = new McpAuditService({} as any, operationLog as any);
        await service.log({ tool: "cms_update_record", status: "failed", failureCode: "CONTENT_REVISION_CONFLICT", duration: 12, requestId: "req-1", sub: "u1" });
        expect(operationLog.createLog).toHaveBeenCalledWith(expect.objectContaining({
            status: "failed",
            errorMessage: "CONTENT_REVISION_CONFLICT",
            afterData: expect.objectContaining({ request_id: "req-1" }),
        }));
        const entry = (operationLog.createLog.mock.calls as any)[0][0];
        expect(JSON.stringify(entry)).not.toContain("values");
        expect(JSON.stringify(entry)).not.toContain("result");
    });

    it("persists only deployment identity metadata and never parameter or result bodies", async () => {
        const operationLog = { createLog: jest.fn(async () => ({})) };
        const service = new McpAuditService({} as any, operationLog as any);
        await service.log({
            tool: "deploy_trigger_deployment", status: "success", duration: 5, sub: "user-1", clientId: "client-1", grantId: "grant-1",
            requestId: "request-1", repositoryId: "repo-1", targetId: "2", appId: "3", envName: "prod", deploymentId: "4", commandId: "command-1",
            ...({ params: { token: "secret-canary" }, result: { privateKey: "secret-canary" } } as any),
        });
        const entry = (operationLog.createLog.mock.calls as any)[0][0];
        expect(entry.afterData).toEqual({
            client_id: "client-1", grant_id: "grant-1", model_key: undefined, record_key: undefined, request_id: "request-1",
            repository_id: "repo-1", target_id: "2", app_id: "3", env_name: "prod", deployment_id: "4", command_id: "command-1",
        });
        expect(JSON.stringify(entry)).not.toContain("secret-canary");
        expect(JSON.stringify(entry)).not.toMatch(/params|result|privateKey|token/);
    });

    it("degrades audit write failures without throwing into the content operation", async () => {
        const service = new McpAuditService({} as any, { createLog: async () => { throw new Error("log store unavailable"); } } as any);
        await expect(service.log({ tool: "cms_list_models", status: "success", duration: 1 })).resolves.toBeUndefined();
    });
    it("logs setup identifiers and transitions while discarding arbitrary metadata and unsafe failure payloads", async () => {
        const operationLog = { createLog: jest.fn(async (_entry: unknown) => ({})) };
        const service = new McpAuditService({} as any, operationLog as any);
        const flowId = "123e4567-e89b-42d3-a456-426614174023";
        const call = { tool: "deploy_advance_setup", duration: 9, requestId: "setup-request", sub: "1", clientId: "client-1",
            grantId: "grant-1", commandId: "123e4567-e89b-42d3-a456-426614174025", setup: {
                flowId, resourceType: "target", instanceId: flowId, driverKey: "coolify-api", strategy: "access-token",
                action: "probe", fromState: "SCOPE_CONFIGURED", toState: "SCOPE_CONFIGURED", flowVersion: 1,
                catalogRevision: "c".repeat(64), revision: 4, options: { token: "secret-canary" }, operatorIds: ["secret-canary"],
                baseUrl: "secret-canary", ticket: "secret-canary", state: "secret-canary", code: "secret-canary",
                secretRef: "secret-canary", response: { token: "secret-canary" }, connectionId: "https://secret-canary",
            } };
        for (const failureCode of [undefined, "SETUP_RATE_LIMITED", "SETUP_ACCESS_DENIED"]) {
            await service.log({ ...call, status: failureCode ? "failed" : "success", failureCode });
        }
        const entries = operationLog.createLog.mock.calls.map(([row]) => row);
        expect(operationLog.createLog).toHaveBeenCalledWith(expect.any(Object), { redactFailure: true });
        expect(entries[0]).toMatchObject({ afterData: {
            request_id: "setup-request", flow_id: flowId, resource_type: "target", driver_key: "coolify-api",
            instance_id: flowId, action: "probe", from_state: "SCOPE_CONFIGURED", to_state: "SCOPE_CONFIGURED",
            catalog_revision: "c".repeat(64), flow_version: 1, revision: 4, client_id: "client-1", grant_id: "grant-1",
        } });
        expect(entries[1]).toMatchObject({ status: "failed", errorMessage: "SETUP_RATE_LIMITED" });
        expect(entries[2]).toMatchObject({ status: "failed", errorMessage: "SETUP_ACCESS_DENIED" });
        expect(JSON.stringify(entries)).not.toContain("secret-canary");
    });

});
