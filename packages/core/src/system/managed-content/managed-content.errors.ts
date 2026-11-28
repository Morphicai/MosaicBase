import { ContentFieldErrorCode } from "./managed-content.types";

/**
 * 内容域的错误，框架无关：引擎实验脚本和管理控制器都按 `failureCode` 判定。
 * 控制器把它翻译成 HTTP 响应；`fields` 只用于字段校验失败。
 */
export class ManagedContentError extends Error {
    readonly status: number;
    readonly failureCode: string;
    readonly fields?: Record<string, ContentFieldErrorCode>;
    readonly details?: Record<string, unknown>;

    constructor(status: number, failureCode: string, message: string, extra?: { fields?: Record<string, ContentFieldErrorCode>; details?: Record<string, unknown> }) {
        super(message);
        this.name = "ManagedContentError";
        this.status = status;
        this.failureCode = failureCode;
        if (extra?.fields && Object.keys(extra.fields).length > 0) this.fields = extra.fields;
        if (extra?.details && Object.keys(extra.details).length > 0) this.details = extra.details;
    }
}

export const invalid = (failureCode: string, message: string, details?: Record<string, unknown>): ManagedContentError =>
    new ManagedContentError(400, failureCode, message, { details });

export const missing = (failureCode: string, message: string): ManagedContentError => new ManagedContentError(404, failureCode, message);

/** 看得到资源但动作不足。没有可见性的主体一律用 `missing`。 */
export const forbidden = (message: string): ManagedContentError => new ManagedContentError(403, "CONTENT_FORBIDDEN", message);

/** 资源还在，但当前状态明确不提供服务（如应用已停用）。 */
export const gone = (failureCode: string, message: string): ManagedContentError => new ManagedContentError(410, failureCode, message);

export const conflict = (failureCode: string, message: string, details?: Record<string, unknown>): ManagedContentError =>
    new ManagedContentError(409, failureCode, message, { details });

/** 引擎本身不可用。不能降格成“没有内容”。 */
export const unavailable = (message: string, cause?: unknown): ManagedContentError => new ManagedContentError(503, "CONTENT_ENGINE_UNAVAILABLE", message, { details: { cause: causeText(cause) } });

const causeText = (cause: unknown): string => (cause instanceof Error ? cause.message.slice(0, 300) : String(cause ?? "").slice(0, 300));
