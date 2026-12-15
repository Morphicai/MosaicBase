import "./federation-test-runtime";
import { createHmac } from "crypto";
import { createServer, Server } from "http";
import { SupabaseSocialProvider } from "../supabase-social.provider";
import { AuthProviderConnection, AuthProviderTransaction } from "@mosaic-base/auth-provider-contract";

const secret = "supabase-social-fixture-secret";
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("Supabase generic social PKCE", () => {
    let server: Server, issuer: string, token: string, user: any, requestBody: any;
    const connection = (): AuthProviderConnection => ({ connectionId: "c1", connectionKey: "sup-azure", driverKey: "supabase-social",
        publicConfig: { issuer, redirectUri: "http://127.0.0.1:8084/api/auth/callback", provider: "azure" }, secrets: { clientKey: "sb_publishable_fixture" } });
    function makeToken() {
        const now = Math.floor(Date.now() / 1000), header = encode({ alg: "HS256" }), claims = encode({ iss: issuer, aud: "authenticated", sub: "sup-user", iat: now, exp: now + 300 });
        return `${header}.${claims}.${createHmac("sha256", secret).update(`${header}.${claims}`).digest("base64url")}`;
    }
    beforeAll(async () => {
        server = createServer(async (req, res) => {
            res.setHeader("content-type", "application/json");
            if (req.url === "/auth/v1/token?grant_type=pkce") {
                const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk)); requestBody = JSON.parse(Buffer.concat(chunks).toString()); token = makeToken();
                res.end(JSON.stringify({ access_token: token, user })); return;
            }
            if (req.url === "/auth/v1/user") {
                const valid = req.headers.authorization === `Bearer ${token}` && req.headers.apikey === "sb_publishable_fixture";
                res.statusCode = valid ? 200 : 401; res.end(JSON.stringify(valid ? user : { error: "invalid" })); return;
            }
            res.statusCode = 404; res.end("{}");
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); issuer = `http://127.0.0.1:${(server.address() as any).port}/auth/v1`;
    });
    beforeEach(() => { user = { id: "sup-user", email: "azure@example.com", user_metadata: { full_name: "Azure User" }, identities: [{ provider: "azure" }] }; requestBody = null; });
    afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

    it("uses the selected provider as a generic redirect and returns a Supabase identity", async () => {
        const provider = new SupabaseSocialProvider(), c = connection(), started = await provider.begin(c), url = new URL(started.authorizationUrl);
        expect(url.searchParams.get("provider")).toBe("azure"); expect(url.searchParams.get("code_challenge")).toBeTruthy();
        expect(url.searchParams.get("scopes")).toBe("email");
        const tx: AuthProviderTransaction = { transactionId: "tx", realmKey: "shop", connectionId: "c1", driverKey: "supabase-social", createdAt: new Date(), expiresAt: new Date(Date.now() + 60000), context: started.transactionContext };
        const result = await provider.complete(c, tx, { code: "code", state: tx.context.state, accessToken: "browser-token-is-ignored" });
        expect(requestBody).toMatchObject({ auth_code: "code", code_verifier: tx.context.codeVerifier });
        expect(result).toMatchObject({ connectionId: "c1", issuer, subject: "sup-user", evidence: { protocol: "supabase-social-pkce", algorithm: "HS256" }, profile: { email: "azure@example.com", displayName: "Azure User" } });
        expect(JSON.stringify(result)).not.toContain("browser-token-is-ignored");
    });
    it("rejects a provider mismatch and an invalid transaction", async () => {
        const provider = new SupabaseSocialProvider(), c = connection(), started = await provider.begin(c), tx: AuthProviderTransaction = { transactionId: "tx", realmKey: "shop", connectionId: "c1", driverKey: "supabase-social", createdAt: new Date(), expiresAt: new Date(Date.now() + 60000), context: started.transactionContext };
        user = { ...user, identities: [{ provider: "github" }] };
        await expect(provider.complete(c, tx, { code: "code", state: tx.context.state })).rejects.toThrow("does not match");
        await expect(provider.complete(c, tx, { code: "code", state: "wrong" })).rejects.toThrow("transaction");
    });
});
