import { createPublicKey, createSign, generateKeyPairSync, KeyObject } from "crypto";
import { createServer, Server } from "http";
import { AuthProviderConnection, AuthProviderTransaction } from "@optimus/auth-provider-contract";
import { createAuth0ConnectionPreset } from "../auth0-preset";
import { GenericOidcProvider } from "../generic-oidc.provider";
import { SupabaseJwksProvider } from "../supabase.provider";
import { JwksResolver } from "../jwt-verifier";

function jwt(privateKey: KeyObject, claims: Record<string, unknown>, kid = "test-key", algorithm: "RS256" | "ES256" = "RS256"): string {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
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
        const token = jwt(keys, { iss: "https://project.supabase.co/auth/v1", aud: "authenticated", sub: "user-1", exp: Math.floor(Date.now() / 1000) + 300 });
        const identity = await provider.complete(connection, tx(), { accessToken: token });
        expect(identity.subject).toBe("user-1");
        const es256Token = jwt(es256Keys, { iss: "https://project.supabase.co/auth/v1", aud: "authenticated", sub: "es256-user", exp: Math.floor(Date.now() / 1000) + 300 }, "es256-key", "ES256");
        await expect(provider.complete(connection, tx(), { accessToken: es256Token })).resolves.toMatchObject({ subject: "es256-user" });
        await expect(provider.complete({ ...connection, publicConfig: { ...connection.publicConfig, algorithms: ["RS256"] } }, tx(), { accessToken: es256Token })).rejects.toThrow("algorithm");
        await expect(provider.complete(connection, tx(), { accessToken: jwt(keys, { iss: "https://project.supabase.co/auth/v1", aud: "wrong", sub: "user-1", exp: Math.floor(Date.now() / 1000) + 300 }) })).rejects.toThrow("audience");
        await expect(provider.complete({ ...connection, secrets: { signingSecret: "must-not-be-used" } }, tx(), { accessToken: token })).rejects.toThrow("shared signing");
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
        await expect(provider.complete(connection, { ...validTx, expiresAt: new Date(0) }, { state: "expected", code: "code" })).rejects.toThrow("expired");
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
        await expect(provider.completeAccessToken(connection, tx() as any, { accessToken: jwt(keys, { iss: "https://tenant.us.auth0.com/", aud: "wrong", sub: "auth0-user", exp: Math.floor(Date.now() / 1000) + 300 }) })).rejects.toThrow("audience");
    });
});
