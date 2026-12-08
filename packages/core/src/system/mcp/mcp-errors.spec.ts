import { ConflictException, HttpException } from "@nestjs/common";
import { normalizeMcpFailure } from "./mcp-errors";

describe("MCP error normalization", () => {
    it("maps scope and per-model authorization failures to stable permission errors", () => {
        expect(normalizeMcpFailure(new Error("insufficient_scope"))).toMatchObject({ kind: "protocol", code: -32003, failureCode: "INSUFFICIENT_SCOPE", httpStatus: 403 });
        expect(normalizeMcpFailure(new HttpException({ failureCode: "CONTENT_FORBIDDEN" }, 403))).toMatchObject({ kind: "protocol", code: -32003, failureCode: "CONTENT_ACCESS_DENIED" });
    });

    it("maps invalid input and unknown tools to InvalidParams", () => {
        expect(normalizeMcpFailure(new HttpException({ failureCode: "CONTENT_INPUT_INVALID" }, 400))).toMatchObject({ kind: "protocol", code: -32602, failureCode: "CONTENT_INPUT_INVALID" });
        expect(normalizeMcpFailure(new Error("tool_not_found"))).toMatchObject({ kind: "protocol", code: -32602, failureCode: "MCP_TOOL_NOT_FOUND" });
    });

    it("keeps business conflicts machine-readable without exposing internals", () => {
        expect(normalizeMcpFailure(new HttpException({ failureCode: "CONTENT_REVISION_CONFLICT", details: { expectedRevision: 1 } }, 409))).toMatchObject({
            kind: "business", failureCode: "CONTENT_REVISION_CONFLICT", details: { expectedRevision: 1 },
        });
        expect(normalizeMcpFailure(new Error("database password=secret"))).toEqual(expect.objectContaining({ kind: "internal", failureCode: "MCP_INTERNAL_ERROR", message: "MCP tool execution failed" }));
    });

    it("normalizes object code and string Nest conflict responses", () => {
        expect(normalizeMcpFailure(new HttpException({ code: "CONTENT_REVISION_CONFLICT" }, 409))).toMatchObject({ kind: "business", failureCode: "CONTENT_REVISION_CONFLICT" });
        expect(normalizeMcpFailure(new HttpException("SITE_REVISION_CONFLICT", 409))).toMatchObject({ kind: "business", failureCode: "SITE_REVISION_CONFLICT" });
        expect(normalizeMcpFailure(new ConflictException("SITE_REVISION_CONFLICT"))).toMatchObject({ kind: "business", failureCode: "SITE_REVISION_CONFLICT" });
        expect(normalizeMcpFailure(new HttpException("lowercase internal detail", 500))).toMatchObject({ kind: "internal", failureCode: "MCP_INTERNAL_ERROR" });
    });
});
