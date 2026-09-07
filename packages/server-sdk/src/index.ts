/**
 * Optimus 平台 token 校验(introspect)的服务端封装。
 * 给"别的团队自己的后端"用:拿到请求里的平台 token,问平台这是谁、有什么权限。
 * JWT 密钥不出平台边界,这个 SDK 只是 POST /api/auth/introspect 的薄壳,
 * 无第三方依赖(Node 18+ 原生 fetch)。唯一的依赖是 `@optimus/permission`
 * ——权限判定必须与平台守卫**同一份实现**,各写一遍必然漂移;它同样零依赖、
 * 同样独立发布,所以不会把框架或平台内部结构带给接入方。
 *
 * 刻意不做框架集成(Nest guard/express 中间件)——那是消费方三行代码的事,
 * 做了反而绑定框架版本。
 */
import { createHmac, hkdfSync } from "node:crypto";
import { matches } from "@optimus/permission";

/**
 * HKDF 参数。与 optimus-api 的 `ServiceTokenService` 里同名常量必须逐字节一致。
 * 两边各实现一份是有意的：本包保持零运行时依赖，供外部团队独立安装，不能反过来
 * 依赖平台包。一致性靠双方测试里的共享测试向量锚定（见 __tests__/index.test.ts）。
 * 改动这些值会让所有已签发的 service token 失效，且必须两个包同步改。
 */
export const SERVICE_KEY_HKDF_SALT = "optimus-service-token-v1";
export const SERVICE_KEY_HKDF_LENGTH = 32;

export type TokenType = "admin" | "client" | "service";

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
    /** 仅 service token 有 */
    service?: ServiceIdentity;
}

export interface OptimusServerSdkOptions {
    /** 平台 API 地址,如 http://optimus-api:8084/api */
    baseUrl: string;
    /** 缓存 TTL(ms)。introspect 结果按 token 缓存,默认 60s;0 关缓存 */
    cacheTtlMs?: number;
    /** 请求超时(ms),默认 5s */
    timeoutMs?: number;
    /**
     * 服务身份**主密钥**。未传时读取 process.env.SERVICE_TOKEN_SECRET。
     * 实际签名用的是由它按 serviceKey 派生出的专属密钥，主密钥本身不直接签任何 token。
     */
    serviceTokenSecret?: string;
    /** 服务身份令牌有效期，默认读取 SERVICE_TOKEN_EXPIRES_IN 或使用 5m */
    serviceTokenExpiresIn?: string | number;
}

interface CacheEntry {
    result: IntrospectResult;
    expiresAt: number;
}

export class OptimusServerSdk {
    private readonly baseUrl: string;
    private readonly cacheTtlMs: number;
    private readonly timeoutMs: number;
    private readonly serviceTokenSecret?: string;
    private readonly serviceTokenExpiresIn: string | number;
    private readonly cache = new Map<string, CacheEntry>();

    constructor(options: OptimusServerSdkOptions) {
        this.baseUrl = options.baseUrl.replace(/\/$/, "");
        this.cacheTtlMs = options.cacheTtlMs ?? 60_000;
        this.timeoutMs = options.timeoutMs ?? 5_000;
        this.serviceTokenSecret = options.serviceTokenSecret || process.env.SERVICE_TOKEN_SECRET;
        this.serviceTokenExpiresIn = options.serviceTokenExpiresIn || process.env.SERVICE_TOKEN_EXPIRES_IN || "5m";
    }

    /**
     * 校验 token。网络失败抛错(调用方决定降级策略);token 无效不抛,
     * 返回 { active: false }——"验证过了、是假的"和"没验证成"是两回事
     */
    async introspect(token: string, type: TokenType = "admin"): Promise<IntrospectResult> {
        const key = `${type}:${token}`;
        const now = Date.now();
        const hit = this.cache.get(key);
        if (hit && hit.expiresAt > now) return hit.result;

        const res = await fetch(`${this.baseUrl}/auth/introspect`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token, type }),
            signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!res.ok) throw new Error(`introspect HTTP ${res.status}`);
        const body = (await res.json()) as { code: number; msg?: string; data?: IntrospectResult };
        if (body.code !== 200 || !body.data) throw new Error(body.msg || "introspect 响应异常");

        const result = body.data;
        if (this.cacheTtlMs > 0) {
            this.cache.set(key, { result, expiresAt: now + this.cacheTtlMs });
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
     * `@optimus/permission`,与平台守卫同一份实现,因此后缀通配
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
    getServiceToken(serviceKey: string): string {
        if (!/^[a-z][a-z0-9-]{0,49}$/.test(serviceKey)) {
            throw new Error("serviceKey must be a lowercase slug up to 50 characters");
        }
        if (!this.serviceTokenSecret) {
            throw new Error("SERVICE_TOKEN_SECRET is required to issue a service token");
        }

        const issuedAt = Math.floor(Date.now() / 1000);
        const expiresAt = issuedAt + parseDurationSeconds(this.serviceTokenExpiresIn);
        const header = encodeBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
        const payload = encodeBase64Url(JSON.stringify({ sub: serviceKey, type: "service", iat: issuedAt, exp: expiresAt }));
        const unsigned = `${header}.${payload}`;
        const secret = deriveServiceSecret(this.serviceTokenSecret, serviceKey);
        const signature = createHmac("sha256", secret).update(unsigned).digest("base64url");
        return `${unsigned}.${signature}`;
    }

    /** 校验服务身份。网络失败抛错，token 无效则返回 active:false。 */
    async verifyServiceToken(token: string): Promise<IntrospectResult> {
        const result = await this.introspect(token, "service");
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
