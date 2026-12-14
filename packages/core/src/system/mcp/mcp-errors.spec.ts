import { OnboardingError } from "../deploy/onboarding/onboarding-flow.service";
import { BadRequestException, ConflictException, ForbiddenException, HttpException, ServiceUnavailableException } from "@nestjs/common";
import { normalizeMcpFailure } from "./mcp-errors";

describe("MCP error normalization", () => {
    it("maps scope and per-model authorization failures to stable permission errors", () => {
        expect(normalizeMcpFailure(new Error("insufficient_scope"))).toMatchObject({ kind: "protocol", code: -32003, failureCode: "INSUFFICIENT_SCOPE", httpStatus: 403 });
        expect(normalizeMcpFailure(new HttpException({ failureCode: "CONTENT_FORBIDDEN" }, 403))).toMatchObject({ kind: "protocol", code: -32003, failureCode: "CONTENT_ACCESS_DENIED" });
    });

    it("reports a suspended installation as a stable conflict in both domains", () => {
        expect(normalizeMcpFailure(new OnboardingError("INSTALLATION_SUSPENDED"), "setup"))
            .toMatchObject({ kind: "business", failureCode: "INSTALLATION_SUSPENDED", httpStatus: 409 });
        expect(normalizeMcpFailure(new ForbiddenException("INSTALLATION_SUSPENDED"), "deployment"))
            .toMatchObject({ kind: "business", failureCode: "INSTALLATION_SUSPENDED" });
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

    it("keeps deployment input, business and permission failures in the deployment domain", () => {
        expect(normalizeMcpFailure(new BadRequestException("invalid deployment input"), "deployment")).toMatchObject({
            kind: "protocol", failureCode: "DEPLOYMENT_INPUT_INVALID", httpStatus: 400,
        });
        expect(normalizeMcpFailure(new ForbiddenException({ code: "PERMISSION_DENIED" }), "deployment")).toMatchObject({
            kind: "protocol", failureCode: "DEPLOYMENT_ACCESS_DENIED", httpStatus: 403,
        });
        expect(normalizeMcpFailure(new BadRequestException("TARGET_DISABLED"), "deployment")).toMatchObject({
            kind: "business", failureCode: "TARGET_DISABLED", message: "TARGET_DISABLED",
        });
        expect(normalizeMcpFailure(new BadRequestException("ENV_VALUE_MISSING:PUBLIC_URL"), "deployment")).toMatchObject({
            kind: "business", failureCode: "ENV_VALUE_MISSING", details: { envKey: "PUBLIC_URL" },
        });
        expect(normalizeMcpFailure(new BadRequestException("SECRET_VALUE_MISSING:DATABASE_URL"), "deployment")).toMatchObject({
            kind: "business", failureCode: "SECRET_VALUE_MISSING", details: { envKey: "DATABASE_URL" },
        });
        const revoked = new ForbiddenException("GITHUB_APP_REVOKED");
        expect(normalizeMcpFailure(revoked, "deployment")).toMatchObject({
            kind: "business", failureCode: "GITHUB_APP_REVOKED", httpStatus: 403, message: "GITHUB_APP_REVOKED",
        });
        expect(normalizeMcpFailure(new ForbiddenException("CONTENT_FORBIDDEN"), "cms")).toMatchObject({ failureCode: "CONTENT_ACCESS_DENIED" });
        expect(normalizeMcpFailure(new ForbiddenException("UNREVIEWED_REMOTE_FAILURE"), "deployment")).toMatchObject({
            kind: "internal", failureCode: "MCP_INTERNAL_ERROR", httpStatus: 500,
        });
        expect(normalizeMcpFailure(new ServiceUnavailableException("REMOTE_UNAVAILABLE"), "deployment")).toMatchObject({
            kind: "business", failureCode: "REMOTE_UNAVAILABLE", message: "REMOTE_UNAVAILABLE",
        });
        expect(normalizeMcpFailure(new HttpException("database secret", 500), "deployment")).toMatchObject({
            kind: "internal", failureCode: "MCP_INTERNAL_ERROR", message: "MCP tool execution failed",
        });
    });

    it("whitelists manifest issues and runtime recovery ids without raw values", () => {
        const secret = "illegal-secret-canary";
        const manifest = normalizeMcpFailure(new BadRequestException({
            code: "MANIFEST_INVALID", message: secret,
            details: { issues: [{ field: "name", code: "INVALID_MANIFEST_FIELD", value: secret }], raw: secret },
        }), "deployment");
        expect(manifest).toMatchObject({ kind: "business", failureCode: "MANIFEST_INVALID", message: "MANIFEST_INVALID",
            details: { issues: [{ field: "name", code: "INVALID_MANIFEST_FIELD" }] } });
        expect(JSON.stringify(manifest)).not.toContain(secret);
        const hostileFields = normalizeMcpFailure(new BadRequestException({
            code: "MANIFEST_INVALID",
            details: { issues: [
                { field: secret, code: "INVALID_MANIFEST_FIELD" },
                { field: `env.${secret}`, code: "INVALID_MANIFEST_FIELD" },
                { field: `domains.${secret}`, code: "INVALID_MANIFEST_FIELD" },
            ] },
        }), "deployment");
        expect(hostileFields.details).toEqual({ issues: [
            { field: "(root)", code: "INVALID_MANIFEST_FIELD" },
            { field: "env", code: "INVALID_MANIFEST_FIELD" },
            { field: "domains", code: "INVALID_MANIFEST_FIELD" },
        ] });
        expect(JSON.stringify(hostileFields)).not.toContain(secret);
        const runtime = normalizeMcpFailure(new ConflictException({
            code: "RUNTIME_ACTION_UNCONFIRMED", details: { deploymentId: "9", response: secret },
        }), "deployment");
        expect(runtime.details).toEqual({ deploymentId: "9" });
        expect(JSON.stringify(runtime)).not.toContain(secret);
    });

    it("normalizes object code and string Nest conflict responses", () => {
        expect(normalizeMcpFailure(new HttpException({ code: "CONTENT_REVISION_CONFLICT" }, 409))).toMatchObject({ kind: "business", failureCode: "CONTENT_REVISION_CONFLICT" });
        expect(normalizeMcpFailure(new HttpException("SITE_REVISION_CONFLICT", 409))).toMatchObject({ kind: "business", failureCode: "SITE_REVISION_CONFLICT" });
        expect(normalizeMcpFailure(new ConflictException("SITE_REVISION_CONFLICT"))).toMatchObject({ kind: "business", failureCode: "SITE_REVISION_CONFLICT" });
        expect(normalizeMcpFailure(new HttpException("lowercase internal detail", 500))).toMatchObject({ kind: "internal", failureCode: "MCP_INTERNAL_ERROR" });
    });
    it("projects allowlisted setup recovery fields and bounded retry delays", () => {
        const flowId = "123e4567-e89b-42d3-a456-426614174003";
        const result = normalizeMcpFailure(new OnboardingError("RATE_LIMITED", {
            retryable: true, retryAfter: 60_000, flowId, revision: 3, state: "FAILED",
            ...({ rawBody: "secret-canary", rawHeaders: { authorization: "secret-canary" }, baseUrl: "secret-canary" } as any),
        }), "setup", "setup-request");
        expect(result).toMatchObject({ kind: "business", httpStatus: 429, failureCode: "SETUP_RATE_LIMITED", details: {
            retryable: true, retryAfter: 300, requestId: "setup-request", flowId, revision: 3, state: "FAILED",
        } });
        expect(JSON.stringify(result)).not.toContain("secret-canary");
        expect(normalizeMcpFailure(new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", {
            retryable: true, flowId, revision: 4, state: "SCOPE_CONFIGURED",
        }), "setup", "resume").details).toEqual({
            requestId: "resume", retryable: false, flowId, revision: 4, state: "SCOPE_CONFIGURED",
        });
    });

    it("classifies setup errors independently without disclosing exception text or invalid detail values", () => {
        const outcomes: [string, string, number][] = [
            ["SETUP_INPUT_INVALID", "protocol", 400], ["SETUP_ACCESS_DENIED", "protocol", 403],
            ["SETUP_CAPABILITY_UNSUPPORTED", "business", 409], ["SETUP_CATALOG_STALE", "business", 409],
            ["SETUP_FLOW_NOT_FOUND", "business", 404], ["SETUP_FLOW_EXPIRED", "business", 410],
            ["SETUP_STATE_CONFLICT", "business", 409], ["SETUP_COMMAND_REUSED", "business", 409],
            ["SETUP_ADAPTER_INCOMPATIBLE", "business", 409], ["SETUP_CALLBACK_INVALID", "protocol", 400],
            ["SETUP_IDENTITY_MISMATCH", "business", 409], ["SETUP_SCOPE_INVALID", "business", 409],
            ["SETUP_REMOTE_UNAVAILABLE", "business", 503],
        ];
        for (const [failureCode, kind, httpStatus] of outcomes) {
            const error = new OnboardingError(failureCode, { flowId: "https://secret-canary", revision: -1, state: "secret-canary" as any });
            expect(normalizeMcpFailure(error, "setup", "\r\ninvalid")).toMatchObject({ kind, httpStatus, failureCode, details: { retryable: false } });
        }
        expect(normalizeMcpFailure(new Error("secret-canary"), "setup", "internal-request")).toEqual({
            kind: "internal", code: -32603, failureCode: "MCP_INTERNAL_ERROR", httpStatus: 500,
            message: "MCP tool execution failed", details: { requestId: "internal-request", retryable: false },
        });
        expect(normalizeMcpFailure(new Error("insufficient_scope"), "setup", "denied").details)
            .toEqual({ requestId: "denied", retryable: false });
    });

});
