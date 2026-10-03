import "./federation-test-runtime";
import { createHmac } from "crypto";
import { createServer, Server } from "http";
import { SupabasePasswordProvider } from "../supabase-password.provider";
import { AuthProviderConnection, AuthProviderTransaction } from "@optimus/auth-provider-contract";

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("Supabase email/password Runtime", () => {
    let server: Server, issuer: string, token: string, user: any, requestBody: any;
    const connection = (): AuthProviderConnection => ({ connectionId: "c1", connectionKey: "sup-email", driverKey: "supabase-password",
        publicConfig: { issuer, redirectUri: "http://127.0.0.1:8084/api/auth/callback" }, secrets: { clientKey: "sb_publishable_fixture" } });
    function makeToken() {
        const now = Math.floor(Date.now() / 1000), header = encode({ alg: "HS256" }), claims = encode({ iss: issuer, aud: "authenticated", sub: "sup-user", iat: now, exp: now + 300 });
        return `${header}.${claims}.${createHmac("sha256", "fixture").update(`${header}.${claims}`).digest("base64url")}`;
    }
    beforeAll(async () => {
        server = createServer(async (req, res) => {
            res.setHeader("content-type", "application/json");
            if (req.url === "/auth/v1/token?grant_type=password") {
                const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk)); requestBody = JSON.parse(Buffer.concat(chunks).toString()); token = makeToken();
                res.end(JSON.stringify({ access_token: token, user })); return;
            }
            if (req.url === "/auth/v1/signup") {
                const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk)); requestBody = JSON.parse(Buffer.concat(chunks).toString());
                res.end(JSON.stringify({ user, session: null })); return;
            }
            if (req.url === "/auth/v1/user") {
                const valid = req.headers.authorization === `Bearer ${token}` && req.headers.apikey === "sb_publishable_fixture";
                res.statusCode = valid ? 200 : 401; res.end(JSON.stringify(valid ? user : { error: "invalid" })); return;
            }
            res.statusCode = 404; res.end("{}");
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); issuer = `http://127.0.0.1:${(server.address() as any).port}/auth/v1`;
    });
    beforeEach(() => { user = { id: "sup-user", email: "user@example.com", email_confirmed_at: "2026-10-03T00:00:00Z", user_metadata: { full_name: "Password User" } }; requestBody = null; });
    afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

    it("returns a generic credential form and verifies the Supabase user without exposing a token", async () => {
        const provider = new SupabasePasswordProvider(), c = connection(), started = await provider.begin(c, {} as any);
        expect(started.kind).toBe("credential-request"); expect(started.form?.fields.map(field => field.id)).toEqual(["identifier", "password"]);
        const tx: AuthProviderTransaction = { transactionId: "tx", realmKey: "shop", connectionId: "c1", driverKey: "supabase-password", createdAt: new Date(), expiresAt: new Date(Date.now() + 60000), context: {} };
        const result = await provider.complete(c, tx, { identifier: "user@example.com", password: "private-password" });
        expect(requestBody).toEqual({ email: "user@example.com", password: "private-password" });
        expect(result).toMatchObject({ connectionId: "c1", issuer, subject: "sup-user", evidence: { protocol: "supabase-password", algorithm: "HS256" }, profile: { email: "user@example.com", emailVerified: true } });
        expect(JSON.stringify(result)).not.toContain("private-password"); expect(JSON.stringify(result)).not.toContain(token);
    });

    it("returns verificationRequired when Supabase signup requires email confirmation", async () => {
        const provider = new SupabasePasswordProvider(), c = connection(), tx: AuthProviderTransaction = { transactionId: "tx", realmKey: "shop", connectionId: "c1", driverKey: "supabase-password", createdAt: new Date(), expiresAt: new Date(Date.now() + 60000), context: { operation: "signUp" } };
        await expect(provider.register?.(c, tx, { identifier: "new@example.com", password: "private-password" })).resolves.toMatchObject({ verificationRequired: true, provider: "supabase" });
        expect(requestBody).toEqual({ email: "new@example.com", password: "private-password" });
    });
});
