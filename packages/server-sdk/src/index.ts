/**
 * Mosaic 平台 token 校验(introspect)的服务端封装。
 * 给"别的团队自己的后端"用:拿到请求里的平台 token,问平台这是谁、有什么权限。
 * JWT 密钥不出平台边界,这个 SDK 只是 POST /api/auth/introspect 的薄壳,
 * 无第三方依赖(Node 18+ 原生 fetch)。唯一的依赖是 `@mosaic-base/permission`
 * ——权限判定必须与平台守卫**同一份实现**,各写一遍必然漂移;它同样零依赖、
 * 同样独立发布,所以不会把框架或平台内部结构带给接入方。
 *
 * 刻意不做框架集成(Nest guard/express 中间件)——那是消费方三行代码的事,
 * 做了反而绑定框架版本。
 */
import { createHmac, hkdfSync, randomUUID, timingSafeEqual } from "node:crypto";
import { matches } from "@mosaic-base/permission";
import { createDirectMessagingClient, type MessageResult, type SendEmailInput, type SendSmsInput } from "./messaging";

export type { MessageResult, SendEmailInput, SendSmsInput } from "./messaging";

/**
 * HKDF 参数。与 mosaic-core 的 `ServiceTokenService` 里同名常量必须逐字节一致。
 * 两边各实现一份是有意的：本包保持零运行时依赖，供外部团队独立安装，不能反过来
 * 依赖平台包。一致性靠双方测试里的共享测试向量锚定（见 __tests__/index.test.ts）。
 * 改动这些值会让所有已签发的 service token 失效，且必须两个包同步改。
 */
export const SERVICE_KEY_HKDF_SALT = "mosaic-service-token-v1";
export const SERVICE_KEY_HKDF_LENGTH = 32;

export type TokenType = "admin" | "client" | "service";
export type GatewayPlane = "page" | "publicApi" | "admin" | "internal";

export interface GatewayContext {
    plane: GatewayPlane;
    scope: string;
    audience: string;
    requestId: string;
    issuedAt: number;
    site?: SiteRequestContext;
}

export interface SiteRequestContext {
    clientId: string; origin: string; prefix: string; realmKey: string; applicationKey: string;
    appKey: string; resourceKey?: string; resourceKeys?: string[];
    version: number; method?: string; path?: string; ref?: string;
    allow?: string[];
    checkoutKinds?: ("product" | "draft" | "order")[];
    checkoutDelegation?: { operations: string[]; resourceKeys?: string[] };
}

/** 校验 Gateway 注入的入口上下文。客户端可伪造 Header，但不能伪造签名。 */
export function verifyGatewayContext(
    headers: { context?: string; signature?: string },
    secret: string | undefined,
    expected?: { plane?: GatewayPlane; audience?: string },
): GatewayContext | null {
    if (!secret || !headers.context || !headers.signature) return null;
    const actual = createHmac("sha256", secret).update(headers.context).digest("base64url");
    const a = Buffer.from(actual);
    const b = Buffer.from(headers.signature);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
        const context = JSON.parse(Buffer.from(headers.context, "base64url").toString("utf8")) as GatewayContext;
        if (!context || !["page", "publicApi", "admin", "internal"].includes(context.plane)) return null;
        if (!/^[a-z][a-z0-9-]{0,49}$/.test(context.scope)) return null;
        if (!/^[a-z][a-z0-9-]{0,49}$/.test(context.audience)) return null;
        if (!/^[A-Za-z0-9._:-]{1,128}$/.test(context.requestId)) return null;
        if (!Number.isInteger(context.issuedAt) || Math.abs(Math.floor(Date.now() / 1000) - context.issuedAt) > 300) return null;
        if (expected?.plane && context.plane !== expected.plane) return null;
        if (expected?.audience && context.audience !== expected.audience) return null;
        return context;
    } catch {
        return null;
    }
}

/** 代码提供方的可信程度，与业务重要性无关 */
export type ServiceTrustLevel = "first-party" | "second-party" | "third-party";

export interface ServiceIdentity {
    key: string;
    name: string;
    trustLevel?: ServiceTrustLevel;
    /** 已授予的能力，形如 "user-profile:read-basic" */
    grants?: string[];
}

/**
 * 由主密钥与 serviceKey 派生该服务的签名密钥。
 * 单向：持有派生结果既反推不出主密钥，也导不出别的服务的密钥。
 */
export function deriveServiceSecret(masterSecret: string, serviceKey: string): string {
    const derived = hkdfSync(
        "sha256",
        Buffer.from(masterSecret, "utf8"),
        Buffer.from(SERVICE_KEY_HKDF_SALT, "utf8"),
        Buffer.from(serviceKey, "utf8"),
        SERVICE_KEY_HKDF_LENGTH,
    );
    return Buffer.from(derived).toString("hex");
}

export interface IntrospectResult {
    active: boolean;
    type?: TokenType;
    user?: Record<string, unknown>;
    /** 仅 admin token 有;超管为 ["*"] */
    perms?: string[];
    /** Short-lived delegated admin identity, confined to this target service and scope. */
    embed?: { ownerKey: string; serviceKey: string; scope: string; trustLevel?: ServiceTrustLevel };
    /** Authoritative token expiry, Unix seconds. */
    expiresAt?: number;
    /** 仅 service token 有 */
    service?: ServiceIdentity;
}

export interface ClientSessionIdentity {
    realmKey: string;
    userId: string;
}

export interface MosaicServerSdkOptions {
    /** 平台 API 地址,如 http://mosaic-core:8084/api */
    baseUrl: string;
    /** 缓存 TTL(ms)。introspect 结果按 token 缓存,默认 60s;0 关缓存 */
    cacheTtlMs?: number;
    /** 请求超时（ms），消息接口默认 12s，其他接口默认 5s。 */
    timeoutMs?: number;
    /** 当前部署实例的平台服务身份，只能代表自身，不能由 getServiceToken 调用方传入。 */
    serviceKey?: string;
    /**
     * 服务身份**主密钥**。未传时读取 process.env.SERVICE_TOKEN_SECRET。
     * 实际签名用的是由它按 serviceKey 派生出的专属密钥，主密钥本身不直接签任何 token。
     */
    serviceTokenSecret?: string;
    /** 当前服务的专属派生密钥。生产部署优先使用它，不向业务服务下发平台主密钥。 */
    serviceIdentitySecret?: string;
    /** 服务身份令牌有效期，默认读取 SERVICE_TOKEN_EXPIRES_IN 或使用 5m */
    serviceTokenExpiresIn?: string | number;
}

export interface ServiceClientOptions {
    /** Gateway origin，不接受业务服务 host/port。 */
    gatewayUrl: string;
    sdk: MosaicServerSdk;
    timeoutMs?: number;
}

export interface ServiceCallOptions extends Omit<RequestInit, "body"> {
    /** 目标服务 key，仅用于 audience，不会改变当前 SDK 的 sub。 */
    targetServiceKey: string;
    scope: string;
    path: string;
    query?: Readonly<Record<string, string>>;
    body?: unknown;
    requestId?: string;
    traceparent?: string;
    idempotencyKey?: string;
    maxRetries?: number;
}

export interface ServiceCallResult<T = unknown> {
    status: number;
    ok: boolean;
    data: T | null;
    requestId: string;
    response: Response;
}

export type SendMessageInput = Readonly<{
    sceneKey: string;
    recipient: string;
    variables: Readonly<Record<string, string>>;
    locale?: string;
    idempotencyKey: string;
}>;

export class ServiceClientError extends Error {
    constructor(
        message: string,
        public readonly status: number,
        public readonly requestId: string,
        public readonly code?: string,
    ) {
        super(message);
        this.name = "ServiceClientError";
    }
}

interface CacheEntry {
    result: IntrospectResult;
    expiresAt: number;
}

export class MosaicServerSdk {
    private readonly baseUrl: string;
    private readonly cacheTtlMs: number;
    private readonly timeoutMs: number;
    private readonly messageTimeoutMs: number;
    private readonly serviceKey?: string;
    private readonly serviceTokenSecret?: string;
    private readonly serviceIdentitySecret?: string;
    private readonly serviceTokenExpiresIn: string | number;
    private readonly cache = new Map<string, CacheEntry>();
    private readonly messaging = createDirectMessagingClient((channel, input) => this.messageRequest(`/direct/${channel}`, input));

    constructor(options: MosaicServerSdkOptions) {
        this.baseUrl = options.baseUrl.replace(/\/$/, "");
        this.cacheTtlMs = options.cacheTtlMs ?? 60_000;
        this.timeoutMs = options.timeoutMs ?? 5_000;
        this.messageTimeoutMs = options.timeoutMs ?? 12_000;
        this.serviceKey = options.serviceKey || process.env.MOSAIC_SERVICE_KEY || process.env.SERVICE_KEY;
        this.serviceTokenSecret = options.serviceTokenSecret || process.env.SERVICE_TOKEN_SECRET;
        this.serviceIdentitySecret = options.serviceIdentitySecret || process.env.SERVICE_IDENTITY_SECRET;
        this.serviceTokenExpiresIn = options.serviceTokenExpiresIn || process.env.SERVICE_TOKEN_EXPIRES_IN || "5m";
    }

    sendMessage(input: SendMessageInput): Promise<MessageResult> {
        return this.messageRequest("/messages", input);
    }

    sendEmail(input: SendEmailInput): Promise<MessageResult> {
        return this.messaging.sendEmail(input);
    }

    sendSms(input: SendSmsInput): Promise<MessageResult> {
        return this.messaging.sendSms(input);
    }

    getMessage(messageId: string): Promise<MessageResult> {
        if (!/^[a-f0-9-]{36}$/.test(messageId)) throw new Error("Invalid Mosaic message ID");
        return this.messageRequest(`/messages/${messageId}`);
    }

    private async messageRequest(path: string, body?: SendMessageInput | SendEmailInput | SendSmsInput): Promise<MessageResult> {
        const audience = "mosaic-internal";
        const response = await fetch(`${this.baseUrl}/manage/messaging/self${path}`, {
            method: body ? "POST" : "GET", redirect: "error",
            headers: { Authorization: `Bearer ${this.getServiceToken(audience)}`, "x-mosaic-audience": audience,
                ...(body ? { "Content-Type": "application/json" } : {}) },
            signal: AbortSignal.timeout(this.messageTimeoutMs), ...(body ? { body: JSON.stringify(body) } : {}),
        });
        const result = await response.json().catch(() => null) as { code?: number | string; msg?: string; data?: MessageResult } | null;
        if (!response.ok || result?.code !== 200 || !result.data) {
            const code = typeof result?.msg === "string" && /^[A-Z][A-Z0-9_]{2,100}$/.test(result.msg) ? result.msg : undefined;
            throw new ServiceClientError("Messaging request failed", response.status, response.headers.get("x-request-id") ?? "", code);
        }
        return result.data;
    }

    /** The service authorizes a read; all hosts select from the same global revision. */
    async getRegistrySnapshot<T>(credential?: string, options?: { format: 3 }): Promise<T> {
        const path = options?.format === 3 ? "/internal/mf/registry?format=3" : "/internal/mf/registry";
        const requestOptions = {
            headers: { Authorization: `Bearer ${this.getServiceToken('mosaic-internal')}`, 'x-mosaic-audience': 'mosaic-internal',
                ...(credential ? { 'x-mosaic-mf-credential': credential } : {}) },
            cache: 'no-store' as const, signal: AbortSignal.timeout(this.timeoutMs),
        };
        const response = await fetch(this.baseUrl + path, requestOptions);
        const body = await response.json().catch(() => null) as { code?: number; data?: T } | null;
        if (!response.ok || body?.code !== 200 || !body.data) throw Object.assign(new Error('Shell bootstrap request rejected'), { status: response.status });
        return body.data;
    }

    /** Consume a short-lived, request-specific reference. Never cache the result. */
    async getSiteSession(site: SiteRequestContext, method: string, path: string) {
        if (!site.ref || site.method !== method || site.path !== path || !this.serviceKey) return null;
        const response = await fetch(this.baseUrl + "/auth/internal-site-session", {
            method: "POST", redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
            headers: { Authorization: "Bearer " + this.getServiceToken("mosaic-internal"),
                "x-mosaic-audience": "mosaic-internal", "Content-Type": "application/json" },
            body: JSON.stringify({ ref: site.ref, method, path }),
        });
        if (response.status === 401 || response.status === 403) return null;
        if (!response.ok) throw new Error("Site verification unavailable");
        const result = await response.json() as { code: number; data?: ClientSessionIdentity & { appKey: string; origin: string } };
        const user = result.data;
        return result.code === 200 && user?.origin === site.origin && user?.appKey === site.appKey &&
            user?.realmKey === site.realmKey && typeof user?.userId === "string" && user.userId
            ? { userId: user.userId, realmKey: user.realmKey } : null;
    }

    /** Resolve the Realm and buyer from a platform access cookie. */
    async getClientSession(accessToken: string): Promise<ClientSessionIdentity | null> {
        const response = await fetch(`${this.baseUrl}/auth/session`, {
            headers: { Cookie: `clientAccessToken=${encodeURIComponent(accessToken)}` },
            redirect: "error",
            signal: AbortSignal.timeout(this.timeoutMs),
        });
        const body = await response.json() as {
            code?: number;
            data?: { authenticated?: boolean; realmKey?: unknown; user?: { userId?: unknown } };
        };
        if (!response.ok || body.code !== 200) throw new Error("Client session unavailable");
        const session = body.data;
        if (!session?.authenticated || typeof session.realmKey !== "string" || !session.realmKey ||
            typeof session.user?.userId !== "string" || !session.user.userId) return null;
        return { realmKey: session.realmKey, userId: session.user.userId };
    }

    /** Network failures throw; an invalid identity returns active:false. */
    async introspect(token: string, type: TokenType = "admin", audience?: string): Promise<IntrospectResult> {
        if (type === "admin" && audience === undefined) audience = this.serviceKey;
        const key = `${type}:${audience || ""}:${token}`;
        const now = Date.now();
        const hit = this.cache.get(key);
        if (hit && hit.expiresAt > now) return hit.result;

        const serviceToken = this.serviceKey ? this.getServiceToken("mosaic-internal") : undefined;
        const res = await fetch(`${this.baseUrl}${serviceToken ? "/auth/internal-introspect" : "/auth/introspect"}`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(serviceToken ? {
                    Authorization: `Bearer ${serviceToken}`,
                    "x-mosaic-audience": "mosaic-internal",
                } : {}),
            },
            body: JSON.stringify({ token, type, ...(audience ? { audience } : {}) }),
            signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!res.ok) throw new Error(`introspect HTTP ${res.status}`);
        const body = (await res.json()) as { code: number; msg?: string; data?: IntrospectResult };
        if (body.code !== 200 || !body.data) throw new Error(body.msg || "introspect 响应异常");

        const result = body.data;
        if (this.cacheTtlMs > 0) {
            const tokenExpiry = typeof result.expiresAt === "number" ? result.expiresAt * 1000 : Infinity;
            this.cache.set(key, { result, expiresAt: Math.min(now + this.cacheTtlMs, tokenExpiry) });
            // 顺手清过期项,别让 map 无界涨
            if (this.cache.size > 10_000) {
                for (const [k, v] of this.cache) if (v.expiresAt <= now) this.cache.delete(k);
            }
        }
        return result;
    }

    /**
     * 便捷判断:active 且持有覆盖 `perm` 的权限码。
     *
     * `perm` 传**具体的三段码**(`namespace:resource:action`);判定走
     * `@mosaic-base/permission`,与平台守卫同一份实现,因此后缀通配
     * (`platform:content:*`、超管的 `*`)都能正确命中。
     *
     * 这里曾经是 `perms.includes(perm)`。三段码之后用户持有的多半是通配码,
     * 字符串相等永远比不中——接入方会看到"明明授权了却 false",而且
     * 排查方向完全指错(会去怀疑 introspect、怀疑缓存,不会怀疑这一行)。
     */
    async hasPerm(token: string, perm: string): Promise<boolean> {
        const r = await this.introspect(token, "admin");
        if (!r.active || !Array.isArray(r.perms)) return false;
        return r.perms.some((held) => matches(held, perm));
    }

    /**
     * 用本服务的**派生密钥**本地签发短期 service token。
     * token 本身不带 Bearer 前缀，调用 HTTP 时再按协议放入 Authorization header。
     *
     * 本地签发是有意的：服务不需要为启动认证再依赖平台可用性；平台自省仍会反查服务
     * 目录的 enabled 状态，因此下线服务后旧 token 立即失效。
     *
     * 只能签发自己：即便传入别人的 serviceKey，签名用的也是那个 key 的派生密钥，
     * 而本进程持有的主密钥若只是自己那一份派生结果，根本算不出别人的密钥。
     */
    getServiceToken(audience = "mosaic-internal"): string {
        if (!this.serviceKey || !/^[a-z][a-z0-9-]{0,49}$/.test(this.serviceKey)) {
            throw new Error("MOSAIC_SERVICE_KEY must identify the current service");
        }
        if (!/^[a-z][a-z0-9-]{0,49}$/.test(audience)) {
            throw new Error("audience must be a lowercase service slug");
        }
        const signingSecret = this.serviceIdentitySecret ||
            (this.serviceTokenSecret ? deriveServiceSecret(this.serviceTokenSecret, this.serviceKey) : undefined);
        if (!signingSecret) {
            throw new Error("SERVICE_IDENTITY_SECRET is required to issue a service token");
        }

        const issuedAt = Math.floor(Date.now() / 1000);
        const expiresAt = issuedAt + parseDurationSeconds(this.serviceTokenExpiresIn);
        const header = encodeBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
        const payload = encodeBase64Url(JSON.stringify({
            iss: "mosaic",
            sub: this.serviceKey,
            aud: audience,
            type: "service",
            iat: issuedAt,
            exp: expiresAt,
            jti: randomUUID(),
        }));
        const unsigned = `${header}.${payload}`;
        const signature = createHmac("sha256", signingSecret).update(unsigned).digest("base64url");
        return `${unsigned}.${signature}`;
    }

    /** 校验服务身份。网络失败抛错，token 无效则返回 active:false。 */
    async verifyServiceToken(token: string, audience?: string): Promise<IntrospectResult> {
        const result = await this.introspect(token, "service", audience);
        if (!result.active || result.type !== "service" || !result.service) {
            return { active: false, type: "service" };
        }
        return result;
    }

    /**
     * 便捷判断：该 service token 是否被授予某项能力。
     *
     * grants 是**服务的**授权，与用户权限码是平行且独立的两套——服务的能力不能通过
     * 转发一个高权限用户的 token 获得。要判断"这个人能不能做"，用 hasPerm。
     */
    async hasGrant(token: string, grant: string): Promise<boolean> {
        const r = await this.verifyServiceToken(token);
        const grants = r.service?.grants;
        return Array.isArray(grants) && grants.includes(grant);
    }

    /** 测试/长驻进程用:清空缓存 */
    clearCache(): void {
        this.cache.clear();
    }
}

/**
 * 服务间调用客户端：唯一允许的地址形态是 Gateway 的 `/internal/{scope}/*`。
 * 它不会暴露 host/port 发现能力，调用方只能声明目标 scope/route，target 由 Gateway
 * 服务目录裁决。重试只对显式提供幂等键的写请求开放。
 */
export class MosaicServiceClient {
    private readonly gatewayUrl: string;
    private readonly sdk: MosaicServerSdk;
    private readonly timeoutMs: number;

    constructor(options: ServiceClientOptions) {
        this.gatewayUrl = options.gatewayUrl.replace(/\/api\/?$/, "").replace(/\/$/, "");
        this.sdk = options.sdk;
        this.timeoutMs = options.timeoutMs ?? 5_000;
    }

    async call<T = unknown>(options: ServiceCallOptions): Promise<ServiceCallResult<T>> {
        if (!/^[a-z][a-z0-9-]{0,49}$/.test(options.scope)) throw new Error("scope must be a lowercase slug");
        if (!/^[a-z][a-z0-9-]{0,49}$/.test(options.targetServiceKey)) throw new Error("targetServiceKey must be a lowercase slug");
        if (!/^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$/.test(options.path) || options.path.includes("..")) {
            throw new Error("path must be a safe local absolute path");
        }
        const method = (options.method || "GET").toUpperCase();
        const write = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
        const maxRetries = options.maxRetries ?? 0;
        if (write && maxRetries > 0 && !options.idempotencyKey) {
            throw new Error("idempotencyKey is required before retrying a write request");
        }
        const requestId = options.requestId || randomUUID();
        const traceparent = options.traceparent || makeTraceparent();
        const headers = new Headers(options.headers);
        headers.set("Authorization", `Bearer ${this.sdk.getServiceToken(options.targetServiceKey)}`);
        headers.set("X-Request-Id", requestId);
        headers.set("traceparent", traceparent);
        headers.set("X-Mosaic-Service-Call", "1");
        if (options.idempotencyKey) headers.set("Idempotency-Key", options.idempotencyKey);
        if (options.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

        const { query, ...requestOptions } = options;
        const url = new URL(`${this.gatewayUrl}/internal/${options.scope}${options.path}`);
        if (query) url.search = new URLSearchParams(query).toString();
        let attempt = 0;
        while (true) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), this.timeoutMs);
            try {
                const response = await fetch(url, {
                    ...requestOptions,
                    method,
                    headers,
                    body: options.body === undefined ? undefined : JSON.stringify(options.body),
                    signal: controller.signal,
                });
                const text = await response.text();
                let data: T | null = null;
                if (text) {
                    try { data = JSON.parse(text) as T; } catch { data = null; }
                }
                if (!response.ok) {
                    const body = data as any;
                    const error = new ServiceClientError(
                        body?.msg || body?.message || "service call failed",
                        response.status,
                        requestId,
                        body?.code,
                    );
                    if (attempt < maxRetries && isRetryable(response.status)) {
                        attempt += 1;
                        continue;
                    }
                    throw error;
                }
                return { status: response.status, ok: true, data, requestId, response };
            } catch (error) {
                if (attempt < maxRetries && options.idempotencyKey && isRetryableError(error)) {
                    attempt += 1;
                    continue;
                }
                if (error instanceof ServiceClientError) throw error;
                throw new ServiceClientError("service call unavailable", 502, requestId);
            } finally {
                clearTimeout(timer);
            }
        }
    }
}

function isRetryable(status: number): boolean {
    return status === 408 || status === 425 || status === 429 || status >= 500;
}

function isRetryableError(error: unknown): boolean {
    return error instanceof TypeError || (error as any)?.name === "AbortError";
}

function makeTraceparent(): string {
    const traceId = randomUUID().replace(/-/g, "").padEnd(32, "0").slice(0, 32);
    const spanId = randomUUID().replace(/-/g, "").slice(0, 16);
    return `00-${traceId}-${spanId}-01`;
}

function encodeBase64Url(value: string): string {
    return Buffer.from(value, "utf8").toString("base64url");
}

function parseDurationSeconds(value: string | number): number {
    if (typeof value === "number") {
        if (!Number.isFinite(value) || value <= 0) throw new Error("serviceTokenExpiresIn must be positive");
        return Math.floor(value);
    }
    const match = /^(\d+)(s|m|h|d)$/.exec(value.trim());
    if (!match) throw new Error("serviceTokenExpiresIn must use a duration such as 5m, 1h, or 1d");
    const amount = Number(match[1]);
    const unitSeconds = { s: 1, m: 60, h: 3600, d: 86400 }[match[2] as "s" | "m" | "h" | "d"];
    return amount * unitSeconds;
}
