import { createHash, createPublicKey, createVerify } from "crypto";
import axios from "axios";
import { ICacheService } from "@optimus/cache-contract";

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
    const parts = token.split(".");
    if (parts.length !== 3) throw new Error("JWT format is invalid");
    const header = decodeJson(parts[0]);
    const claims = decodeJson(parts[1]);
    const algorithm = stringValue(header.alg);
    const kid = stringValue(header.kid);
    const allowed = options.algorithms?.length ? options.algorithms : ["RS256"];
    if (!algorithm || !allowed.includes(algorithm) || !kid) throw new Error("JWT algorithm or key id is not allowed");
    const jwk = await resolver.getKey(options.jwksUrl, kid);
    const publicKey = createPublicKey({ key: jwk as any, format: "jwk" });
    const verifier = createVerify(algorithm === "RS256" ? "RSA-SHA256" : algorithm === "ES256" ? "SHA256" : algorithm);
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const signature = Buffer.from(parts[2], "base64url");
    const normalizedSignature = algorithm === "ES256" ? joseEcdsaSignatureToDer(signature) : signature;
    if (!verifier.verify(publicKey, normalizedSignature)) throw new Error("JWT signature is invalid");
    if (!stringValue(claims.iss) || ![options.issuer, ...(options.alternateIssuers || [])].some((issuer) => normalizeIssuer(String(claims.iss)) === normalizeIssuer(issuer))) throw new Error("JWT issuer is invalid");
    if (!audienceMatches(claims.aud, options.audience)) throw new Error("JWT audience is invalid");
    const now = Math.floor(Date.now() / 1000);
    if (typeof claims.exp !== "number" || claims.exp <= now) throw new Error("JWT is expired");
    if (typeof claims.nbf === "number" && claims.nbf > now) throw new Error("JWT is not active");
    if (!stringValue(claims.sub)) throw new Error("JWT subject is missing");
    if (options.nonce !== undefined && stringValue(claims.nonce) !== options.nonce) throw new Error("OIDC nonce is invalid");
    return { header, claims };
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

function audienceMatches(value: unknown, expected: string): boolean {
    return typeof value === "string" ? value === expected : Array.isArray(value) && value.includes(expected);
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

/** JWS ECDSA signatures are raw r||s; Node's crypto verifier expects DER. */
function joseEcdsaSignatureToDer(signature: Buffer): Buffer {
    if (signature.length !== 64) throw new Error("ES256 signature is invalid");
    const integer = (value: Buffer): Buffer => {
        let start = 0;
        while (start < value.length - 1 && value[start] === 0) start += 1;
        const body = value.subarray(start);
        return body[0] & 0x80 ? Buffer.concat([Buffer.from([0]), body]) : body;
    };
    const r = integer(signature.subarray(0, 32));
    const s = integer(signature.subarray(32));
    const content = Buffer.concat([Buffer.from([0x02, r.length]), r, Buffer.from([0x02, s.length]), s]);
    return Buffer.concat([Buffer.from([0x30, content.length]), content]);
}
