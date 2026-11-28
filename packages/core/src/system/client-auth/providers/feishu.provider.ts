import { randomBytes } from "crypto";
import axios from "axios";
import { BadRequestException, Logger, ServiceUnavailableException } from "@nestjs/common";
import {
    AuthProviderBeginResult,
    AuthProviderConnection,
    AuthProviderDriver,
    AuthProviderInput,
    AuthProviderTransaction,
    VerifiedExternalIdentity,
} from "@mosaic-base/auth-provider-contract";
import { validateReviewedIdentityEvidence } from "./reviewed-identity-evidence";

const FEISHU_OPEN_ORIGIN = "https://open.feishu.cn";
const logger = new Logger("FeishuWebProvider");

/** 邮箱证明三件套:reviewed-identity-evidence.ts 的飞书分支按同一组值准入,改这里必须同步改那里。 */
const FEISHU_EMAIL_PROOF = { source: "feishu-tenant-email", method: "feishu-userinfo", evidenceRef: "feishu-userinfo-email" } as const;

interface FeishuConnectionConfig {
    appId: string;
    redirectUri?: string;
    /** Which userinfo field becomes the stable subject; default union_id (design D4, real-tenant default 待联调确认). */
    subject?: "union_id" | "open_id";
    /** Only test/dev localhost overrides are allowed; production always uses Feishu's origin. */
    apiBaseUrl?: string;
}

interface FeishuEnvelope {
    code?: number;
    app_access_token?: string;
    access_token?: string;
    open_id?: string;
    union_id?: string;
    name?: string;
    /** 需应用开通 contact:user.email:readonly;未开通时字段缺省,接口不报错。 */
    email?: string;
    enterprise_email?: string;
    /** v1 authen 接口(access_token/user_info)把业务字段包在 data 里;auth/v3 平铺。 */
    data?: FeishuEnvelope;
}

/** Feishu web login: OAuth2-style authorization code with Feishu's own token + userinfo endpoints (not OIDC). */
export class FeishuWebProvider implements AuthProviderDriver {
    readonly driverKey = "feishu-web";

    /** 证据能力准入(运行期闸口):本 Driver 只被准入产出租户通讯录邮箱证明(feishu-tenant-email)。 */
    identityEvidenceSources(_connection: AuthProviderConnection) { return { email: ["feishu-tenant-email"] }; }
    validateIdentityEvidence(connection: AuthProviderConnection, _transaction: AuthProviderTransaction, identity: VerifiedExternalIdentity) {
        validateReviewedIdentityEvidence(connection, identity);
    }

    async begin(connection: AuthProviderConnection, _transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult> {
        const config = readConfig(connection, true);
        const state = randomBytes(32).toString("base64url");
        const url = new URL("/open-apis/authen/v1/index", FEISHU_OPEN_ORIGIN);
        url.search = new URLSearchParams({
            app_id: config.appId,
            redirect_uri: config.redirectUri!,
            state,
        }).toString();
        return { mode: "redirect", authorizationUrl: url.toString(), transactionContext: { state } };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        assertTransaction(transaction);
        // State 绑定发起浏览器的登录流(防 OAuth 登录 CSRF,与 GenericOidcProvider 同构);
        // fail-closed:begin 一定写入 context.state,缺失或不匹配一律拒绝完成。
        const expectedState = transaction.context.state;
        if (!isNonEmptyString(expectedState) || input.state !== expectedState) throw new BadRequestException({ code: "invalid_state", message: "Feishu state is invalid" });
        const code = requiredString(input.code, "Feishu authorization code");
        const config = readConfig(connection, true);
        const appToken = await requestAppAccessToken(config, requiredSecret(connection));
        const userToken = await requestUserAccessToken(config, appToken, code);
        const userinfo = await requestUserinfo(config, userToken);
        const subjectField = config.subject || "union_id";
        const subject = subjectField === "open_id" ? userinfo.open_id : userinfo.union_id;
        if (!isNonEmptyString(subject)) throw unavailable("userinfo subject", `missing_${subjectField}`);
        const issuer = subjectField === "open_id" ? `${FEISHU_OPEN_ORIGIN}/app/${config.appId}` : FEISHU_OPEN_ORIGIN;
        const authenticatedAt = new Date();
        // 邮箱证明(变更 feishu-live-verification,D1):应用开通 contact:user.email:readonly 后,
        // userinfo 返回的邮箱由飞书保证属于本企业租户成员——信任锚是租户边界,采信与否由
        // 身份域 trustedEmailSources 白名单显式决定(feishu-tenant-email)。缺权限即无证明,不报错。
        // 字段在场性诊断(只记有无,不记值):邮箱证明缺失时用来区分「权限未开通/未发版」
        // 与「租户成员未登记邮箱」——两者现象相同,修复路径完全不同。
        logger.warn(`飞书 userinfo 字段在场性 email=${isNonEmptyString(userinfo.email)} enterprise_email=${isNonEmptyString(userinfo.enterprise_email)}`);
        const email = isNonEmptyString(userinfo.email) ? userinfo.email.trim()
            : isNonEmptyString(userinfo.enterprise_email) ? userinfo.enterprise_email.trim() : null;
        return {
            connectionId: connection.connectionId,
            // union_id is developer-group scoped: shared issuer allows stable identities across apps.
            // open_id is per-app: scope the issuer by app id so different apps never auto-merge subjects.
            issuer,
            subject,
            authenticatedAt,
            ...(email ? {
                verifiedEmail: {
                    value: email, ...FEISHU_EMAIL_PROOF, upstreamIssuer: issuer,
                    upstreamSubject: subject, observedAt: authenticatedAt,
                },
            } : {}),
            evidence: { protocol: "feishu-web-code" },
        };
    }
}

function readConfig(connection: AuthProviderConnection, requiresRedirect: boolean): Required<Pick<FeishuConnectionConfig, "appId">> & FeishuConnectionConfig {
    const config = connection.publicConfig as Partial<FeishuConnectionConfig>;
    if (!isNonEmptyString(config.appId)) throw new Error("Feishu Connection requires appId");
    if (requiresRedirect && !isNonEmptyString(config.redirectUri)) throw new Error("Feishu Connection requires redirectUri");
    if (config.redirectUri && !isSafeRedirectUri(config.redirectUri)) throw new Error("Feishu redirectUri must be the platform callback (https, path /api/auth/callback)");
    if (config.subject !== undefined && config.subject !== "union_id" && config.subject !== "open_id") throw new Error("Feishu subject must be union_id or open_id");
    if (config.apiBaseUrl) assertAllowedApiBase(config.apiBaseUrl);
    return config as Required<Pick<FeishuConnectionConfig, "appId">> & FeishuConnectionConfig;
}

async function requestAppAccessToken(config: FeishuConnectionConfig, appSecret: string): Promise<string> {
    const envelope = await feishuCall("app_access_token exchange", () => axios.post<FeishuEnvelope>(`${apiBase(config)}/open-apis/auth/v3/app_access_token/internal`, {
        app_id: config.appId,
        app_secret: appSecret,
    }, { timeout: 5000 }));
    return requiredFeishuField(envelope, "app_access_token exchange", "app_access_token");
}

async function requestUserAccessToken(config: FeishuConnectionConfig, appAccessToken: string, code: string): Promise<string> {
    const envelope = await feishuCall("user_access_token exchange", () => axios.post<FeishuEnvelope>(`${apiBase(config)}/open-apis/authen/v1/access_token`, {
        grant_type: "authorization_code",
        code,
    }, { timeout: 5000, headers: { Authorization: `Bearer ${appAccessToken}` } }));
    return requiredFeishuField(envelope.data ?? envelope, "user_access_token exchange", "access_token");
}

async function requestUserinfo(config: FeishuConnectionConfig, userAccessToken: string): Promise<FeishuEnvelope> {
    const envelope = await feishuCall("userinfo request", () => axios.get<FeishuEnvelope>(`${apiBase(config)}/open-apis/authen/v1/user_info`, {
        timeout: 5000, headers: { Authorization: `Bearer ${userAccessToken}` },
    }));
    return envelope.data ?? envelope;
}

/**
 * 上游故障统一映射(任务 3.3):对外只返回可重试的通用 503,不回显上游 msg —— 它可能引用
 * 凭据或内部细节;真实原因(步骤 + 错误码)仅写入服务端日志作为审计线索。
 */
async function feishuCall<T extends FeishuEnvelope>(step: string, run: () => Promise<{ data: T }>): Promise<T> {
    let envelope: T;
    try {
        envelope = (await run()).data;
    } catch (error) {
        if (error instanceof ServiceUnavailableException) throw error;
        throw unavailable(step, "network");
    }
    const code = typeof envelope.code === "number" ? envelope.code : -1;
    if (code !== 0) throw unavailable(step, code);
    // 真实联调(feishu-live-verification):v1 authen 响应的业务字段在 data 包裹层
    // (access_token/user_info),auth/v3 则平铺——统一拍平,两种形态都接受。
    return envelope.data && typeof envelope.data === "object" ? { ...envelope, ...envelope.data } : envelope;
}

function requiredFeishuField(envelope: FeishuEnvelope, step: string, field: "app_access_token" | "access_token"): string {
    if (!isNonEmptyString(envelope[field])) throw unavailable(step, "malformed");
    return envelope[field]!;
}

function unavailable(step: string, reason: number | "network" | "malformed" | `missing_${"union_id" | "open_id"}`): ServiceUnavailableException {
    logger.warn(`飞书上游故障 step=${step} reason=${reason}`);
    return new ServiceUnavailableException("飞书登录暂时不可用，请稍后重试 / Feishu sign-in is temporarily unavailable");
}

function requiredSecret(connection: AuthProviderConnection): string {
    const value = connection.secrets?.appSecret;
    if (!isNonEmptyString(value)) throw new Error("Feishu Connection credentialRef must contain appSecret");
    return value;
}

function assertTransaction(transaction: AuthProviderTransaction): void {
    if (transaction.expiresAt.getTime() <= Date.now()) throw new Error("Auth transaction is expired");
}

function requiredString(value: unknown, label: string): string {
    if (!isNonEmptyString(value)) throw new Error(`${label} is required`);
    return value;
}

function apiBase(config: FeishuConnectionConfig): string {
    return config.apiBaseUrl?.replace(/\/+$/, "") || FEISHU_OPEN_ORIGIN;
}

function assertAllowedApiBase(value: string): void {
    let url: URL;
    try { url = new URL(value); } catch { throw new Error("Feishu apiBaseUrl is invalid"); }
    if (url.origin === FEISHU_OPEN_ORIGIN) return;
    const isDevLocal = process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if (!isDevLocal) throw new Error("Feishu apiBaseUrl must be the official origin outside local tests");
}

function isSafeRedirectUri(value: string): boolean {
    try {
        const url = new URL(value);
        const schemeOk = url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
        // 与 withFeishuInspection.checkRuntime 同构:平台回调是固定路径 /api/auth/callback。
        // 错路径只会在飞书白名单处失败并变成不透明 503,配置校验统一提前拦下并指向 redirectUri。
        return schemeOk && url.pathname === "/api/auth/callback" && !url.search && !url.hash && !url.username && !url.password;
    } catch {
        return false;
    }
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === "string" && value.trim().length > 0;
}
