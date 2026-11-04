import "./federation-test-runtime";
import { createPublicKey, createSign, generateKeyPairSync, KeyObject } from "crypto";
import { createServer, Server } from "http";
import axios from "axios";
import { AuthProviderConnection, AuthProviderTransaction } from "@mosaic-base/auth-provider-contract";
import { createAuth0ConnectionPreset } from "../auth0-preset";
import { GenericOidcProvider } from "../generic-oidc.provider";
import { SupabaseJwksProvider } from "../supabase.provider";
import { JwksResolver, verifyJwtWithJwks } from "../jwt-verifier";
import { googlePublicConfig } from "../google-preset";

function jwt(privateKey: KeyObject, claims: Record<string, unknown>, kid = "test-key", algorithm: "RS256" | "ES256" = "RS256"): string {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    claims = { iat: Math.floor(Date.now() / 1000), ...claims };
    const header = encode({ alg: algorithm, typ: "JWT", kid });
    const body = encode(claims);
    const signer = createSign(algorithm === "RS256" ? "RSA-SHA256" : "SHA256");
    signer.update(`${header}.${body}`);
    signer.end();
    const signature = algorithm === "ES256"
        ? signer.sign({ key: privateKey, dsaEncoding: "ieee-p1363" })
        : signer.sign(privateKey);
    return `${header}.${body}.${signature.toString("base64url")}`;
}

function tx(): AuthProviderTransaction {
    return { transactionId: "tx", realmKey: "realm", connectionId: "42", driverKey: "supabase-jwks", createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), context: {} };
}

describe("Auth provider drivers", () => {
    let server: Server;
    let jwksUrl: string;
    let issuer: string;
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    const es256Keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;

    beforeAll(async () => {
        const publicJwk = createPublicKey(keys).export({ format: "jwk" }) as Record<string, unknown>;
        const es256PublicJwk = createPublicKey(es256Keys).export({ format: "jwk" }) as Record<string, unknown>;
        server = createServer((req, res) => {
            res.setHeader("content-type", "application/json");
            if (req.url === "/.well-known/openid-configuration") {
                res.end(JSON.stringify({
                    issuer,
                    authorization_endpoint: `${issuer}/authorize`,
                    token_endpoint: `${issuer}/token`,
                    jwks_uri: jwksUrl,
                }));
                return;
            }
            res.end(JSON.stringify({ keys: [
                { ...publicJwk, kid: "test-key", alg: "RS256", use: "sig" },
                { ...es256PublicJwk, kid: "es256-key", alg: "ES256", use: "sig" },
            ] }));
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        {
            const address = server.address() as any;
            jwksUrl = `http://127.0.0.1:${address.port}/jwks`;
            issuer = `http://127.0.0.1:${address.port}`;
        }
    });

    afterAll(async () => { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });

    it("verifies Supabase RS256 and ES256 asymmetric JWTs and rejects bad audience/shared secret", async () => {
        const provider = new SupabaseJwksProvider(new JwksResolver());
        const connection: AuthProviderConnection = { connectionId: "42", connectionKey: "supabase", driverKey: "supabase-jwks", publicConfig: { issuer: "https://project.supabase.co/auth/v1", jwksUrl, audience: "authenticated" } };
        const token = jwt(keys, { iss: "https://project.supabase.co/auth/v1", aud: "authenticated", sub: "user-1", exp: Math.floor(Date.now() / 1000) + 300, email: "same@example.com", email_verified: true, user_metadata: { provider: "azure", email_verified: true } });
        const identity = await provider.complete(connection, tx(), { accessToken: token });
        expect(identity.subject).toBe("user-1");
        expect(identity).not.toHaveProperty("verifiedEmail");
        expect(identity).not.toHaveProperty("canonicalIdentity");
        const es256Token = jwt(es256Keys, { iss: "https://project.supabase.co/auth/v1", aud: "authenticated", sub: "es256-user", exp: Math.floor(Date.now() / 1000) + 300 }, "es256-key", "ES256");
        await expect(provider.complete(connection, tx(), { accessToken: es256Token })).resolves.toMatchObject({ subject: "es256-user" });
        await expect(provider.complete({ ...connection, publicConfig: { ...connection.publicConfig, algorithms: ["RS256"] } }, tx(), { accessToken: es256Token })).rejects.toThrow("algorithm");
        await expect(provider.complete(connection, tx(), { accessToken: jwt(keys, { iss: "https://project.supabase.co/auth/v1", aud: "wrong", sub: "user-1", exp: Math.floor(Date.now() / 1000) + 300 }) })).rejects.toThrow(/aud/);
        await expect(provider.complete({ ...connection, secrets: { signingSecret: "must-not-be-used" } }, tx(), { accessToken: token })).rejects.toThrow("shared signing");
    });

    it("accepts only Google's documented issuer aliases with valid signature, audience, expiry and nonce", async () => {
        const options = { issuer: "https://accounts.google.com", alternateIssuers: ["accounts.google.com"], audience: "web.apps.googleusercontent.com", jwksUrl, algorithms: ["RS256"], nonce: "nonce-1" };
        const claims = { iss: "accounts.google.com", aud: options.audience, sub: "stable-google-sub", exp: Math.floor(Date.now() / 1000) + 300, nonce: "nonce-1" };
        await expect(verifyJwtWithJwks(jwt(keys, claims), options, new JwksResolver())).resolves.toMatchObject({ claims: { sub: "stable-google-sub" } });
        await expect(verifyJwtWithJwks(jwt(keys, { ...claims, iss: "https://evil.example" }), options, new JwksResolver())).rejects.toThrow(/iss|issuer/);
        await expect(verifyJwtWithJwks(jwt(keys, { ...claims, aud: "other" }), options, new JwksResolver())).rejects.toThrow(/aud/);
        await expect(verifyJwtWithJwks(jwt(keys, { ...claims, nonce: "wrong" }), options, new JwksResolver())).rejects.toThrow("nonce");
        await expect(verifyJwtWithJwks(jwt(keys, { ...claims, exp: 1 }), options, new JwksResolver())).rejects.toThrow(/exp|expired/);
        const unknownKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
        await expect(verifyJwtWithJwks(jwt(unknownKey, claims), options, new JwksResolver())).rejects.toThrow("signature");
    });

    it("maps a verified Google issuer alias to the canonical issuer and stable subject", async () => {
        const claim = { iss: "accounts.google.com", aud: "web.apps.googleusercontent.com", sub: "google-sub-1", exp: Math.floor(Date.now() / 1000) + 300, nonce: "nonce-1", email: "stable@gmail.com", email_verified: true };
        const post = jest.spyOn(axios, "post").mockResolvedValue({ data: { access_token: "fixture-access", token_type: "Bearer", id_token: jwt(keys, claim) } } as any);
        try {
            const provider = new GenericOidcProvider(new JwksResolver());
            const connection: AuthProviderConnection = { connectionId: "google-1", connectionKey: "google", driverKey: "generic-oidc", publicConfig: {} };
            const transaction: AuthProviderTransaction = { ...tx(), connectionId: "google-1", context: {
                state: "state-1", nonce: "nonce-1", codeVerifier: "verifier", redirectUri: "https://api.example.com/api/auth/callback", clientId: "web.apps.googleusercontent.com", issuer: "https://accounts.google.com", authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth", tokenEndpoint: "https://oauth2.googleapis.com/token", jwksUrl, googleIssuerAliasAllowed: true,
            } };
            const result = await provider.complete(connection, transaction, { state: "state-1", code: "code-1" });
            expect(result).toMatchObject({
                issuer: "https://accounts.google.com",
                subject: "google-sub-1",
                canonicalIdentity: { issuer: "https://accounts.google.com", subject: "google-sub-1", proof: "google-id-token" },
                verifiedEmail: { value: "stable@gmail.com", source: "google-id-token", upstreamSubject: "google-sub-1", method: "oidc-email-verified" },
                profile: { email: "stable@gmail.com" },
            });
            post.mockResolvedValueOnce({ data: { access_token: "fixture-access", token_type: "Bearer", id_token: jwt(keys, { ...claim, email: "mutable@example.com" }) } } as any);
            const nonHosted = await provider.complete(connection, transaction, { state: "state-1", code: "code-2" });
            expect(nonHosted).not.toHaveProperty("verifiedEmail");
            expect(post).toHaveBeenCalledWith("https://oauth2.googleapis.com/token", expect.stringContaining("code_verifier=verifier"), expect.anything());
        } finally { post.mockRestore(); }
    });

    it.each([false,true])("keeps Auth0 Google identity and email proof issuer consistent (trailing slash: %s)", async (trailingSlash) => {
        const auth0Issuer = trailingSlash ? issuer + "/" : issuer;
        const claim = { iss: auth0Issuer, aud: "auth0-client", sub: "google-oauth2|123456789012345678901", exp: Math.floor(Date.now() / 1000) + 300, nonce: "nonce-auth0", email: "social@gmail.com", email_verified: true };
        const post = jest.spyOn(axios, "post").mockResolvedValue({ data: { access_token: "fixture-access", token_type: "Bearer", id_token: jwt(keys, claim) } } as any);
        try {
            const provider = new GenericOidcProvider(new JwksResolver());
            const connection: AuthProviderConnection = { connectionId: "auth0-google", connectionKey: "auth0-google", driverKey: "generic-oidc", publicConfig: { connection: "google-oauth2" } };
            const transaction: AuthProviderTransaction = { ...tx(), connectionId: "auth0-google", context: {
                state: "state-auth0", nonce: "nonce-auth0", codeVerifier: "verifier", redirectUri: "https://api.example.com/api/auth/callback", clientId: "auth0-client", issuer: auth0Issuer, authorizationEndpoint: `${issuer}/authorize`, tokenEndpoint: `${issuer}/token`, jwksUrl,
            } };
            const result = await provider.complete(connection, transaction, { state: "state-auth0", code: "code" });
            expect(result.verifiedEmail?.upstreamIssuer).toBe(result.issuer);
            expect(result).toMatchObject({
                issuer, subject: claim.sub,
                canonicalIdentity: { issuer: "https://accounts.google.com", subject: "123456789012345678901", proof: "trusted-upstream-google" },
                verifiedEmail: { value: "social@gmail.com", source: "auth0-google-social", upstreamSubject: claim.sub },
            });
            const unclassified = await provider.complete({ ...connection, publicConfig: {} }, transaction, { state: "state-auth0", code: "code" });
            expect(unclassified).not.toHaveProperty("canonicalIdentity");
            // slack-oidc-onboarding:未分类连接仍不得产出 Google 系证明(google-id-token/auth0-google-social
            // 与 canonical 身份),但 IdP 显式签发 email_verified=true 时可产出 oidc-verified-email——
            // 是否采信由身份域白名单决定,产出本身只是忠实转述 IdP 断言。
            expect(unclassified.verifiedEmail?.source).toBe("oidc-verified-email");
        } finally { post.mockRestore(); }
    });

    it("emits an oidc-verified-email proof only when the IdP asserts email_verified without loginDomains (Slack shape)", async () => {
        const baseClaims = { iss: issuer, aud: "slack-client", sub: "U123ABC456", exp: Math.floor(Date.now() / 1000) + 300, nonce: "nonce-slack", email: "admin@corp.example" };
        const post = jest.spyOn(axios, "post");
        const response = (claims: Record<string, unknown>) => ({ data: { access_token: "fixture-access", token_type: "Bearer", id_token: jwt(keys, claims) } } as any);
        const provider = new GenericOidcProvider(new JwksResolver());
        // 管理泳道形态:无 loginDomains(绑定期禁止声明)、非 Google 预设
        const connection: AuthProviderConnection = { connectionId: "slack-1", connectionKey: "slack-admin", driverKey: "generic-oidc", publicConfig: {} };
        const transaction: AuthProviderTransaction = { ...tx(), connectionId: "slack-1", context: {
            state: "state-slack", nonce: "nonce-slack", codeVerifier: "verifier", redirectUri: "https://api.example.com/api/auth/callback", clientId: "slack-client", issuer, authorizationEndpoint: `${issuer}/authorize`, tokenEndpoint: `${issuer}/token`, jwksUrl,
        } };
        try {
            post.mockResolvedValueOnce(response({ ...baseClaims, email_verified: true }));
            const result = await provider.complete(connection, transaction, { state: "state-slack", code: "code-1" });
            expect(result).toMatchObject({
                issuer, subject: "U123ABC456",
                verifiedEmail: { value: "admin@corp.example", source: "oidc-verified-email", method: "oidc-email-verified", evidenceRef: "verified-oidc-id-token", upstreamIssuer: result.issuer, upstreamSubject: "U123ABC456" },
            });
            expect(provider.identityEvidenceSources(connection).email).toContain("oidc-verified-email");
            // 准入校验:自身产出接受;篡改来源即拒
            expect(() => provider.validateIdentityEvidence(connection, transaction, result)).not.toThrow();
            const tampered = { ...result, verifiedEmail: { ...result.verifiedEmail!, source: "feishu-tenant-email" } };
            expect(() => provider.validateIdentityEvidence(connection, transaction, tampered)).toThrow("untrusted email proof");
            // IdP 未签发 email_verified(Entra 形态):不产出该源
            post.mockResolvedValueOnce(response(baseClaims));
            const unverified = await provider.complete(connection, transaction, { state: "state-slack", code: "code-2" });
            expect(unverified).not.toHaveProperty("verifiedEmail");
            // email_verified=false 同样不产出
            post.mockResolvedValueOnce(response({ ...baseClaims, email_verified: false }));
            const refused = await provider.complete(connection, transaction, { state: "state-slack", code: "code-3" });
            expect(refused).not.toHaveProperty("verifiedEmail");
        } finally { post.mockRestore(); }
    });

    it("rejects substituted authorized party, missing issue time and stale reauthentication", async () => {
        const now = Math.floor(Date.now()/1000);
        const claims = { iss: issuer, aud: ["auth0-client", "another"], azp: "attacker", sub: "user", exp: now+300, nonce: "nonce" };
        const post = jest.spyOn(axios, "post");
        const provider = new GenericOidcProvider(new JwksResolver());
        const connection: AuthProviderConnection = { connectionId:"oidc",connectionKey:"oidc",driverKey:"generic-oidc",publicConfig:{} };
        const transaction: AuthProviderTransaction = { ...tx(),connectionId:"oidc",context:{state:"state",nonce:"nonce",codeVerifier:"verifier",redirectUri:"https://app.test/callback",clientId:"auth0-client",issuer,authorizationEndpoint:issuer+"/authorize",tokenEndpoint:issuer+"/token",jwksUrl} };
        const response = (value: any) => ({data:{access_token:"fixture",token_type:"Bearer",id_token:jwt(keys,value)}} as any);
        try {
            post.mockResolvedValueOnce(response(claims));
            await expect(provider.complete(connection,transaction,{state:"state",code:"code"})).rejects.toThrow(/azp/);
            post.mockResolvedValueOnce(response({...claims,aud:"auth0-client",azp:"auth0-client",iat:undefined}));
            await expect(provider.complete(connection,transaction,{state:"state",code:"code"})).rejects.toThrow(/iat/);
            post.mockResolvedValueOnce(response({...claims,aud:"auth0-client",azp:"auth0-client",auth_time:now-120}));
            await expect(provider.complete({...connection,publicConfig:{maxAge:30}},transaction,{state:"state",code:"code"})).rejects.toThrow(/time|auth/);
        } finally { post.mockRestore(); }
    });

    it("starts direct Google code flow with fixed callback, state, nonce and PKCE", async () => {
        const get = jest.spyOn(axios, "get").mockResolvedValue({ data: { issuer: "https://accounts.google.com", authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth", token_endpoint: "https://oauth2.googleapis.com/token", jwks_uri: "https://www.googleapis.com/oauth2/v3/certs" } } as any);
        try {
            const provider = new GenericOidcProvider();
            const started = await provider.begin({ connectionId: "g1", connectionKey: "google", driverKey: "generic-oidc", publicConfig: googlePublicConfig({ clientId: "web.apps.googleusercontent.com", redirectUri: "https://api.example.com/api/auth/callback" }), secrets: { clientSecret: "private" } }, tx());
            const url = new URL(started.authorizationUrl!);
            expect(url.origin).toBe("https://accounts.google.com");
            expect(url.searchParams.get("redirect_uri")).toBe("https://api.example.com/api/auth/callback");
            expect(url.searchParams.get("response_type")).toBe("code");
            expect(url.searchParams.get("code_challenge_method")).toBe("S256");
            expect(url.searchParams.get("state")).toBeTruthy();
            expect(url.searchParams.get("nonce")).toBeTruthy();
            expect(started.transactionContext).toMatchObject({ googleIssuerAliasAllowed: true });
            expect(get).toHaveBeenCalledWith("https://accounts.google.com/.well-known/openid-configuration", expect.anything());
            expect(started.authorizationUrl).not.toContain("private");
        } finally { get.mockRestore(); }
    });

    it("creates Auth0 config as a generic OIDC connection", () => {
        const preset = createAuth0ConnectionPreset({ domain: "tenant.us.auth0.com", clientId: "client", redirectUri: "https://app.test/callback", audience: "https://api.test", connection: "tenant-users" });
        expect(preset.driverKey).toBe("generic-oidc");
        expect(preset.publicConfig.issuer).toBe("https://tenant.us.auth0.com/");
        expect(preset.publicConfig.connection).toBe("tenant-users");
        expect(preset.publicConfig).not.toHaveProperty("clientSecret");
    });

    it("passes only an administrator-fixed Auth0 connection to authorize", async () => {
        const provider = new GenericOidcProvider(new JwksResolver());
        const started = await provider.begin(
            {
                connectionId: "auth0-1",
                connectionKey: "auth0",
                driverKey: "generic-oidc",
                publicConfig: { issuer, clientId: "client", redirectUri: "https://app.test/callback", connection: "tenant-users" },
            },
            tx(),
        );
        const url = new URL(started.authorizationUrl!);
        expect(url.searchParams.get("connection")).toBe("tenant-users");
        expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    });

    it("rejects OIDC callback state, redirect and expiry before exchanging a code", async () => {
        const provider = new GenericOidcProvider(new JwksResolver());
        const connection: AuthProviderConnection = { connectionId: "oidc-1", connectionKey: "oidc", driverKey: "generic-oidc", publicConfig: {} };
        const context = { state: "expected", nonce: "nonce", codeVerifier: "verifier", redirectUri: "https://app.test/callback", clientId: "client", issuer: "https://issuer.test", authorizationEndpoint: "https://issuer.test/auth", tokenEndpoint: "https://issuer.test/token", jwksUrl };
        const validTx: AuthProviderTransaction = { transactionId: "tx", realmKey: "realm", connectionId: "oidc-1", driverKey: "generic-oidc", createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), context };
        await expect(provider.complete(connection, validTx, { state: "wrong", code: "code" })).rejects.toThrow("state");
        await expect(provider.complete(connection, validTx, { state: "expected", redirectUri: "https://evil.test/callback", code: "code" })).rejects.toThrow("redirect");
        await expect(provider.complete(connection, { ...validTx, expiresAt: new Date(0) }, { state: "expected", code: "code" })).rejects.toThrow(/exp|expired/);
    });

    it("performs strict-audience Auth0 SPA access-token exchange", async () => {
        const provider = new GenericOidcProvider(new JwksResolver());
        const connection: AuthProviderConnection = {
            connectionId: "auth0-1",
            connectionKey: "auth0",
            driverKey: "generic-oidc",
            publicConfig: { issuer: "https://tenant.us.auth0.com/", clientId: "client", redirectUri: "https://app.test/callback", jwksUrl, accessTokenAudience: "https://api.example" },
        };
        const accessToken = jwt(keys, { iss: "https://tenant.us.auth0.com/", aud: "https://api.example", sub: "auth0-user", exp: Math.floor(Date.now() / 1000) + 300 });
        const identity = await provider.completeAccessToken(connection, tx() as any, { accessToken });
        expect(identity.subject).toBe("auth0-user");
        await expect(provider.completeAccessToken(connection, tx() as any, { accessToken: jwt(keys, { iss: "https://tenant.us.auth0.com/", aud: "wrong", sub: "auth0-user", exp: Math.floor(Date.now() / 1000) + 300 }) })).rejects.toThrow(/aud/);
    });
});
