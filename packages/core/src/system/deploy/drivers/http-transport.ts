import { retryAfterSeconds } from "@mosaic-base/repository-provider";

/**
 * 供应商 HTTP 传输抽象:Driver 与真实网络解耦,测试注入内存实现,
 * 一致性套件即可对真实 Driver 全量跑契约用例(真实实例验证另行进行)。
 */

export interface SupplierHttpRequest {
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
    /** 相对 baseUrl 的路径(含 query)。 */
    path: string;
    /** Bearer token(密钥管理解析后的明文,仅在传输层使用)。 */
    token: string;
    body?: unknown;
}

export interface SupplierHttpResponse {
    status: number;
    retryAfter?: number;
    body: unknown;
}

export type HttpTransport = (baseUrl: string, req: SupplierHttpRequest) => Promise<SupplierHttpResponse>;

/** 默认传输:全局 fetch,网络错误原样抛出(由 Driver 映射为 UNREACHABLE)。 */
export const fetchTransport: HttpTransport = (baseUrl, req) => supplierFetch(fetch, baseUrl, req);

export async function supplierFetch(fetcher: typeof globalThis.fetch, baseUrl: string, req: SupplierHttpRequest): Promise<SupplierHttpResponse> {
    const response = await fetcher(`${baseUrl.replace(/\/$/, "")}${req.path}`, {
        method: req.method,
        // Bound health checks even if a supplier accepts TCP and never responds.
        ...(req.method === "GET" ? { signal: AbortSignal.timeout(15_000) } : {}),
        headers: {
            "Authorization": `Bearer ${req.token}`,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        body: req.body === undefined ? undefined : JSON.stringify(req.body),
    });
    if (response.status === 429) {
        void response.body?.cancel().catch(() => undefined);
        return { status: 429, retryAfter: retryAfterSeconds(response.headers.get("retry-after")) ?? 60, body: null };
    }
    let body: unknown = null;
    const text = await response.text();
    if (text.length > 0) {
        try {
            body = JSON.parse(text);
        } catch {
            body = text;
        }
    }
    return { status: response.status, body };
}
