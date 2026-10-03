import { randomBytes } from "crypto";
import axios from "axios";
import {
    AuthProviderBeginResult,
    AuthProviderConnection,
    AuthProviderDriver,
    AuthProviderInput,
    AuthProviderTransaction,
    VerifiedExternalIdentity,
} from "@optimus/auth-provider-contract";

const WECHAT_API_ORIGIN = "https://api.weixin.qq.com";
const WECHAT_WEB_AUTHORIZE_ORIGIN = "https://open.weixin.qq.com";

interface WeChatConnectionConfig {
    appId: string;
    redirectUri?: string;
    /** Only test/dev localhost overrides are allowed; production always uses WeChat's origin. */
    apiBaseUrl?: string;
}

interface WeChatCodeExchange {
    openid?: string;
    unionid?: string;
    errcode?: number;
    errmsg?: string;
}

/** WeChat Open Platform QR/browser Authorization Code flow. */
export class WeChatWebProvider implements AuthProviderDriver {
    readonly driverKey = "wechat-web";

    async begin(connection: AuthProviderConnection, _transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult> {
        const config = readConfig(connection, true);
        const state = randomBytes(32).toString("base64url");
        const url = new URL("/connect/qrconnect", WECHAT_WEB_AUTHORIZE_ORIGIN);
        url.search = new URLSearchParams({
            appid: config.appId,
            redirect_uri: config.redirectUri!,
            response_type: "code",
            scope: "snsapi_login",
            state,
        }).toString();
        return {
            kind: "redirect",
            authorizationUrl: `${url.toString()}#wechat_redirect`,
            transactionContext: { state },
        };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        assertTransaction(transaction);
        const code = requiredString(input.code, "WeChat authorization code");
        const config = readConfig(connection, true);
        const response = await exchangeWebCode(config, requiredSecret(connection, "appSecret"), code);
        return verifiedIdentity(connection, config, response, "wechat-web-code");
    }
}

/** WeChat Mini Program `wx.login` server-side code exchange. */
export class WeChatMiniProvider implements AuthProviderDriver {
    readonly driverKey = "wechat-mini";

    async begin(_connection: AuthProviderConnection, _transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult> {
        return { kind: "credential-request", form: { version: 1, fields: [{ id: "code", type: "text", label: "微信登录凭证", required: true, secret: true }] } };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        assertTransaction(transaction);
        const code = requiredString(input.code, "WeChat mini-program code");
        const config = readConfig(connection, false);
        const response = await exchangeMiniCode(config, requiredSecret(connection, "appSecret"), code);
        return verifiedIdentity(connection, config, response, "wechat-mini-code");
    }
}

function readConfig(connection: AuthProviderConnection, requiresRedirect: boolean): Required<Pick<WeChatConnectionConfig, "appId">> & WeChatConnectionConfig {
    const config = connection.publicConfig as Partial<WeChatConnectionConfig>;
    if (!isNonEmptyString(config.appId)) throw new Error("WeChat Connection requires appId");
    if (requiresRedirect && !isNonEmptyString(config.redirectUri)) throw new Error("WeChat web Connection requires redirectUri");
    if (config.redirectUri && !isSafeRedirectUri(config.redirectUri)) throw new Error("WeChat redirectUri is invalid");
    if (config.apiBaseUrl) assertAllowedApiBase(config.apiBaseUrl);
    return config as Required<Pick<WeChatConnectionConfig, "appId">> & WeChatConnectionConfig;
}

async function exchangeWebCode(config: WeChatConnectionConfig, appSecret: string, code: string): Promise<WeChatCodeExchange> {
    return requestWeChat(`${apiBase(config)}/sns/oauth2/access_token`, {
        appid: config.appId,
        secret: appSecret,
        code,
        grant_type: "authorization_code",
    });
}

async function exchangeMiniCode(config: WeChatConnectionConfig, appSecret: string, code: string): Promise<WeChatCodeExchange> {
    return requestWeChat(`${apiBase(config)}/sns/jscode2session`, {
        appid: config.appId,
        secret: appSecret,
        js_code: code,
        grant_type: "authorization_code",
    });
}

async function requestWeChat(url: string, params: Record<string, string>): Promise<WeChatCodeExchange> {
    const response = await axios.get<WeChatCodeExchange>(url, { params, timeout: 5000 });
    if (response.data.errcode || !isNonEmptyString(response.data.openid)) {
        // Do not interpolate the upstream payload: it can contain token-bearing fields.
        throw new Error(`WeChat code exchange failed${response.data.errcode ? ` (${response.data.errcode})` : ""}`);
    }
    return response.data;
}

function verifiedIdentity(
    connection: AuthProviderConnection,
    config: WeChatConnectionConfig,
    exchange: WeChatCodeExchange,
    protocol: "wechat-web-code" | "wechat-mini-code",
): VerifiedExternalIdentity {
    const unionid = isNonEmptyString(exchange.unionid) ? exchange.unionid : undefined;
    const subject = unionid || exchange.openid!;
    return {
        connectionId: connection.connectionId,
        // A unionid wins when WeChat has actually supplied one. Without it, issuer includes
        // the app ID; together with connectionId this prevents cross-app openid auto-merges.
        issuer: unionid
            ? "https://wechat.open.tencent.com/unionid"
            : `https://wechat.open.tencent.com/${protocol}/${config.appId}`,
        subject,
        authenticatedAt: new Date(),
        evidence: { protocol },
    };
}

function requiredSecret(connection: AuthProviderConnection, key: string): string {
    const value = connection.secrets?.[key];
    if (!isNonEmptyString(value)) throw new Error(`WeChat Connection credentialRef must contain ${key}`);
    return value;
}

function assertTransaction(transaction: AuthProviderTransaction): void {
    if (transaction.expiresAt.getTime() <= Date.now()) throw new Error("Auth transaction is expired");
}

function requiredString(value: unknown, label: string): string {
    if (!isNonEmptyString(value)) throw new Error(`${label} is required`);
    return value;
}

function apiBase(config: WeChatConnectionConfig): string {
    return config.apiBaseUrl?.replace(/\/+$/, "") || WECHAT_API_ORIGIN;
}

function assertAllowedApiBase(value: string): void {
    let url: URL;
    try { url = new URL(value); } catch { throw new Error("WeChat apiBaseUrl is invalid"); }
    if (url.origin === WECHAT_API_ORIGIN) return;
    const isDevLocal = process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if (!isDevLocal) throw new Error("WeChat apiBaseUrl must be the official origin outside local tests");
}

function isSafeRedirectUri(value: string): boolean {
    try {
        const url = new URL(value);
        return url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
    } catch {
        return false;
    }
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === "string" && value.trim().length > 0;
}
