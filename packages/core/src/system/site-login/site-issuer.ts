import { createHmac, createPublicKey, generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import Provider, { Adapter, AdapterPayload, errors } from "oidc-provider";
import { jwtVerify } from "jose";
import type { Request, Response } from "express";
import type { AuthStateStoreService } from "../client-auth/auth-state-store.service";
import type { SiteIdentityRegistration } from "../service-ops/portal-site-identity";

export const ISSUER_PATH = "/api/site-oidc";

function signingKey() {
    const path = process.env.MOSAIC_SITE_OIDC_KEY_FILE ||
        (process.env.MOSAIC_BOOTSTRAP_IDENTITY_DIR && join(process.env.MOSAIC_BOOTSTRAP_IDENTITY_DIR, "oauth", "site-oidc.json"));
    if (path && existsSync(path)) return JSON.parse(readFileSync(path, "utf8"));
    if (!path && process.env.NODE_ENV === "production") throw new Error("Site signing storage is not configured");
    const key = { ...generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "jwk" }),
        kid: randomUUID(), alg: "RS256", use: "sig" };
    if (path) {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        writeFileSync(path, JSON.stringify(key), { flag: "wx", mode: 0o600 });
    }
    return key;
}

/** Independent C-end issuer. Only the Portal callback exchanges codes. No dynamic registration or MCP scopes. */
export class SiteIssuer {
    readonly provider: Provider;
    private readonly key = signingKey();
    private readonly publicKey = createPublicKey({ key: this.key, format: "jwk" });
    readonly issuer: string;
    private readonly secret: string;

    constructor(primary: string, private readonly state: AuthStateStoreService) {
        this.issuer = primary + ISSUER_PATH;
        const seed = process.env.SERVICE_TOKEN_SECRET;
        if (!seed) throw new Error("Missing site issuer secret");
        this.secret = createHmac("sha256", seed).update(this.issuer).digest("base64url");
        this.provider = new Provider(this.issuer, {
            adapter: kind => this.adapter(kind),
            clients: [], jwks: { keys: [this.key] }, scopes: ["openid"], responseTypes: ["code"],
            pkce: { required: () => true }, issueRefreshToken: () => false,
            features: { devInteractions: { enabled: false }, registration: { enabled: false },
                userinfo: { enabled: false }, rpInitiatedLogout: { enabled: false } },
            cookies: {
                keys: [this.secret],
                names: { session: "__Host-mosaic-oidc", interaction: "_mosaic_site_flow", resume: "_mosaic_site_resume" },
                long: { secure: true, sameSite: "lax", path: "/", httpOnly: true, signed: true },
                short: { secure: true, sameSite: "lax", httpOnly: true, signed: true },
            },
            ttl: { AuthorizationCode: 60, AccessToken: 60, IdToken: 90, Grant: 600, Session: 600, Interaction: 600 },
            interactions: { url: (_ctx, interaction) => ISSUER_PATH + "/interaction/" + interaction.uid },
            findAccount: async (_ctx, sub) => ({ accountId: sub, claims: async () => ({ sub }) }),
        });
        this.provider.proxy = true;
    }

    private clientSecret(id: string) {
        return createHmac("sha256", this.secret).update("client:" + id).digest("base64url");
    }

    async register(site: SiteIdentityRegistration) {
        await this.state.updateTransaction("oidc:Client:" + site.clientId, {
            client_id: site.clientId, client_secret: this.clientSecret(site.clientId),
            redirect_uris: [site.redirectUri], token_endpoint_auth_method: "client_secret_post",
            grant_types: ["authorization_code"], response_types: ["code"], application_type: "web",
        }, 660);
    }

    private adapter(kind: string): Adapter {
        const key = (id: string) => "oidc:" + kind + ":" + id;
        const find = async (id: string) => {
            const data = await this.state.getTransaction<AdapterPayload & Record<string, unknown>>(key(id));
            if (!data || data.grantId && await this.state.isSessionRevoked("oidc:" + data.grantId)) return undefined;
            return data;
        };
        return {
            find, findByUid: async uid => {
                const pointer = await this.state.getTransaction<{ id: string }>(key("uid:" + uid));
                return pointer && find(pointer.id);
            },
            findByUserCode: async () => undefined,
            upsert: async (id, payload, seconds) => {
                const ttl = Math.max(1, Math.min(seconds || 600, 660));
                await this.state.updateTransaction(key(id), { ...payload }, ttl);
                if (payload.uid) await this.state.updateTransaction(key("uid:" + payload.uid), { id }, ttl);
            },
            destroy: id => this.state.discardTransaction(key(id)),
            consume: async id => {
                if (!await this.state.consumeTransaction(key(id))) throw new errors.InvalidGrant("Code expired");
            },
            revokeByGrantId: id => this.state.revokeSession("oidc:" + id, 660),
        };
    }

    serve(req: Request, res: Response) {
        const host = new URL(this.issuer).host;
        req.headers.host = host;
        req.headers["x-forwarded-host"] = host;
        req.headers["x-forwarded-proto"] = "https";
        // Interactive SSO is based on the verified Mosaic center, never a leftover provider session.
        req.headers.cookie = (req.headers.cookie || "").split(";").filter(item =>
            item.trim().startsWith("_mosaic_site_")).join(";");
        req.url = req.originalUrl.slice(ISSUER_PATH.length);
        return this.provider.callback()(req, res);
    }

    async exchange(port: number, site: SiteIdentityRegistration, code: string, verifier: string, nonce: string) {
        const response = await fetch("http://127.0.0.1:" + port + ISSUER_PATH + "/token", {
            method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
            body: new URLSearchParams({ client_id: site.clientId, client_secret: this.clientSecret(site.clientId),
                code, code_verifier: verifier, redirect_uri: site.redirectUri, grant_type: "authorization_code" }),
        });
        if (!response.ok) return null;
        const { id_token } = await response.json() as { id_token?: string };
        if (!id_token) return null;
        const { payload } = await jwtVerify(id_token, this.publicKey, { issuer: this.issuer, audience: site.clientId,
            algorithms: ["RS256"], requiredClaims: ["exp", "iat", "sub", "nonce"], maxTokenAge: "90s" });
        return payload.nonce === nonce ? payload.sub : null;
    }
}
