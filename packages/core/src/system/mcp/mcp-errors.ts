import { retryAfterSeconds } from "@mosaic-base/repository-provider";
import { safeRequestId, setupStates, setupUuid } from "../deploy/onboarding/onboarding-audit";
import { OnboardingError } from "../deploy/onboarding/onboarding-flow.service";
import { safeManifestIssueField } from "../deploy/manifest/manifest";

export type McpFailureKind = "protocol" | "business" | "internal";
export type McpFailureDomain = "cms" | "deployment" | "setup" | "auth" | "service";

const SETUP_STATUS: Readonly<Record<string, number>> = {
    MCP_INTERNAL_ERROR: 500,
    SETUP_INPUT_INVALID: 400, SETUP_ACCESS_DENIED: 403, SETUP_CAPABILITY_UNSUPPORTED: 409,
    SETUP_CATALOG_STALE: 409, SETUP_FLOW_NOT_FOUND: 404, SETUP_RESOURCE_NOT_FOUND: 404,
    SETUP_FLOW_EXPIRED: 410, SETUP_STATE_CONFLICT: 409, SETUP_COMMAND_REUSED: 409,
    SETUP_BIND_CLAIM_EXPIRED: 409, SETUP_COMMAND_IN_PROGRESS: 409, SETUP_ADAPTER_INCOMPATIBLE: 409, SETUP_CALLBACK_INVALID: 400,
    SETUP_OUTCOME_UNCONFIRMED: 409, SETUP_IDENTITY_MISMATCH: 409, SETUP_SCOPE_INVALID: 409,
    SETUP_REMOTE_UNAVAILABLE: 503, SETUP_RATE_LIMITED: 429, SETUP_ENDPOINT_BLOCKED: 409,
    SETUP_CREDENTIAL_STORE_FAILED: 409, SETUP_TARGET_PROBE_REQUIRED: 409, TARGET_NAME_TAKEN: 409,
    CLOUD_TARGET_CONFIRMATION_REQUIRED: 409, REPO_CONNECTION_DISABLED: 409, REPO_CONNECTION_NAME_TAKEN: 409,
    GITHUB_APP_REVOKED: 409, GITHUB_APP_PERMISSIONS_INSUFFICIENT: 409, GITHUB_APP_INSTALLATION_SCOPE_MISMATCH: 409,
    GITHUB_APP_CONNECTION_CONFLICT: 409, AUTHENTICATION_FAILED: 409, INSTALLATION_SUSPENDED: 409,
    // Management of ready connections and repositories.
    REPOSITORY_ACTION_NOT_APPLICABLE: 409, MANAGED_REPOSITORY_IN_USE: 409, GITHUB_APP_ARCHIVE_IN_USE: 409,
    GITHUB_APP_ARCHIVE_NOT_READY: 409, REPO_CONNECTION_NOT_FOUND: 404, MANAGED_REPOSITORY_NOT_FOUND: 404,
    REPO_CONNECTION_IDENTITY_CHANGED: 409, INVALID_REPO_NAMESPACES: 400, INVALID_REPO_OPERATORS: 400,
};
const SETUP_PROVIDER_CODES: Readonly<Record<string, string>> = {
    RATE_LIMITED: "SETUP_RATE_LIMITED", REMOTE_UNAVAILABLE: "SETUP_REMOTE_UNAVAILABLE",
    INVALID_RESPONSE: "SETUP_REMOTE_UNAVAILABLE", INVALID_INPUT: "SETUP_INPUT_INVALID",
    NOT_ACCESSIBLE: "SETUP_RESOURCE_NOT_FOUND", FORBIDDEN: "SETUP_RESOURCE_NOT_FOUND",
    REPO_NAMESPACE_IDENTITY_UNVERIFIED: "SETUP_IDENTITY_MISMATCH",
};

export function setupFailureCode(code: string): string | undefined {
    if (Object.prototype.hasOwnProperty.call(SETUP_STATUS, code)) return code;
    if (Object.prototype.hasOwnProperty.call(SETUP_PROVIDER_CODES, code)) return SETUP_PROVIDER_CODES[code];
    return undefined;
}

function setupFailure(error: unknown, requestId?: string): McpFailure {
    const id = safeRequestId(requestId);
    const correlation = id ? { requestId: id } : {};
    const protocol = error instanceof Error ? error.message : undefined;
    if (protocol === "insufficient_scope") return {
        kind: "protocol", code: -32003, failureCode: "INSUFFICIENT_SCOPE", httpStatus: 403, message: protocol,
        details: { ...correlation, retryable: false },
    };
    if (protocol === "invalid_token") return {
        kind: "protocol", code: -32000, failureCode: "invalid_token", httpStatus: 401, message: protocol,
        details: { ...correlation, retryable: false },
    };
    const failureCode = error instanceof OnboardingError ? setupFailureCode(error.code) : undefined;
    if (!failureCode || !(error instanceof OnboardingError)) return {
        kind: "internal", code: -32603, failureCode: "MCP_INTERNAL_ERROR", httpStatus: 500, message: "MCP tool execution failed",
        details: { ...correlation, retryable: false },
    };
    const httpStatus = SETUP_STATUS[failureCode];
    const { flowId, revision, state } = error.options;
    const retryable = failureCode === "SETUP_RATE_LIMITED" || error.options.retryable === true && failureCode !== "SETUP_OUTCOME_UNCONFIRMED";
    const details = {
        ...correlation, retryable,
        ...(httpStatus === 429 ? { retryAfter: retryAfterSeconds(error.options.retryAfter) ?? 60 } : {}),
        ...(typeof flowId === "string" && setupUuid.test(flowId) ? { flowId } : {}),
        ...(typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0 ? { revision } : {}),
        ...(state && setupStates.includes(state) ? { state } : {}),
    };
    if (failureCode === "MCP_INTERNAL_ERROR") return {
        kind: "internal", code: -32603, failureCode, httpStatus, message: "MCP tool execution failed", details,
    };
    if (httpStatus === 400 || httpStatus === 403) return {
        kind: "protocol", code: httpStatus === 403 ? -32003 : -32602, failureCode, httpStatus, message: failureCode, details,
    };
    return { kind: "business", failureCode, httpStatus, message: failureCode, details };
}

const DEPLOYMENT_PERMISSION_CODES = new Set([
    "DEPLOYMENT_ACCESS_DENIED", "PERMISSION_DENIED", "REPO_CONNECTION_ADMIN_REQUIRED", "REPO_NAMESPACE_NOT_ALLOWED",
]);
const DEPLOYMENT_UNAVAILABLE_CODES = new Set([
    "REMOTE_UNAVAILABLE", "REPO_BRANCH_LIST_INCOMPLETE", "REPO_GRANT_KEY_LIST_INCOMPLETE",
    "REPO_GRANT_REVOKE_UNCONFIRMED", "MANAGED_REPO_SUPPLIER_KEY_UNAVAILABLE", "PROJECTION_UNAVAILABLE", "PROJECTION_TIMEOUT",
]);
const SERVICE_ALLOWED_CODES = new Set([
    "SERVICE_MANAGEMENT_ACCESS_DENIED", "SERVICE_CONFIGURATION_BASELINE_REQUIRED", "SERVICE_CONFIGURATION_CONFLICT",
    "SERVICE_CONFIGURATION_REVISION_EXHAUSTED", "APPLICATION_DECLARATION_MANAGED", "APPLICATION_ORIGIN_ALREADY_REGISTERED",
    "APPLICATION_ORIGIN_IN_USE", "APPLICATION_MANUAL_ENTRY_EXISTS", "APPLICATION_DISCOVERY_ORIGIN_INVALID",
    "APPLICATION_DISCOVERY_NOT_REGISTERED", "APPLICATION_DISCOVERY_NOT_ACTIVE", "APPLICATION_DISCOVERY_UNAVAILABLE",
    "APPLICATION_DECLARATION_INVALID", "APPLICATION_CANDIDATE_CHANGED", "APPLICATION_GRANT_NOT_REQUESTED",
    "APPLICATION_ESMAPP_APPROVAL_REQUIRED", "APPLICATION_ESMAPP_CODE_TRUST_REQUIRED", "APPLICATION_ESMAPP_DEPLOYMENT_UNVERIFIED",
    "APPLICATION_ESMAPP_ENTRIES_INVALID", "APPLICATION_DISABLE_BEFORE_REMOVAL", "APPLICATION_DIRECTORY_REFERENCED",
    "APPLICATION_DEPLOYMENT_IN_PROGRESS", "APPLICATION_ENABLED_REQUIRED", "APPLICATION_DISCOVERY_SOURCE_CONFLICT",
    "APPLICATION_KEY_CHANGED", "MF_NAMESPACE_CONFLICT",
    "PORTAL_PATH_CONFLICT", "PORTAL_RESOURCE_CONFLICT", "PORTAL_PUBLIC_API_CONFLICT", "PORTAL_PUBLIC_API_UNAVAILABLE",
    "PORTAL_PROTOCOL_DELEGATION_CONFLICT", "PORTAL_VERSION_CHANGED", "PORTAL_VERSION_REQUIRED", "PORTAL_DOMAIN_NOT_FOUND",
    "PORTAL_REVISION_NOT_FOUND", "PORTAL_REQUEST_NOT_FOUND", "PORTAL_REQUEST_ALREADY_PUBLISHED", "PORTAL_REQUEST_ORIGIN_CHANGED",
    "PORTAL_ZONE_CONTRACT_CHANGED", "PORTAL_ZONE_OWNERSHIP_REQUIRED", "PORTAL_IDENTITY_INVALID", "PORTAL_IDENTITY_UNAVAILABLE",
    "PORTAL_IDENTITY_HOST_CONFLICT", "PORTAL_SITE_API_INVALID", "PORTAL_ORIGIN_INVALID", "PORTAL_CONFIGURATION_INVALID",
    "PORTAL_CAPABILITY_INVALID", "PORTAL_DEFAULT_REQUIRED", "PORTAL_DEFAULT_INVALID", "PORTAL_DEFAULT_ROOT_UNAVAILABLE",
    "PORTAL_PATH_INVALID", "PORTAL_ZONE_INVALID", "PORTAL_ZONE_PATH_INVALID", "PORTAL_ASSET_PATH_REQUIRED",
    "PORTAL_ALIAS_TARGET_INVALID", "PORTAL_ALIAS_QUERY_INVALID", "PORTAL_PUBLIC_READ_INVALID", "PORTAL_PUBLIC_API_INVALID",
    "PORTAL_PROTOCOL_DELEGATION_INVALID", "PORTAL_RULES_INVALID", "PORTAL_PREFERRED_MOUNT_INVALID",
    "PORTAL_PRIMARY_ORIGIN_MANAGED_BY_DEPLOYMENT", "PORTAL_RESOURCE_UNAVAILABLE", "PORTAL_OPERATOR_REQUIRED",
    "PORTAL_ALIAS_CONFLICT", "PORTAL_PREFERRED_CONFLICT", "PORTAL_ZONE_UNAVAILABLE",
    "APPLICATION_DUPLICATE_PLANE", "APPLICATION_ADMIN_PERMISSION_NOT_DECLARED", "APPLICATION_UNKNOWN_GRANT",
    "APPLICATION_NOT_INTEGRATED", "APPLICATION_SOURCE_UNVERIFIED", "APPLICATION_SOURCE_MANAGED_BY_DEPLOYMENT",
    "APPLICATION_SOURCE_REVISION_REQUIRED", "APPLICATION_PAGE_NAME_IN_USE", "APPLICATION_PAGE_NAME_IMMUTABLE",
    "APPLICATION_PAGE_APPROVAL_INVALID", "APPLICATION_PAGE_APPROVAL_REQUIRED", "APPLICATION_PAGE_PATTERN_INVALID",
    "APPLICATION_ASSET_PATTERN_INVALID", "PORTAL_RESOURCE_MOUNT_REQUIRED", "COMMERCE_BINDING_STARTED",
]);
const SERVICE_FORBIDDEN_CODES = new Set([
    "APPLICATION_ESMAPP_APPROVAL_REQUIRED", "APPLICATION_ESMAPP_CODE_TRUST_REQUIRED", "PORTAL_OPERATOR_REQUIRED",
]);
const SERVICE_UNAVAILABLE_CODES = new Set([
    "APPLICATION_DISCOVERY_UNAVAILABLE", "SERVICE_CONFIGURATION_REVISION_EXHAUSTED",
]);
/** Stable domain outcomes reachable by deployment tools; arbitrary exception text is never a business code. */
const DEPLOYMENT_BUSINESS_CODES = new Set([
    "APPLICATION_SECRET_ENROLLMENT_NOT_FOUND", "APPLICATION_SECRET_ENROLLMENT_UNAVAILABLE", "ENV_NOT_SECRET_KIND",
    "APP_NAME_TAKEN", "APP_NOT_FOUND", "MANIFEST_NAME_MISMATCH", "AUTHENTICATION_FAILED", "CONFIRM_VOLUMES_REMOVAL", "CONFLICT",
    "INSTALLATION_SUSPENDED",
    "DEPLOYMENT_EXPECTED_COMMIT_REQUIRED", "DEPLOYMENT_EXPECTED_COMMIT_UNSUPPORTED",
    "DEPLOYMENT_COMMAND_REUSED", "DEPLOYMENT_IN_PROGRESS", "DEPLOYMENT_MANIFEST_DIGEST_REQUIRED", "DEPLOYMENT_NOT_FOUND",
    "DEPLOYMENT_ORIGIN_REQUIRED", "STALE_DEPLOYMENT_APPROVAL", "DEPLOYMENT_NOT_READY_FOR_APPROVAL",
    "DEPLOYMENT_APPROVAL_RUNTIME_UNVERIFIED", "APPLICATION_CANDIDATE_CHANGED", "APPLICATION_GRANT_NOT_REQUESTED",
    "APPLICATION_DISCOVERY_NOT_ACTIVE", "SERVICE_CONFIGURATION_CONFLICT", "SERVICE_CONFIGURATION_BASELINE_REQUIRED", "MF_NAMESPACE_CONFLICT",
    "DEPLOY_CONFIGURATION_CHANGED", "DEPLOY_ENV_NOT_DECLARED", "DEPLOY_TARGET_CONFIGURATION_UNSUPPORTED", "DOMAIN_CONFLICT",
    "DEPLOY_ENV_REMOVAL_UNSUPPORTED", "ENV_OVERRIDE_NOT_ALLOWED", "ENV_KIND_UNKNOWN", "ENV_VALUE_MISSING", "FORBIDDEN", "GITHUB_APP_INSTALLATION_SCOPE_MISMATCH",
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
export function normalizeMcpFailure(error: any, domain: McpFailureDomain = "cms", requestId?: string): McpFailure {
    if (domain === "setup") return setupFailure(error, requestId);
    const rawResponse = typeof error?.getResponse === "function" ? error.getResponse() : undefined;
    const responseText = typeof rawResponse === "string" ? rawResponse
        : rawResponse && typeof rawResponse === "object" && typeof rawResponse.message === "string" ? rawResponse.message : undefined;
    const missingEnv = domain === "deployment" && responseText
        ? /^(ENV_VALUE_MISSING|SECRET_VALUE_MISSING):([A-Za-z_][A-Za-z0-9_]{0,63})$/.exec(responseText) : null;
    const response = missingEnv ? { code: missingEnv[1], details: { envKey: missingEnv[2] } }
        : rawResponse && typeof rawResponse === "object" ? rawResponse
        : typeof rawResponse === "string" && /^[A-Z][A-Z0-9_]+$/.test(rawResponse) ? { code: rawResponse } : {};
    const httpStatus = Number(error?.status || error?.getStatus?.() || response.statusCode || 500);
    const leadingCode = responseText?.match(/^([A-Z][A-Z0-9_]+)(?::|$)/)?.[1];
    let declaredCode = error?.failureCode || response.failureCode || response.data?.failureCode || (typeof response.code === "string" && /^[A-Z][A-Z0-9_]+$/.test(response.code) ? response.code : undefined) || (typeof response.message === "string" && /^[A-Z][A-Z0-9_]+$/.test(response.message) ? response.message : undefined);
    if (domain === "deployment" && declaredCode === "PERMISSION_DENIED") declaredCode = "DEPLOYMENT_ACCESS_DENIED";
    if (domain === "deployment" && declaredCode === "CONTENT_INPUT_INVALID") declaredCode = "DEPLOYMENT_INPUT_INVALID";
    const protocolMessage = error?.message === "insufficient_scope" || error?.message === "tool_not_found" || error?.message === "invalid_token" ? error.message : undefined;
    const message = protocolMessage || (domain === "deployment" ? declaredCode || "MCP tool execution failed" : error?.message || "MCP tool execution failed");
    const base = {
        httpStatus,
        message,
        details: domain === "deployment" ? deploymentDetails(error, response, declaredCode) : failureDetails(error, response),
    };
    if (message === "insufficient_scope") return { ...base, kind: "protocol", code: -32003, failureCode: "INSUFFICIENT_SCOPE", httpStatus: 403, details: undefined };
    if (message === "tool_not_found") return { ...base, kind: "protocol", code: -32602, failureCode: "MCP_TOOL_NOT_FOUND", httpStatus: 404, details: undefined };
    if (message === "invalid_token") return { ...base, kind: "protocol", code: -32000, failureCode: "invalid_token", httpStatus: 401, details: undefined };

    if (domain === "auth") {
        const safe = { ...base, details: undefined };
        if (httpStatus === 403) return { ...safe, kind: "protocol", code: -32003, failureCode: "AUTH_MANAGEMENT_ACCESS_DENIED", message: "AUTH_MANAGEMENT_ACCESS_DENIED" };
        if (httpStatus === 400 || httpStatus === 404 || httpStatus === 409) {
            const fallback = httpStatus === 400 ? "AUTH_INPUT_INVALID" : httpStatus === 404 ? "AUTH_RESOURCE_NOT_FOUND" : "AUTH_CONFIGURATION_CONFLICT";
            const allowed = ["AUTH_INPUT_INVALID", "AUTH_PUBLIC_KEY_REQUIRED", "AUTH_PROVIDER_REGISTRATION_UNAVAILABLE", "AUTH_SOURCE_NOT_FOUND",
                "AUTH_SOURCE_AMBIGUOUS", "AUTH_SOURCE_CONFIGURATION_CONFLICT", "AUTH_REALM_CONFIGURATION_CONFLICT", "AUTH_CLIENT_REALM_NOT_FOUND",
                "AUTH_METHOD_UNAVAILABLE", "AUTH_PROBE_REQUIRED", "AUTH_PUBLICATION_NOT_FOUND", "AUTH_PUBLICATION_CONFLICT", "AUTH_PUBLICATION_AMBIGUOUS"];
            const failureCode = allowed.includes(declaredCode) ? declaredCode : fallback;
            if (httpStatus === 400) return { ...safe, kind: "protocol", code: -32602, failureCode, message: failureCode };
            return { ...safe, kind: "business", failureCode, message: failureCode };
        }
        return { ...safe, kind: "internal", code: -32603, httpStatus: 500, failureCode: "MCP_INTERNAL_ERROR", message: "MCP tool execution failed" };
    }

    if (domain === "service") {
        const safe = { ...base, details: undefined };
        const code = declaredCode || leadingCode;
        if (httpStatus === 403) {
            const failureCode = code && SERVICE_FORBIDDEN_CODES.has(code) ? code : "SERVICE_MANAGEMENT_ACCESS_DENIED";
            return { ...safe, kind: "protocol", code: -32003, failureCode, message: failureCode };
        }
        if (httpStatus === 400) {
            const failureCode = code && SERVICE_ALLOWED_CODES.has(code) ? code : "SERVICE_INPUT_INVALID";
            return { ...safe, kind: "protocol", code: -32602, failureCode, message: failureCode };
        }
        if (httpStatus === 404 || httpStatus === 409) {
            const fallback = httpStatus === 404 ? "SERVICE_RESOURCE_NOT_FOUND" : "SERVICE_CONFIGURATION_CONFLICT";
            const failureCode = code && SERVICE_ALLOWED_CODES.has(code) ? code : fallback;
            return { ...safe, kind: "business", failureCode, message: failureCode };
        }
        if (httpStatus === 503 && code && SERVICE_UNAVAILABLE_CODES.has(code)) {
            return { ...safe, kind: "business", failureCode: code, message: code };
        }
        return { ...safe, kind: "internal", code: -32603, httpStatus: 500, failureCode: "MCP_INTERNAL_ERROR", message: "MCP tool execution failed" };
    }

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
