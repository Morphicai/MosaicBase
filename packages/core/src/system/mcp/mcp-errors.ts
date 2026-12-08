export type McpFailureKind = "protocol" | "business" | "internal";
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

/** Single error normalization used by MCP responses and the audit trail. */
export function normalizeMcpFailure(error: any): McpFailure {
    const rawResponse = typeof error?.getResponse === "function" ? error.getResponse() : undefined;
    const response = rawResponse && typeof rawResponse === "object" ? rawResponse : typeof rawResponse === "string" && /^[A-Z][A-Z0-9_]+$/.test(rawResponse) ? { code: rawResponse } : {};
    const httpStatus = Number(error?.status || error?.getStatus?.() || response.statusCode || 500);
    const declaredCode = error?.failureCode || response.failureCode || response.data?.failureCode || (typeof response.code === "string" && /^[A-Z][A-Z0-9_]+$/.test(response.code) ? response.code : undefined) || (typeof response.message === "string" && /^[A-Z][A-Z0-9_]+$/.test(response.message) ? response.message : undefined);
    const message = error?.message === "insufficient_scope" || error?.message === "tool_not_found" ? error.message : error?.message || "MCP tool execution failed";
    const base = { httpStatus, message, details: failureDetails(error, response) };
    if (message === "insufficient_scope") return { ...base, kind: "protocol", code: -32003, failureCode: "INSUFFICIENT_SCOPE", httpStatus: 403 };
    if (message === "tool_not_found") return { ...base, kind: "protocol", code: -32602, failureCode: "MCP_TOOL_NOT_FOUND", httpStatus: 404 };
    if (message === "invalid_token") return { ...base, kind: "protocol", code: -32000, failureCode: "invalid_token", httpStatus: 401 };
    if (httpStatus === 403) return { ...base, kind: "protocol", code: -32003, failureCode: "CONTENT_ACCESS_DENIED", httpStatus: 403 };
    if (httpStatus === 400) return { ...base, kind: "protocol", code: -32602, failureCode: declaredCode || "CONTENT_INPUT_INVALID", httpStatus: 400 };
    if (declaredCode && httpStatus < 500) return { ...base, kind: "business", failureCode: declaredCode };
    if (declaredCode === "CONTENT_ENGINE_UNAVAILABLE") return { ...base, kind: "business", failureCode: declaredCode };
    return { ...base, kind: "internal", code: -32603, failureCode: "MCP_INTERNAL_ERROR", httpStatus: 500, message: "MCP tool execution failed", details: undefined };
}
