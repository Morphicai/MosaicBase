import { retryAfterSeconds } from "./retry-after";
import { ProviderConnection, RepositoryProviderError, RepositoryProviderKind } from "./contracts";

const MAX_JSON_BYTES = 4 * 1024 * 1024;
export const PAGE_SIZE = 50;
export type JsonRecord = Record<string, unknown>;

export function object(value: unknown): JsonRecord {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new RepositoryProviderError("INVALID_RESPONSE");
    return value as JsonRecord;
}
export function array(value: unknown): unknown[] {
    if (!Array.isArray(value)) throw new RepositoryProviderError("INVALID_RESPONSE");
    return value;
}
export function string(value: unknown): string {
    if (typeof value !== "string") throw new RepositoryProviderError("INVALID_RESPONSE");
    return value;
}
export function bool(value: unknown): boolean {
    if (typeof value !== "boolean") throw new RepositoryProviderError("INVALID_RESPONSE");
    return value;
}
export function id(value: unknown): string {
    if ((typeof value === "string" && /^[1-9][0-9]{0,19}$/.test(value)) ||
        (typeof value === "number" && Number.isSafeInteger(value) && value > 0)) return String(value);
    throw new RepositoryProviderError("INVALID_RESPONSE");
}
export function inputId(value: string): string {
    if (!/^[1-9][0-9]{0,19}$/.test(value)) throw new RepositoryProviderError("INVALID_INPUT");
    return value;
}
export function segment(value: string): string {
    if (!value || value === "." || value === ".." || /[\x00-\x1f\x7f/\\]/.test(value)) throw new RepositoryProviderError("INVALID_INPUT");
    return encodeURIComponent(value);
}
export function fileSegments(path: string): string[] { return path.split("/").map(segment); }
export function inputSha(sha: string): string {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) throw new RepositoryProviderError("INVALID_INPUT");
    return sha;
}
export function responseSha(value: unknown): string {
    const sha = string(value);
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) throw new RepositoryProviderError("INVALID_RESPONSE");
    return sha;
}
export function repositoryName(name: string): string {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,98}$/.test(name) || /(?:\.git|\.|\.\.)$/i.test(name))
        throw new RepositoryProviderError("INVALID_INPUT");
    return name;
}
export function contentBytes(value: unknown, encoding: unknown): Uint8Array {
    const formatted = string(value).replace(/\s/g, "");
    if (encoding !== "base64" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(formatted))
        throw new RepositoryProviderError("INVALID_RESPONSE");
    return Buffer.from(formatted, "base64");
}
export function inputPage(page: number): number {
    if (!Number.isSafeInteger(page) || page < 1 || page >= Number.MAX_SAFE_INTEGER) throw new RepositoryProviderError("INVALID_INPUT");
    return page;
}
export function mapPage<T>(result: { body: unknown; headers: Headers }, page: number, map: (item: unknown) => T) {
    const items = array(result.body).map(map);
    const link = result.headers.get("link");
    const next = result.headers.get("x-next-page");
    const total = result.headers.get("x-total-count");
    const hasNext = next !== null ? Number(next) === page + 1 : link ? /rel="?next\b/i.test(link)
        : total && /^[0-9]+$/.test(total) ? Number(total) > page * PAGE_SIZE : items.length === PAGE_SIZE;
    return { items, nextPage: hasNext ? page + 1 : null };
}

export function canonicalRepositoryBaseUrl(value: string): string {
    let url: URL;
    try { url = new URL(value); } catch { throw new RepositoryProviderError("INVALID_INPUT"); }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash || /[\\\x00-\x1f\x7f]/.test(value))
        throw new RepositoryProviderError("INVALID_INPUT");
    return url.origin + url.pathname.replace(/\/+$/, "");
}

export function repositoryApiRoot(kind: RepositoryProviderKind, baseUrl: string): string {
    const canonical = canonicalRepositoryBaseUrl(baseUrl);
    if (kind === "github") return canonical === "https://github.com" ? "https://api.github.com" : `${canonical}/api/v3`;
    return `${canonical}/api/${kind === "gitea" ? "v1" : "v4"}`;
}

async function readJson(response: Response): Promise<unknown> {
    if (!response.body) return null;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        for (;;) {
            const result = await reader.read();
            if (result.done) break;
            size += result.value.byteLength;
            if (size > MAX_JSON_BYTES) {
                void reader.cancel().catch(() => undefined);
                throw new RepositoryProviderError("INVALID_RESPONSE", response.status);
            }
            chunks.push(result.value);
        }
    } finally {
        reader.releaseLock();
    }
    if (!size) return null;
    try { return JSON.parse(Buffer.concat(chunks, size).toString("utf8")); }
    catch { throw new RepositoryProviderError("INVALID_RESPONSE", response.status); }
}

type RequestOptions = {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    query?: Record<string, string | number | boolean>;
    body?: JsonRecord;
    conflict?: (status: number, body: unknown) => boolean;
};

export class ProviderHttp {
    private readonly root: string;
    private readonly fetch: typeof globalThis.fetch;
    private readonly timeoutMs: number;

    constructor(private readonly kind: RepositoryProviderKind, private readonly connection: ProviderConnection) {
        this.root = repositoryApiRoot(kind, connection.baseUrl);
        this.fetch = connection.fetch ?? globalThis.fetch;
        this.timeoutMs = connection.timeoutMs ?? 10_000;
        if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs <= 0 || this.timeoutMs > 60_000)
            throw new RepositoryProviderError("INVALID_INPUT");
    }

    async call(path: string, options: RequestOptions = {}): Promise<{ body: unknown; headers: Headers }> {
        const url = new URL(this.root + path);
        if (!url.href.startsWith(this.root + "/")) throw new RepositoryProviderError("INVALID_INPUT");
        for (const [key, value] of Object.entries(options.query ?? {})) url.searchParams.set(key, String(value));
        const headers: Record<string, string> = { accept: "application/json" };
        let credential;
        // A supplier verdict reached while acquiring the credential is definitive and must keep its code.
        try { credential = await this.connection.credential(); }
        catch (error) { if (error instanceof RepositoryProviderError) throw error; throw new RepositoryProviderError("AUTHENTICATION_FAILED"); }
        if (!credential) throw new RepositoryProviderError("AUTHENTICATION_FAILED");
        if (credential.kind === "github-app") {
            if (this.kind !== "github") throw new RepositoryProviderError("AUTHENTICATION_FAILED");
            const { createGitHubInstallationToken } = await import("./github-app");
            const token = await createGitHubInstallationToken(this.connection, credential);
            headers.authorization = `Bearer ${token}`;
            headers["x-github-api-version"] = "2022-11-28";
        } else {
            if (!/^[\x21-\x7e]+$/.test(credential.token)) throw new RepositoryProviderError("AUTHENTICATION_FAILED");
            if (credential.kind === "oauth") headers.authorization = `Bearer ${credential.token}`;
            else if (this.kind === "gitea") headers.authorization = `token ${credential.token}`;
            else headers["private-token"] = credential.token;
        }
        if (options.body) headers["content-type"] = "application/json";
        const signal = AbortSignal.timeout(this.timeoutMs);
        try {
            const res = await this.fetch(url, { method: options.method ?? "GET", signal, headers, redirect: "error",
                body: options.body ? JSON.stringify(options.body) : undefined });
            if (res.ok) return { body: res.status === 204 ? null : await readJson(res), headers: res.headers };
            if (res.status === 400 || res.status === 422) {
                if (options.conflict && options.conflict(res.status, await readJson(res).catch(() => null)))
                    throw new RepositoryProviderError("CONFLICT", res.status);
            }
            void res.body?.cancel().catch(() => undefined);
            const status = res.status;
            if (status === 429 || this.kind === "github" && status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")))
                throw new RepositoryProviderError("RATE_LIMITED", status, retryAfterSeconds(res.headers.get("retry-after")) ?? 60);
            throw new RepositoryProviderError(status === 401 ? "AUTHENTICATION_FAILED" : status === 403 ? "FORBIDDEN"
                : status === 404 ? "NOT_ACCESSIBLE" : status === 409 ? "CONFLICT" : status === 429 ? "RATE_LIMITED"
                : status >= 500 || status < 400 ? "REMOTE_UNAVAILABLE" : "REMOTE_REJECTED", status);
        } catch (error) {
            if (error instanceof RepositoryProviderError) throw error;
            throw new RepositoryProviderError("REMOTE_UNAVAILABLE");
        }
    }
}
