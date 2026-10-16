import "./federation-test-runtime";
import { createServer, Server } from "http";
import { createHmac, createPublicKey, createSign, generateKeyPairSync } from "crypto";
import axios from "axios";
import { SupabaseGoogleProvider } from "../supabase-google.provider";
import { AuthProviderConnection, AuthProviderTransaction } from "@mosaic-base/auth-provider-contract";

const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const signingSecret = "fixture-only-upstream-signing-key";
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("Supabase Google PKCE", () => {
    let server: Server, issuer: string, received: any, accessToken: string;
    let algorithm: string, claimOverrides: Record<string, unknown>, headerOverrides: Record<string, unknown>;
    let corruptSignature: boolean, exchangeUserId: string, authenticatedUserId: string;
    let googleSubject: string, serverGoogleSubject: string, userStatus: number;
    let requests: Array<{ path: string; authorization?: string; apikey?: string }>;
    let googleRequests: number;
    let get: jest.SpyInstance;

    function token() {
        const now = Math.floor(Date.now() / 1000);
        const data = encode({ alg: algorithm, ...(algorithm === "RS256" ? { kid: "sup-key" } : {}), ...headerOverrides }) + "." +
            encode({ iss: issuer, aud: "authenticated", sub: "sup-user", iat: now, exp: now + 300, ...claimOverrides });
        let signature: string;
        if (algorithm === "RS256") {
            const signer = createSign("RSA-SHA256"); signer.update(data);
            signature = signer.sign(key).toString("base64url");
        } else {
            signature = createHmac("sha256", corruptSignature ? "wrong-key" : signingSecret).update(data).digest("base64url");
        }
        if (corruptSignature && algorithm === "RS256") signature = signature.slice(0, 8) + "A".repeat(signature.length - 8);
        return data + "." + signature;
    }
    const user = (id: string, subject: string) => ({ id, identities: [{ provider: "google", identity_data: { sub: subject } }] });
    const connection = (): AuthProviderConnection => ({ connectionId: "c1", connectionKey: "sup-google", driverKey: "supabase-google",
        publicConfig: { issuer, redirectUri: "http://127.0.0.1:8084/api/auth/callback" }, secrets: { clientKey: "sb_publishable_fixture" } });
    async function complete(c = connection(), input: Record<string, unknown> = {}) {
        const provider = new SupabaseGoogleProvider(), started = await provider.begin(c);
        const tx: AuthProviderTransaction = { transactionId: "tx", realmKey: "shop", connectionId: "c1", driverKey: "supabase-google",
            createdAt: new Date(), expiresAt: new Date(Date.now() + 60000), context: started.transactionContext };
        return provider.complete(c, tx, { code: "code", state: tx.context.state, accessToken: "browser-token-must-not-be-used", ...input });
    }

    beforeAll(async () => {
        server = createServer(async (req, res) => {
            res.setHeader("content-type", "application/json");
            requests.push({ path: req.url, authorization: req.headers.authorization, apikey: req.headers.apikey as string });
            if (req.url === "/auth/v1/.well-known/jwks.json") {
                res.end(JSON.stringify({ keys: algorithm === "RS256" ? [{ ...createPublicKey(key).export({ format: "jwk" }), kid: "sup-key", alg: "RS256", use: "sig" }] : [] }));
                return;
            }
            if (req.url === "/auth/v1/user") {
                const data = accessToken.split(".").slice(0, 2).join(".");
                const valid = req.headers.authorization === "Bearer " + accessToken && req.headers.apikey === "sb_publishable_fixture" &&
                    accessToken.split(".")[2] === createHmac("sha256", signingSecret).update(data).digest("base64url");
                res.statusCode = valid ? userStatus : 401;
                if (res.statusCode === 302) res.setHeader("location", "/should-not-follow");
                res.end(JSON.stringify(valid ? user(authenticatedUserId, serverGoogleSubject) : { message: "Invalid signature" }));
                return;
            }
            if (req.url === "/auth/v1/token?grant_type=pkce" && req.method === "POST") {
                const chunks: Buffer[] = []; for await (const c of req) chunks.push(Buffer.from(c));
                received = JSON.parse(Buffer.concat(chunks).toString()); accessToken = token();
                res.end(JSON.stringify({ access_token: accessToken, provider_token: "google-provider-proof", user: user(exchangeUserId, googleSubject) }));
                return;
            }
            res.statusCode = 404; res.end("{}");
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        issuer = `http://127.0.0.1:${(server.address() as any).port}/auth/v1`;
    });
    afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
    beforeEach(() => {
        algorithm = "RS256"; claimOverrides = {}; headerOverrides = {}; corruptSignature = false;
        exchangeUserId = authenticatedUserId = "sup-user"; googleSubject = serverGoogleSubject = "google-user"; userStatus = 200;
        received = null; requests = []; googleRequests = 0;
        const original = axios.get.bind(axios);
        get = jest.spyOn(axios, "get").mockImplementation((url: any, options: any) => {
            if (url !== "https://openidconnect.googleapis.com/v1/userinfo") return original(url, options);
            googleRequests++;
            expect(options.headers.Authorization).toBe("Bearer google-provider-proof");
            return Promise.resolve({ data: { sub: "google-user", email: "owner@gmail.com", email_verified: true, name: "Owner" } } as any);
        });
    });
    afterEach(() => get.mockRestore());

    it("exchanges its own PKCE verifier and verifies the asymmetric token and current Google identity", async () => {
        const c = connection(), provider = new SupabaseGoogleProvider(), started = await provider.begin(c), url = new URL(started.authorizationUrl);
        expect(url.searchParams.get("provider")).toBe("google"); expect(url.searchParams.get("code_challenge")).toBeTruthy();
        const tx: AuthProviderTransaction = { transactionId: "tx", realmKey: "shop", connectionId: "c1", driverKey: "supabase-google",
            createdAt: new Date(), expiresAt: new Date(Date.now() + 60000), context: started.transactionContext };
        const result = await provider.complete(c, tx, { code: "code", state: tx.context.state, accessToken: "browser-token-must-not-be-used" });
        expect(received).toEqual({ auth_code: "code", code_verifier: tx.context.codeVerifier });
        expect(result).toMatchObject({ subject: "sup-user", evidence: { algorithm: "RS256" },
            canonicalIdentity: { issuer: "https://accounts.google.com", subject: "google-user", proof: "supabase-google-userinfo" },
            verifiedEmail: { value: "owner@gmail.com", source: "supabase-google-social" } });
        expect(JSON.stringify(result)).not.toContain("google-provider-proof");
        expect(requests.some(request => request.path.endsWith("/user"))).toBe(false);
        await expect(provider.complete(c, tx, { code: "code", state: "wrong" })).rejects.toThrow("transaction");
    });
    it("verifies a symmetric project with the pinned Auth user API and independently checks Google", async () => {
        algorithm = "HS256";
        const result = await complete();
        expect(result).toMatchObject({ subject: "sup-user", evidence: { protocol: "supabase-google-pkce", algorithm: "HS256" },
            canonicalIdentity: { subject: "google-user" }, verifiedEmail: { value: "owner@gmail.com" } });
        expect(requests.map(request => request.path)).toEqual(["/auth/v1/token?grant_type=pkce", "/auth/v1/user"]);
        expect(requests[1]).toMatchObject({ authorization: "Bearer " + accessToken, apikey: "sb_publishable_fixture" });
        expect(JSON.stringify(result)).not.toMatch(/google-provider-proof|browser-token|fixture-only-upstream-signing-key/);
        expect(googleRequests).toBe(1);
    });
    it.each([401, 403, 302])("rejects Auth user API status %s without following a redirect", async status => {
        algorithm = "HS256"; userStatus = status;
        await expect(complete()).rejects.toThrow("Auth server did not verify");
        expect(requests.map(request => request.path)).toEqual(["/auth/v1/token?grant_type=pkce", "/auth/v1/user"]);
        expect(googleRequests).toBe(0);
    });
    it("rejects a forged symmetric signature even when decoded claims look valid", async () => {
        algorithm = "HS256"; corruptSignature = true;
        await expect(complete()).rejects.toThrow("Auth server did not verify"); expect(googleRequests).toBe(0);
    });
    it.each(["exchange", "authenticated"])("rejects the %s user when it differs from the verified token subject", async which => {
        algorithm = "HS256";
        if (which === "exchange") exchangeUserId = "different-user"; else authenticatedUserId = "different-user";
        await expect(complete()).rejects.toThrow("does not match the token"); expect(googleRequests).toBe(0);
    });
    it("uses the Auth-verified identity list, rejecting a mismatched Google subject", async () => {
        algorithm = "HS256"; serverGoogleSubject = "different-google";
        await expect(complete()).rejects.toThrow("not the authenticated");
    });
    it.each([
        { iss: "https://different.invalid/auth/v1" }, { aud: "wrong" }, { exp: 0 }, { exp: "9999999999" },
        { sub: "" }, { nbf: 9999999999 },
    ])("rejects invalid symmetric claims before making a user API request: %j", async claims => {
        algorithm = "HS256"; claimOverrides = claims;
        await expect(complete()).rejects.toThrow("claims are invalid");
        expect(requests).toHaveLength(1); expect(googleRequests).toBe(0);
    });
    it("rejects JWT-controlled key locations", async () => {
        algorithm = "HS256"; headerOverrides = { jku: "https://different.invalid/keys" };
        await expect(complete()).rejects.toThrow("header is not allowed"); expect(requests).toHaveLength(1);
    });
    it("does not fall back to Auth server verification for an invalid asymmetric signature", async () => {
        corruptSignature = true;
        await expect(complete()).rejects.toThrow();
        expect(requests.some(request => request.path.endsWith("/user"))).toBe(false); expect(googleRequests).toBe(0);
    });
    it("rejects unsupported algorithms without a remote fallback", async () => {
        algorithm = "none";
        await expect(complete()).rejects.toThrow("algorithm or key id"); expect(requests).toHaveLength(1);
    });
    it("rejects a Supabase JWKS endpoint outside the configured project", async () => {
        const c = connection(); c.publicConfig.jwksUrl = "https://different.invalid/keys";
        await expect(complete(c)).rejects.toThrow("fixed Auth endpoint"); expect(requests).toHaveLength(0);
    });
});
