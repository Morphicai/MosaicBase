import { fixtureSources } from "./runtime-source.fixture";
import "./federation-test-runtime";
import { createPublicKey, createSign, generateKeyPairSync, KeyObject } from "crypto";
import { createServer, Server } from "http";
import { AuthProviderConnection, AuthProviderTransaction } from "@mosaic-base/auth-provider-contract";
import { AuthProviderRuntimeService } from "../auth-provider-runtime.service";
import { AuthProviderRegistry } from "../auth-provider-registry.service";
import { GenericOidcProvider } from "../generic-oidc.provider";
import { JwksResolver } from "../jwt-verifier";
import { SupabaseJwksProvider } from "../supabase.provider";

function signJwt(privateKey: KeyObject, claims: Record<string, unknown>): string {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    claims = { iat: Math.floor(Date.now() / 1000), ...claims };
    const header = encode({ alg: "RS256", typ: "JWT", kid: "fixture" });
    const body = encode(claims);
    const signer = createSign("RSA-SHA256");
    signer.update(`${header}.${body}`);
    signer.end();
    return `${header}.${body}.${signer.sign(privateKey).toString("base64url")}`;
}

describe("Provider Runtime fixture E2E", () => {
    let server: Server;
    let port: number;
    let oidcNonce = "";
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const publicJwk = createPublicKey(privateKey).export({ format: "jwk" }) as Record<string, unknown>;

    beforeAll(async () => {
        server = createServer(async (request, response) => {
            response.setHeader("content-type", "application/json");
            if (request.url === "/jwks") {
                response.end(JSON.stringify({ keys: [{ ...publicJwk, kid: "fixture", alg: "RS256", use: "sig" }] }));
                return;
            }
            if (request.url === "/oidc/.well-known/openid-configuration") {
                response.end(JSON.stringify({ issuer: `http://127.0.0.1:${port}/oidc`, authorization_endpoint: `http://127.0.0.1:${port}/authorize`, token_endpoint: `http://127.0.0.1:${port}/token`, jwks_uri: `http://127.0.0.1:${port}/jwks` }));
                return;
            }
            if (request.url === "/token") {
                await new Promise<void>((resolve) => request.resume().on("end", resolve));
                response.end(JSON.stringify({ access_token: "fixture-access", token_type: "Bearer", id_token: signJwt(privateKey, { iss: `http://127.0.0.1:${port}/oidc`, aud: "oidc-client", sub: "oidc-user", nonce: oidcNonce, exp: Math.floor(Date.now() / 1000) + 300, email: "oidc@example.com" }) }));
                return;
            }
            response.statusCode = 404;
            response.end(JSON.stringify({ error: "not_found" }));
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        port = (server.address() as any).port;
    });

    afterAll(async () => { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });

    it("exchanges OIDC and Supabase fixtures into directory users and platform sessions only", async () => {
        const realm = { realmId: "realm-1", realmKey: "fixture", identityDomainId: "domain-1", enabled: true } as any;
        const oidc = { connectionId: "oidc-1", connectionKey: "oidc", driverKey: "generic-oidc", enabled: true, publicConfig: { issuer: `http://127.0.0.1:${port}/oidc`, discoveryUrl: `http://127.0.0.1:${port}/oidc/.well-known/openid-configuration`, clientId: "oidc-client", redirectUri: "https://app.test/callback" } } as any;
        const supabase = { connectionId: "supabase-1", connectionKey: "supabase", driverKey: "supabase-jwks", enabled: true, publicConfig: { issuer: `http://127.0.0.1:${port}/supabase`, jwksUrl: `http://127.0.0.1:${port}/jwks`, audience: "authenticated" } } as any;
        const activeConnection = (where: any) => where.connectionKey === "supabase" || where.connectionId === "supabase-1" ? supabase : oidc;
        const connections: any = { findOne: jest.fn(async ({ where }: any) => activeConnection(where)) };
        const realms: any = { findOne: jest.fn(async () => realm) };
        const bindings: any = { findOne: jest.fn(async ({ where }: any) => ({ realmId: where.realmId, connectionId: activeConnection({ connectionKey: where.connectionId === "supabase-1" ? "supabase" : "oidc" }).connectionId, enabled: true, isDefault: true, displayOrder: 0 })), find: jest.fn(async ({ where }: any) => [{ realmId: where.realmId, connectionId: "oidc-1", enabled: true, isDefault: true, displayOrder: 0 }]) };
        const transactionRows = new Map<string, any>();
        const transactions: any = { create: jest.fn((input: any) => input), save: jest.fn(async (row: any) => { transactionRows.set(row.transactionId, row); return row; }), findOne: jest.fn(async ({ where }: any) => transactionRows.get(where.transactionId) || null), manager: { getRepository: jest.fn(() => ({ findOne: jest.fn(async ({ where }: any) => where?.applicationKey ? { applicationKey: where.applicationKey, enabled: true, completionPolicyRef: where.applicationKey === "admin-app" ? "admin-prebind" : "client-jit" } : null) })) } };
        const stateRows = new Map<string, any>();
        const providerStates = new Map<string, string>();
        const state: any = {
            getTransaction: jest.fn(async (id: string) => stateRows.get(id) || null), claimTransaction: jest.fn(async () => true), releaseTransaction: jest.fn(async () => undefined), putTransaction: jest.fn(async (id: string, value: any) => { stateRows.set(id, value); return true; }),
            consumeTransaction: jest.fn(async (id: string) => { const value = stateRows.get(id); stateRows.delete(id); return value || null; }),
            discardTransaction: jest.fn(async (id: string) => { stateRows.delete(id); }),
            putProviderState: jest.fn(async (state: string, id: string) => { if (providerStates.has(state)) return false; providerStates.set(state, id); return true; }),
            consumeProviderState: jest.fn(async (state: string) => { const value = providerStates.get(state); providerStates.delete(state); return value || null; }),
            discardProviderState: jest.fn(async (state: string) => { providerStates.delete(state); }),
        };
        const registry = new AuthProviderRegistry();
        registry.initialize([new GenericOidcProvider(new JwksResolver()), new SupabaseJwksProvider(new JwksResolver())]);
        const directory: any = { resolveOrCreate: jest.fn(async (identity: any) => ({ userId: identity.subject, username: null, status: "active" })) };
        const sessions: any = { issueFor: jest.fn(async (_user: any, _realm: any, connectionId: string) => ({ accessToken: `platform-${connectionId}`, refreshToken: "refresh", expiresIn: 60, sessionId: `sid-${connectionId}` })) };
        const service = new AuthProviderRuntimeService(connections, realms, bindings, transactions, registry, state, { resolve: jest.fn(async () => ({})) } as any, directory, sessions, fixtureSources({ resolve: jest.fn(async () => ({})) } as any), { establishSession: jest.fn() } as any);

        const oidcBegin = await service.begin("fixture", "oidc");
        oidcNonce = String((stateRows.get(oidcBegin.transactionId).context as any).nonce);
        const oidcState = String((stateRows.get(oidcBegin.transactionId).context as any).state);
        const oidcResult = await service.completeByProviderState(oidcState, { code: "fixture-code" });
        expect(oidcResult.tokens.accessToken).toBe("platform-oidc-1");
        await expect(service.completeByProviderState(oidcState, { code: "fixture-code" })).rejects.toThrow("already consumed");

        const supabaseBegin = await service.begin("fixture", "supabase");
        const token = signJwt(privateKey, { iss: `http://127.0.0.1:${port}/supabase`, aud: "authenticated", sub: "supabase-user", exp: Math.floor(Date.now() / 1000) + 300 });
        const supabaseResult = await service.complete(supabaseBegin.transactionId, { accessToken: token });
        expect(supabaseResult.tokens.accessToken).toBe("platform-supabase-1");
        expect(sessions.issueFor).toHaveBeenCalledTimes(2);
        expect(JSON.stringify(oidcResult)).not.toContain("fixture-code");
        expect(JSON.stringify(supabaseResult)).not.toContain(token);
    });
});
