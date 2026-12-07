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

    it("degrades audit write failures without throwing into the content operation", async () => {
        const service = new McpAuditService({} as any, { createLog: async () => { throw new Error("log store unavailable"); } } as any);
        await expect(service.log({ tool: "cms_list_models", status: "success", duration: 1 })).resolves.toBeUndefined();
    });
});
