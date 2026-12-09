import { safeManifestIssueField } from "../deploy/manifest/manifest";

export type McpFailureKind = "protocol" | "business" | "internal";
export type McpFailureDomain = "cms" | "deployment";

const DEPLOYMENT_PERMISSION_CODES = new Set([
    "DEPLOYMENT_ACCESS_DENIED", "PERMISSION_DENIED", "REPO_CONNECTION_ADMIN_REQUIRED", "REPO_NAMESPACE_NOT_ALLOWED",
]);
const DEPLOYMENT_UNAVAILABLE_CODES = new Set([
    "REMOTE_UNAVAILABLE", "REPO_BRANCH_LIST_INCOMPLETE", "REPO_GRANT_KEY_LIST_INCOMPLETE",
    "REPO_GRANT_REVOKE_UNCONFIRMED", "MANAGED_REPO_SUPPLIER_KEY_UNAVAILABLE", "PROJECTION_UNAVAILABLE", "PROJECTION_TIMEOUT",
]);
/** Stable domain outcomes reachable by the fourteen deployment tools; arbitrary exception text is never a business code. */
const DEPLOYMENT_BUSINESS_CODES = new Set([
    "APP_NAME_TAKEN", "APP_NOT_FOUND", "AUTHENTICATION_FAILED", "CONFIRM_VOLUMES_REMOVAL", "CONFLICT",
    "DEPLOYMENT_COMMAND_REUSED", "DEPLOYMENT_IN_PROGRESS", "DEPLOYMENT_MANIFEST_DIGEST_REQUIRED", "DEPLOYMENT_NOT_FOUND",
    "DEPLOY_CONFIGURATION_CHANGED", "DEPLOY_ENV_NOT_DECLARED", "DEPLOY_TARGET_CONFIGURATION_UNSUPPORTED", "DOMAIN_CONFLICT",
    "ENV_KIND_UNKNOWN", "ENV_VALUE_MISSING", "FORBIDDEN", "GITHUB_APP_INSTALLATION_SCOPE_MISMATCH",
    "GITHUB_APP_PERMISSIONS_INSUFFICIENT", "GITHUB_APP_REVOKED", "INVALID_INPUT", "MANAGED_REPOSITORY_ARCHIVED",
    "MANAGED_REPOSITORY_GRANT_REQUIRED", "MANAGED_REPOSITORY_NOT_FOUND", "MANAGED_REPOSITORY_NOT_RELEASABLE",
    "MANAGED_SOURCE_WRITE_CONFLICT", "MANIFEST_INVALID", "NOT_ACCESSIBLE", "RATE_LIMITED", "RELEASE_DEPLOY_KEY_REQUIRED",
    "RELEASE_SOURCE_MISMATCH", "REMOTE_REJECTED", "REPOSITORY_REQUIRED", "REPO_BRANCH_MISMATCH", "REPO_BRANCH_NOT_FOUND",
    "REPO_CONNECTION_DISABLED", "REPO_EMPTY", "REPO_GRANT_KEY_NOT_READ_ONLY", "REPO_GRANT_OPERATION_IN_PROGRESS",
    "REPO_GRANT_REMOTE_KEY_CHANGED", "REPO_GRANT_REVOKE_PENDING", "REPO_MANIFEST_NOT_FOUND", "REPO_MANIFEST_TOO_LARGE",
    "REPO_PREVIEW_STALE", "RUNTIME_ACTION_UNCONFIRMED", "RUNTIME_INSTANCE_NOT_FOUND", "SECRET_VALUE_MISSING",
    "TARGET_DISABLED", "TARGET_NOT_FOUND", "TARGET_UNREACHABLE", "UNKNOWN_DRIVER",
    ...DEPLOYMENT_UNAVAILABLE_CODES,
]);

export interface McpFailure {
    kind: McpFailureKind;
    failureCode: string;
    httpStatus: number;
    message: string;
    code?: number;
    details?: Record<string, unknown>;
}

function failureDetails(error: any, response: Record<string, any>): Record<string, unknown> | undefined {
    const source = error?.details || response?.details;
    if (!source || typeof source !== "object" || Array.isArray(source)) return undefined;
    const { cause: _cause, values: _values, result: _result, stack: _stack, ...safe } = source;
    return Object.keys(safe).length ? safe : undefined;
}

function deploymentDetails(error: any, response: Record<string, any>, code?: string): Record<string, unknown> | undefined {
    const source = error?.details || response?.details;
    const details: Record<string, unknown> = {};
    if (code === "MANIFEST_INVALID" && source && Array.isArray(source.issues)) {
        const issues = source.issues.slice(0, 100).flatMap((issue: any) =>
            issue && typeof issue.field === "string" && issue.code === "INVALID_MANIFEST_FIELD"
                ? [{ field: safeManifestIssueField(issue.field), code: issue.code }] : []);
        if (issues.length) details.issues = issues;
    }
    if ((code === "ENV_VALUE_MISSING" || code === "SECRET_VALUE_MISSING") && source
        && typeof source.envKey === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(source.envKey)) {
        details.envKey = source.envKey;
    }
    if (code === "CONFIRM_VOLUMES_REMOVAL" && Array.isArray(response.volumes)) {
        details.volumes = response.volumes.filter((value: unknown): value is string => typeof value === "string").slice(0, 50);
    }
    if (code === "DOMAIN_CONFLICT" && Array.isArray(response.conflicts)) {
        details.conflicts = response.conflicts.filter((value: unknown): value is string => typeof value === "string").slice(0, 50);
    }
    if (code === "RUNTIME_ACTION_UNCONFIRMED" && source && /^\d+$/.test(String(source.deploymentId ?? ""))) {
        details.deploymentId = String(source.deploymentId);
    }
    return Object.keys(details).length ? details : undefined;
}

/** Single error normalization used by MCP responses and the audit trail. */
export function normalizeMcpFailure(error: any, domain: McpFailureDomain = "cms"): McpFailure {
    const rawResponse = typeof error?.getResponse === "function" ? error.getResponse() : undefined;
    const responseText = typeof rawResponse === "string" ? rawResponse
        : rawResponse && typeof rawResponse === "object" && typeof rawResponse.message === "string" ? rawResponse.message : undefined;
    const missingEnv = domain === "deployment" && responseText
        ? /^(ENV_VALUE_MISSING|SECRET_VALUE_MISSING):([A-Za-z_][A-Za-z0-9_]{0,63})$/.exec(responseText) : null;
    const response = missingEnv ? { code: missingEnv[1], details: { envKey: missingEnv[2] } }
        : rawResponse && typeof rawResponse === "object" ? rawResponse
        : typeof rawResponse === "string" && /^[A-Z][A-Z0-9_]+$/.test(rawResponse) ? { code: rawResponse } : {};
    const httpStatus = Number(error?.status || error?.getStatus?.() || response.statusCode || 500);
    let declaredCode = error?.failureCode || response.failureCode || response.data?.failureCode || (typeof response.code === "string" && /^[A-Z][A-Z0-9_]+$/.test(response.code) ? response.code : undefined) || (typeof response.message === "string" && /^[A-Z][A-Z0-9_]+$/.test(response.message) ? response.message : undefined);
    if (domain === "deployment" && declaredCode === "PERMISSION_DENIED") declaredCode = "DEPLOYMENT_ACCESS_DENIED";
    if (domain === "deployment" && declaredCode === "CONTENT_INPUT_INVALID") declaredCode = "DEPLOYMENT_INPUT_INVALID";
    const protocolMessage = error?.message === "insufficient_scope" || error?.message === "tool_not_found" ? error.message : undefined;
    const message = protocolMessage || (domain === "deployment" ? declaredCode || "MCP tool execution failed" : error?.message || "MCP tool execution failed");
    const base = {
        httpStatus,
        message,
        details: domain === "deployment" ? deploymentDetails(error, response, declaredCode) : failureDetails(error, response),
    };
    if (message === "insufficient_scope") return { ...base, kind: "protocol", code: -32003, failureCode: "INSUFFICIENT_SCOPE", httpStatus: 403, details: undefined };
    if (message === "tool_not_found") return { ...base, kind: "protocol", code: -32602, failureCode: "MCP_TOOL_NOT_FOUND", httpStatus: 404, details: undefined };
    if (message === "invalid_token") return { ...base, kind: "protocol", code: -32000, failureCode: "invalid_token", httpStatus: 401, details: undefined };

    if (domain === "deployment") {
        if (declaredCode && DEPLOYMENT_PERMISSION_CODES.has(declaredCode)) return {
            ...base, kind: "protocol", code: -32003, failureCode: "DEPLOYMENT_ACCESS_DENIED", httpStatus: 403, details: undefined,
        };
        if (declaredCode && DEPLOYMENT_BUSINESS_CODES.has(declaredCode)
            && (httpStatus < 500 || DEPLOYMENT_UNAVAILABLE_CODES.has(declaredCode))) {
            return { ...base, kind: "business", failureCode: declaredCode, message: declaredCode };
        }
        if (httpStatus === 400) return {
            ...base, kind: "protocol", code: -32602, failureCode: "DEPLOYMENT_INPUT_INVALID", httpStatus: 400, details: undefined,
        };
        return { ...base, kind: "internal", code: -32603, failureCode: "MCP_INTERNAL_ERROR", httpStatus: 500, message: "MCP tool execution failed", details: undefined };
    }

    if (httpStatus === 403) return {
        ...base, kind: "protocol", code: -32003, failureCode: "CONTENT_ACCESS_DENIED", httpStatus: 403, details: undefined,
    };
    if (httpStatus === 400) return {
        ...base, kind: "protocol", code: -32602, failureCode: declaredCode || "CONTENT_INPUT_INVALID", httpStatus: 400,
    };
    if (declaredCode && httpStatus < 500) return { ...base, kind: "business", failureCode: declaredCode };
    if (declaredCode === "CONTENT_ENGINE_UNAVAILABLE") return { ...base, kind: "business", failureCode: declaredCode };
    return { ...base, kind: "internal", code: -32603, failureCode: "MCP_INTERNAL_ERROR", httpStatus: 500, message: "MCP tool execution failed", details: undefined };
}
