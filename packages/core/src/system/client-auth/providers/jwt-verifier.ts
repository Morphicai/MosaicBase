import { createHash } from "crypto";
import { joseLibrary } from "./federation-libraries";
import axios from "axios";
import { ICacheService } from "@mosaic-base/cache-contract";

export interface JsonWebKeySet {
    keys: Array<Record<string, unknown>>;
}

export interface VerifiedJwt {
    header: Record<string, unknown>;
    claims: Record<string, unknown>;
}

export interface JwtValidationOptions {
    issuer: string;
    alternateIssuers?: string[];
    audience: string;
    jwksUrl: string;
    algorithms?: string[];
    nonce?: string;
}

/** JWKS resolver with a short local cache and an optional shared Cache contract. */
export class JwksResolver {
    private readonly local = new Map<string, { expiresAt: number; value: JsonWebKeySet }>();

    constructor(private readonly cache?: ICacheService, private readonly ttlSeconds = 300) {}

    async getKey(jwksUrl: string, kid: string): Promise<Record<string, unknown>> {
        const set = await this.getSet(jwksUrl, false);
        const found = set.keys.find((key) => key.kid === kid);
        if (found) return found;
        const refreshed = await this.getSet(jwksUrl, true);
        const retry = refreshed.keys.find((key) => key.kid === kid);
        if (!retry) throw new Error("OIDC signing key is not trusted");
        return retry;
    }

    private async getSet(jwksUrl: string, forceRefresh: boolean): Promise<JsonWebKeySet> {
        const key = cacheKey(jwksUrl);
        const local = this.local.get(key);
        if (!forceRefresh && local && local.expiresAt > Date.now()) return local.value;
        if (!forceRefresh && this.cache) {
            const shared = await this.cache.get<JsonWebKeySet>("auth:jwks", key);
            if (shared.hit && isJwks(shared.value)) {
                this.local.set(key, { value: shared.value, expiresAt: Date.now() + this.ttlSeconds * 1000 });
                return shared.value;
            }
        }
        const response = await axios.get<JsonWebKeySet>(jwksUrl, { timeout: 5000, validateStatus: (status) => status >= 200 && status < 300 });
        if (!isJwks(response.data)) throw new Error("OIDC JWKS response is invalid");
        this.local.set(key, { value: response.data, expiresAt: Date.now() + this.ttlSeconds * 1000 });
        if (this.cache) await this.cache.set("auth:jwks", key, response.data, { ttlSeconds: this.ttlSeconds });
        return response.data;
    }
}

export async function verifyJwtWithJwks(token: string, options: JwtValidationOptions, resolver: JwksResolver): Promise<VerifiedJwt> {
    const jose = joseLibrary();
    const header = jose.decodeProtectedHeader(token);
    const algorithm = stringValue(header.alg);
    const kid = stringValue(header.kid);
    const allowed = options.algorithms?.length ? options.algorithms : ["RS256"];
    if (!algorithm || !["RS256", "ES256", "PS256", "EdDSA"].includes(algorithm) || !allowed.includes(algorithm) || !kid) {
        throw new Error("JWT algorithm or key id is not allowed");
    }
    if (header.jku || header.x5u || header.jwk) throw new Error("JWT key location is not allowed");
    const jwk = await resolver.getKey(options.jwksUrl, kid);
    if (jwk.kty === "oct" || jwk.d || jwk.k || (jwk.alg && jwk.alg !== algorithm) || (jwk.use && jwk.use !== "sig")) {
        throw new Error("JWT signing key is not trusted");
    }
    const key = await jose.importJWK(jwk, algorithm);
    const result = await jose.jwtVerify(token, key, {
        issuer: [options.issuer, ...(options.alternateIssuers || [])],
        audience: options.audience,
        algorithms: allowed,
        requiredClaims: ["iss", "aud", "sub", "exp"],
    });
    const claims = result.payload as Record<string, unknown>;
    if (!stringValue(claims.sub)) throw new Error("JWT subject is missing");
    if (options.nonce !== undefined && claims.nonce !== options.nonce) throw new Error("OIDC nonce is invalid");
    return { header: result.protectedHeader, claims };
}

export function decodeJson(value: string): Record<string, any> {
    try {
        const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not object");
        return parsed;
    } catch {
        throw new Error("JWT payload is invalid");
    }
}

export function normalizeIssuer(value: string): string {
    return value.replace(/\/+$/, "");
}

function cacheKey(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

function isJwks(value: unknown): value is JsonWebKeySet {
    return !!value && typeof value === "object" && Array.isArray((value as JsonWebKeySet).keys);
}

function stringValue(value: unknown): string | undefined {
    return typeof value === "string" && value.length > 0 ? value : undefined;
}
