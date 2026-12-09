import { createSign } from "node:crypto";
import { ProviderConnection, ProviderNamespace, RepositoryProviderError } from "./contracts";
import { id, inputId, object, repositoryApiRoot, string } from "./transport";

export interface GitHubAppClientOptions {
    baseUrl: string;
    fetch?: typeof globalThis.fetch;
    timeoutMs?: number;
}

export interface GitHubAppManifestCredentials {
    appId: string;
    slug: string;
    clientId: string;
    clientSecret: string;
    privateKey: string;
    webhookSecret: string | null;
}

export interface GitHubAppInstallation {
    id: string;
    appId: string;
    account: ProviderNamespace & { type: string };
    permissions: Record<string, string>;
    suspended: boolean;
}

function appAssertion(appId: string, privateKey: string, now: number): string {
    inputId(appId);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: now - 60, exp: now + 9 * 60, iss: appId })}`;
    try {
        const signature = createSign("RSA-SHA256").update(unsigned).end().sign(privateKey).toString("base64url");
        return `${unsigned}.${signature}`;
    } catch {
        throw new RepositoryProviderError("AUTHENTICATION_FAILED");
    }
}

async function request(options: GitHubAppClientOptions, path: string, init: {
    method?: "GET" | "POST";
    body?: Record<string, unknown>;
    assertion?: string;
} = {}): Promise<unknown> {
    const root = repositoryApiRoot("github", options.baseUrl);
    const headers: Record<string, string> = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
    if (init.assertion) headers.authorization = `Bearer ${init.assertion}`;
    if (init.body) headers["content-type"] = "application/json";
    try {
        const response = await (options.fetch ?? globalThis.fetch)(root + path, {
            method: init.method ?? "GET", headers, redirect: "error", signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
            body: init.body ? JSON.stringify(init.body) : undefined,
        });
        const text = await response.text();
        if (text.length > 1024 * 1024) throw new RepositoryProviderError("INVALID_RESPONSE", response.status);
        let body: unknown = null;
        if (text) {
            try { body = JSON.parse(text); } catch { throw new RepositoryProviderError("INVALID_RESPONSE", response.status); }
        }
        if (!response.ok) {
            const status = response.status;
            throw new RepositoryProviderError(status === 401 ? "AUTHENTICATION_FAILED" : status === 403 ? "FORBIDDEN"
                : status === 404 ? "NOT_ACCESSIBLE" : status === 409 || status === 422 ? "CONFLICT" : status === 429 ? "RATE_LIMITED"
                : status >= 500 || status < 400 ? "REMOTE_UNAVAILABLE" : "REMOTE_REJECTED", status);
        }
        return body;
    } catch (error) {
        if (error instanceof RepositoryProviderError) throw error;
        throw new RepositoryProviderError("REMOTE_UNAVAILABLE");
    }
}

export async function convertGitHubAppManifest(options: GitHubAppClientOptions, code: string): Promise<GitHubAppManifestCredentials> {
    if (!/^[A-Za-z0-9_-]{8,512}$/.test(code)) throw new RepositoryProviderError("INVALID_INPUT");
    const result = object(await request(options, `/app-manifests/${encodeURIComponent(code)}/conversions`, { method: "POST", body: {} }));
    const webhookSecret = result.webhook_secret === null ? null : result.webhook_secret;
    if (webhookSecret !== null && (typeof webhookSecret !== "string" || !webhookSecret)) throw new RepositoryProviderError("INVALID_RESPONSE");
    return { appId: id(result.id), slug: string(result.slug), clientId: string(result.client_id),
        clientSecret: string(result.client_secret), privateKey: string(result.pem), webhookSecret };
}

export async function createGitHubInstallationToken(options: GitHubAppClientOptions, input: {
    appId: string;
    privateKey: string;
    installationId: string;
}, now = Math.floor(Date.now() / 1000)): Promise<string> {
    const installationId = inputId(input.installationId);
    const assertion = appAssertion(input.appId, input.privateKey, now);
    const result = object(await request(options, `/app/installations/${installationId}/access_tokens`, {
        method: "POST", assertion, body: { permissions: { contents: "read", administration: "write", metadata: "read" } },
    }));
    const token = string(result.token);
    if (!/^[\x21-\x7e]+$/.test(token)) throw new RepositoryProviderError("INVALID_RESPONSE");
    return token;
}

export async function inspectGitHubAppInstallation(options: GitHubAppClientOptions, input: {
    appId: string;
    privateKey: string;
    installationId: string;
}): Promise<GitHubAppInstallation> {
    const installationId = inputId(input.installationId);
    const result = object(await request(options, `/app/installations/${installationId}`, {
        assertion: appAssertion(input.appId, input.privateKey, Math.floor(Date.now() / 1000)),
    }));
    const account = object(result.account);
    const permissions = object(result.permissions);
    if (Object.values(permissions).some(value => typeof value !== "string")) throw new RepositoryProviderError("INVALID_RESPONSE");
    if (result.suspended_at !== null && result.suspended_at !== undefined && typeof result.suspended_at !== "string")
        throw new RepositoryProviderError("INVALID_RESPONSE");
    return { id: id(result.id), appId: id(result.app_id),
        account: { id: id(account.id), path: string(account.login), type: string(account.type) },
        permissions: permissions as Record<string, string>, suspended: typeof result.suspended_at === "string" };
}
