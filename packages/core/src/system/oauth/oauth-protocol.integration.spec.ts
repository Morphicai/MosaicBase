import "reflect-metadata";
import express, { Express } from "express";
import { AddressInfo } from "node:net";
import { createServer, Server } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { OAuthAdapter } from "./oauth.adapter";
import { OAuthGrantEntity, OAuthModelEntity, OAuthQuotaEntity } from "./oauth.entity";
import { AUTH_SETUP_SCOPES, CONTENT_SCOPES, DEPLOY_SCOPES, DEPLOY_APPROVAL_SCOPE, BOOTSTRAP_SCOPES, SERVICE_ADMIN_SCOPE, SERVICE_SCOPES, MCP_SCOPES, OAuthService } from "./oauth.service";
import { OAuthLoginController } from "./oauth-login.controller";
import { OAuthController } from "./oauth.controller";
import { McpService } from "../mcp/mcp.service";
import { McpToolsRegistry } from "../mcp/mcp-tools.registry";
import { emitAdminSourceChanged, emitAdminCredentialChanged } from "../auth/auth-events";

const VERIFIER = "integration-test-verifier-with-sufficient-length";
const CHALLENGE = "ZniAxJrgAzqx-QfgVGzDjx5WQzgGoLPv08VloFIeUL0";

describe("OAuth protocol integration", () => {
    jest.setTimeout(30000);
    let connection: Connection;
    let server: Server;
    let app: Express;
    let base: string;
    let publicIssuer: string;
    let oauth: OAuthService;
    let adapter: OAuthAdapter;
    let capturedSource: any;
    let sourceCurrent: boolean;
    let accessTokenTtl: number;
    let user: any;
    let mcpService: McpService;
    const cookies = new Map<string, string>();

    beforeEach(async () => {
        cookies.clear();
        capturedSource = undefined;
        sourceCurrent = true;
        accessTokenTtl = expect.getState().currentTestName.includes("naturally expired") ? 1 : 3600;
        connection = await createConnection({
            name: randomUUID(), type: "better-sqlite3", database: ":memory:", entities: [OAuthModelEntity, OAuthGrantEntity, OAuthQuotaEntity], synchronize: true,
        });
        adapter = new OAuthAdapter(connection.getRepository(OAuthModelEntity), connection.getRepository(OAuthGrantEntity), connection.getRepository(OAuthQuotaEntity));
        app = express();
        server = createServer(app);
        const listening = once(server, "listening");
        server.listen(0, "127.0.0.1");
        await listening;
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const crossOrigin = expect.getState().currentTestName.includes("signed interaction cookie");
        publicIssuer = expect.getState().currentTestName.includes("HTTPS metadata") ? "https://public.example.com" : crossOrigin ? "https://portal.example.com" : base;
        user = { id: "1", account: "admin", fullName: "Admin", email: "", credentialVersion: 0, mustChangePassword: false, status: 1, perms: ["*"] };
        const config = { get: (key: string) => ({
            MOSAIC_OAUTH_ISSUER: publicIssuer,
            MOSAIC_MCP_RESOURCE_URL: `${publicIssuer}/mcp`,
            MOSAIC_OAUTH_JWKS_PATH: `${process.env.TMPDIR ?? "/tmp"}/mosaic-oauth-test-${process.pid}-${randomUUID()}.json`,
            MOSAIC_ADMIN_PUBLIC_URL: crossOrigin ? "https://admin.example.com" : base,
            MOSAIC_OAUTH_INTERACTION_COOKIE_DOMAIN: crossOrigin ? "example.com" : undefined,
            MOSAIC_OAUTH_ACCESS_TOKEN_TTL: String(accessTokenTtl),
            "jwt.secretkey": "integration-only-signing-secret-with-enough-length",
        } as Record<string, string>)[key] };
        oauth = new OAuthService(adapter, config as any, { validateUser: async () => user } as any, { isCurrent: async () => sourceCurrent, capture: () => capturedSource } as any);
        const interactions = new OAuthLoginController(oauth,
            { verifyToken: async () => ({ id: "1", purpose: "normal" }) } as any,
            { read: async () => ({ authMethod: "password" }) } as any);
        mcpService = new McpService(new McpToolsRegistry(), { log: async () => undefined } as any, oauth, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
        app.use("/mcp", mcpService.bearerMiddleware());
        app.post("/mcp", (_req, res) => { res.status(204).end(); });
        app.use(oauth.protocolMiddleware());
        const oauthController = new OAuthController(oauth);
        app.get("/.well-known/oauth-protected-resource", (_req, res) => res.json(oauthController.resourceMetadata()));
        app.get("/oauth/interaction/:uid", (req, res) => void interactions.page(req, res));
        app.post("/oauth/interaction/:uid/session", express.urlencoded({ extended: true }), (req, res) => void interactions.session(req, res));
        app.post("/oauth/interaction/:uid/consent", express.urlencoded({ extended: true }), (req, res) => void interactions.consent(req, res, req.body));
        app.use(express.json());
    });

    afterEach(async () => {
        oauth?.onModuleDestroy();
        if (server?.listening) {
            (server as any).closeAllConnections();
            await new Promise<void>(resolve => server.close(() => resolve()));
        }
        if (connection?.isConnected) await connection.close();
    });

    async function request(path: string, init: RequestInit = {}): Promise<Response> {
        const headers = new Headers(init.headers);
        headers.set("connection", "close");
        if (cookies.size) headers.set("cookie", [...cookies].map(([key, value]) => `${key}=${value}`).join("; "));
        const response = await fetch(path.startsWith("http") ? path : base + path, { signal: AbortSignal.timeout(5000), ...init, headers, redirect: "manual" });
        for (const value of (response.headers as any).getSetCookie()) {
            const [pair] = value.split(";");
            const index = pair.indexOf("=");
            cookies.set(pair.slice(0, index), pair.slice(index + 1));
        }
        return response;
    }

    async function register(clientName: string): Promise<string> {
        return (await registerDetails(clientName)).client_id;
    }

    async function registerDetails(clientName: string): Promise<any> {
        const response = await request("/oauth/register", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ client_name: clientName, redirect_uris: ["http://127.0.0.1:19090/callback"], scope: ["openid", ...MCP_SCOPES].join(" ") }),
        });
        expect(response.status).toBe(201);
        const body = await response.json();
        return body;
    }

    async function authorize(clientId: string, requestedScopes: readonly string[] = CONTENT_SCOPES): Promise<{ code: string; tokens: any }> {
        const query = new URLSearchParams({
            client_id: clientId, redirect_uri: "http://127.0.0.1:19090/callback", response_type: "code",
            scope: ["openid", ...requestedScopes].join(" "), resource: `${base}/mcp`,
            code_challenge: CHALLENGE, code_challenge_method: "S256", state: "integration-state",
        });
        const authorization = await request(`/oauth/authorize?${query}`);
        if (authorization.status !== 303) throw new Error(`authorization failed ${authorization.status}: ${await authorization.text()}`);
        expect([authorization.status, "authorization redirect"]).toEqual([303, "authorization redirect"]);
        const interaction = authorization.headers.get("location")!;
        const loginPage = await request(interaction);
        expect([loginPage.status, "admin handoff redirect"]).toEqual([303, "admin handoff redirect"]);
        expect(loginPage.headers.get("location")).toBe(`${base}/oauth/interaction/${interaction.split("/").pop()}`);
        const login = await request(`${interaction}/session`, { method: "POST", headers: { authorization: "Bearer existing-admin-session" } });
        expect([login.status, "interaction login"]).toEqual([303, "interaction login"]);
        const consentRedirect = await request(login.headers.get("location")!);
        expect([consentRedirect.status, "consent interaction redirect"]).toEqual([303, "consent interaction redirect"]);
        const consentInteraction = consentRedirect.headers.get("location")!;
        const consent = await request(consentInteraction);
        expect([consent.status, "consent page"]).toEqual([200, "consent page"]);
        const consentHtml = await consent.text();
        expect(consentHtml).toContain(clientId);
        expect(consentHtml).toContain("http://127.0.0.1:19090/callback");
        expect(consentHtml.includes("读取内容")).toBe(requestedScopes.includes("platform:content:read"));
        expect(consentHtml.includes("定义内容模型")).toBe(requestedScopes.includes("platform:content-model:define"));
        expect(consentHtml).toContain('class="scope-list"');
        expect(consentHtml.includes("修改站点配置")).toBe(requestedScopes.includes("platform:site:write"));
        expect(consentHtml.includes("读取部署资源")).toBe(requestedScopes.includes("platform:deploy:read"));
        expect(consentHtml.includes("管理应用部署")).toBe(requestedScopes.includes("platform:deploy:write"));
        expect(consentHtml.includes("仅可按独立 bind 例外绑定已授权仓库")).toBe(requestedScopes.includes("platform:deploy:write"));
        expect(consentHtml.includes("批准应用交付")).toBe(requestedScopes.includes(DEPLOY_APPROVAL_SCOPE));
        expect(consentHtml.includes("部署集成和 Portal 应用声明候选")).toBe(requestedScopes.includes(DEPLOY_APPROVAL_SCOPE));
        expect(consentHtml.includes("初始化仓库连接和部署目标（高风险）")).toBe(requestedScopes.includes("platform:deploy:bootstrap"));
        expect(consentHtml.includes("登记基础设施凭据、配置仓库连接，以及创建、探测和启用部署目标")).toBe(requestedScopes.includes("platform:deploy:bootstrap"));
        expect(consentHtml.includes("读取服务与域名配置")).toBe(requestedScopes.includes("platform:service:read"));
        expect(consentHtml.includes("管理服务与域名映射")).toBe(requestedScopes.includes("platform:service:write"));
        expect(consentHtml.includes("管理域名站点身份与同源管理应用（高风险）")).toBe(requestedScopes.includes(SERVICE_ADMIN_SCOPE));
        const accepted = await request(`${consentInteraction}/consent`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=accept" });
        expect([accepted.status, "consent submit"]).toEqual([303, "consent submit"]);
        const callback = await request(accepted.headers.get("location")!);
        expect([callback.status, "client callback"]).toEqual([303, "client callback"]);
        const target = new URL(callback.headers.get("location")!);
        expect(target.searchParams.get("state")).toBe("integration-state");
        const code = target.searchParams.get("code")!;
        const exchanged = await token({ grant_type: "authorization_code", code, redirect_uri: "http://127.0.0.1:19090/callback", client_id: clientId, code_verifier: VERIFIER });
        expect(exchanged.response.status).toBe(200);
        return { code, tokens: exchanged.body };
    }

    async function token(parameters: Record<string, string>): Promise<{ response: Response; body: any }> {
        const response = await request("/oauth/token", {
            method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(parameters).toString(),
        });
        return { response, body: await response.json() };
    }

    async function introspect(clientId: string, value: string): Promise<any> {
        const response = await request("/oauth/introspect", {
            method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: value, client_id: clientId }).toString(),
        });
        expect(response.status).toBe(200);
        return response.json();
    }

    it("accepts the advertised openid scope during dynamic registration", async () => {
        const client = await registerDetails("trellis-openid");
        expect(client.client_id).toBeTruthy();
        expect(client.redirect_uris).toEqual(["http://127.0.0.1:19090/callback"]);
        const rejected = await request("/oauth/register", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ client_name: "unsupported-scope", redirect_uris: ["http://127.0.0.1:19090/callback"], scope: "platform:content:publish" }),
        });
        expect(rejected.status).toBe(400);
        expect((await rejected.json()).error).toBe("invalid_client_metadata");
    });

    it("rejects cross-client introspection and revokes grants on concurrent code exchange", async () => {
        const clientA = await register("client-a");
        const clientB = await register("client-b");
        const { code, tokens } = await authorize(clientA);
        expect((await introspect(clientA, tokens.access_token)).active).toBe(true);
        expect((await introspect(clientB, tokens.access_token)).active).toBe(false);
        await request("/oauth/revoke", {
            method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token: tokens.access_token, client_id: clientB }).toString(),
        });
        expect((await introspect(clientA, tokens.access_token)).active).toBe(true);

        const replayed = await Promise.all([
            token({ grant_type: "authorization_code", code, redirect_uri: "http://127.0.0.1:19090/callback", client_id: clientA, code_verifier: VERIFIER }),
            token({ grant_type: "authorization_code", code, redirect_uri: "http://127.0.0.1:19090/callback", client_id: clientA, code_verifier: VERIFIER }),
        ]);
        for (const result of replayed) {
            expect(result.response.status).toBe(400);
            expect(result.body.error).toBe("invalid_grant");
        }
        expect((await introspect(clientA, tokens.access_token)).active).toBe(false);
    });

    it("rejects non-OAuth token families and missing token type at MCP", async () => {
        const client = await register("mcp-client");
        const { tokens } = await authorize(client);
        const accepted = await request("/mcp", { method: "POST", headers: { authorization: `Bearer ${tokens.access_token}` } });
        expect(accepted.status).toBe(204);
        for (const value of ["invalid", "admin-jwt", "embed-jwt", "service-token", tokens.refresh_token, tokens.id_token]) {
            const rejected = await request("/mcp", { method: "POST", headers: { authorization: `Bearer ${value}` } });
            expect(rejected.status).toBe(401);
            expect(rejected.headers.get("www-authenticate")).toContain("resource_metadata=");
        }
        const row = await (adapter as any).models.findOne({ where: { kind: "AccessToken", id: tokens.access_token } });
        const payload = JSON.parse(row.payload);
        delete payload.extra.type;
        row.payload = JSON.stringify(payload);
        await (adapter as any).models.save(row);
        expect(await oauth.verifyAccessToken(tokens.access_token)).toBeNull();
    });

    it("rejects access, refresh and introspection after client revocation", async () => {
        const client = await register("revoked-client");
        const { tokens } = await authorize(client);
        const observer = await register("revocation-observer");
        await adapter.revokeClient(client);
        const mcp = await request("/mcp", { method: "POST", headers: { authorization: `Bearer ${tokens.access_token}` } });
        expect(mcp.status).toBe(401);
        expect((await introspect(observer, tokens.access_token)).active).toBe(false);
        expect([400, 401]).toContain((await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client })).response.status);
    });

    it("fails closed when an SSO source is no longer current", async () => {
        capturedSource = { connectionId: "c1", realmId: "r1", adminIdentityId: "identity-1", connectionSessionVersion: 1, bindingSessionVersion: 1, integrationSessionVersion: 1 };
        const client = await register("sso-source-client");
        const { tokens } = await authorize(client);
        sourceCurrent = false;
        expect((await request("/mcp", { method: "POST", headers: { authorization: `Bearer ${tokens.access_token}` } })).status).toBe(401);
        expect((await introspect(client, tokens.access_token)).active).toBe(false);
        expect((await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client })).response.status).toBe(400);
    });

    it("revokes SSO grants when a source change event is committed", async () => {
        capturedSource = { connectionId: "c1", realmId: "r1", adminIdentityId: "identity-1", connectionSessionVersion: 1, bindingSessionVersion: 1, integrationSessionVersion: 1 };
        const client = await register("sso-event-client");
        const { tokens } = await authorize(client);
        emitAdminSourceChanged({ connectionId: "c1" });
        for (let attempt = 0; attempt < 20; attempt++) {
            const rows = await (adapter as any).grants.find();
            if (rows.every((row: any) => row.revoked)) break;
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        const rows = await (adapter as any).grants.find();
        expect(rows.every((row: any) => row.revoked)).toBe(true);
        expect((await request("/mcp", { method: "POST", headers: { authorization: `Bearer ${tokens.access_token}` } })).status).toBe(401);
    });

    it("revokes access and refresh when the credential version changes", async () => {
        const client = await register("credential-client");
        const { tokens } = await authorize(client);
        user.credentialVersion++;
        emitAdminCredentialChanged("1", "password");
        for (let attempt = 0; attempt < 20; attempt++) {
            const rows = await (adapter as any).grants.find();
            if (rows.every((row: any) => row.revoked)) break;
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        expect((await request("/mcp", { method: "POST", headers: { authorization: `Bearer ${tokens.access_token}` } })).status).toBe(401);
        expect((await introspect(client, tokens.access_token)).active).toBe(false);
        expect((await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client })).response.status).toBe(400);
    });

    it.each(["reset", "status", "logout-all"])("revokes access and refresh after %s", async reason => {
        const client = await register(`credential-${reason}`);
        const { tokens } = await authorize(client);
        user.credentialVersion++;
        emitAdminCredentialChanged("1", reason as any);
        for (let attempt = 0; attempt < 20; attempt++) {
            const rows = await (adapter as any).grants.find();
            if (rows.every((row: any) => row.revoked)) break;
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        expect((await request("/mcp", { method: "POST", headers: { authorization: `Bearer ${tokens.access_token}` } })).status).toBe(401);
        expect((await introspect(client, tokens.access_token)).active).toBe(false);
        expect((await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client })).response.status).toBe(400);
    });

    it("rejects a naturally expired access token and refreshes a live grant", async () => {
        const client = await register("expiry-client");
        const { tokens } = await authorize(client);
        await new Promise(resolve => setTimeout(resolve, 1200));
        expect((await request("/mcp", { method: "POST", headers: { authorization: `Bearer ${tokens.access_token}` } })).status).toBe(401);
        const refreshed = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client });
        expect(refreshed.response.status).toBe(200);
        expect((await request("/mcp", { method: "POST", headers: { authorization: `Bearer ${refreshed.body.access_token}` } })).status).toBe(204);
    });

    it("keeps a signed interaction cookie across explicit sibling origins", async () => {
        const client = await register("cross-origin-admin");
        const query = new URLSearchParams({
            client_id: client, redirect_uri: "http://127.0.0.1:19090/callback", response_type: "code",
            scope: ["openid", ...CONTENT_SCOPES].join(" "), resource: `${publicIssuer}/mcp`,
            code_challenge: CHALLENGE, code_challenge_method: "S256", state: "cross-origin-state",
        });
        const authorization = await request(`/oauth/authorize?${query}`);
        expect(authorization.status).toBe(303);
        const interaction = authorization.headers.get("location")!;
        expect(interaction).toMatch(/^\/oauth\/interaction\//);
        const loginPage = await request(interaction);
        expect(loginPage.status).toBe(303);
        const target = loginPage.headers.get("location")!;
        expect(target).toMatch(/^https:\/\/admin\.example\.com\/oauth\/interaction\//);
        const location = new URL(target);
        expect(location.origin).toBe("https://admin.example.com");
        const responseCookies: string[] = (authorization.headers as any).getSetCookie();
        const interactionCookies = responseCookies.filter(value => /^_interaction(?:\.sig)?=/.test(value));
        const resumeCookie = responseCookies.find(value => value.startsWith("_interaction_resume="));
        expect(interactionCookies).toHaveLength(2);
        for (const value of interactionCookies) expect(value).toMatch(/domain=example\.com/i);
        expect(resumeCookie).toBeTruthy();
        expect(resumeCookie).not.toMatch(/domain=/i);

        // Simulate the Admin BFF: it forwards only the shared interaction cookies,
        // not the Portal host-only resume cookie.
        cookies.clear();
        const uid = location.pathname.split("/").pop()!;
        const session = await request(`/oauth/interaction/${uid}/session`, {
            method: "POST",
            headers: {
                authorization: "Bearer existing-admin-session",
                cookie: interactionCookies.map(value => value.split(";")[0]).join("; "),
            },
        });
        expect(session.status).toBe(303);
    });

    it("keeps HTTPS metadata endpoints on the configured public origin", async () => {
        const response = await request("/.well-known/oauth-authorization-server");
        expect(response.status).toBe(200);
        const body = await response.json();
        for (const key of ["issuer", "authorization_endpoint", "token_endpoint", "registration_endpoint", "jwks_uri", "introspection_endpoint", "revocation_endpoint"]) {
            expect(body[key]).toMatch(/^https:\/\/public\.example\.com(?:\/|$)/);
        }
    });

    it("publishes all content, site, deployment and authentication scopes in OAuth metadata", async () => {
        const response = await request("/.well-known/oauth-authorization-server");
        expect(response.status).toBe(200);
        const body = await response.json();
        for (const scope of MCP_SCOPES) expect(body.scopes_supported).toContain(scope);
        expect(body.scopes_supported).toEqual(expect.arrayContaining([...DEPLOY_SCOPES, ...BOOTSTRAP_SCOPES, ...AUTH_SETUP_SCOPES]));
        expect(body.scopes_supported).toEqual(expect.arrayContaining([...SERVICE_SCOPES, SERVICE_ADMIN_SCOPE]));
        expect(MCP_SCOPES).toHaveLength(15);
        const resource = await request("/.well-known/oauth-protected-resource");
        expect(resource.status).toBe(200);
        expect((await resource.json()).scopes_supported).toEqual(body.scopes_supported.filter((scope: string) => scope !== "openid"));
        for (const key of ["authorization_endpoint", "token_endpoint", "registration_endpoint", "jwks_uri", "introspection_endpoint", "revocation_endpoint"]) {
            expect(body[key]).toMatch(new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`));
        }
    });

    it("grants deploy scopes only after explicit consent and never implies read from write", async () => {
        const writeClient = await register("deploy-write-client");
        const writeOnly = await authorize(writeClient, ["platform:deploy:write"]);
        const writeState = await introspect(writeClient, writeOnly.tokens.access_token);
        expect(writeState.scope.split(" ")).toContain("platform:deploy:write");
        expect(writeState.scope.split(" ")).not.toContain("platform:deploy:read");
        expect((await oauth.verifyAccessToken(writeOnly.tokens.access_token))?.scopes).toEqual(["platform:deploy:write"]);

        cookies.clear();
        const fullClient = await register("deploy-full-client");
        const full = await authorize(fullClient, DEPLOY_SCOPES);
        const fullState = await introspect(fullClient, full.tokens.access_token);
        expect(fullState.scope.split(" ")).toEqual(expect.arrayContaining([...DEPLOY_SCOPES]));
        expect((await oauth.verifyAccessToken(full.tokens.access_token))?.scopes).toEqual(expect.arrayContaining([...DEPLOY_SCOPES]));
    });

    it("issues an independent approval scope only when explicitly consented", async () => {
        const client = await register("approval");
        const approved = await authorize(client, [DEPLOY_APPROVAL_SCOPE]);
        expect((await oauth.verifyAccessToken(approved.tokens.access_token))?.scopes).toEqual([DEPLOY_APPROVAL_SCOPE]);
    });

    it("grants bootstrap independently without implying deployment read or write", async () => {
        const client = await register("deploy-bootstrap-client");
        const bootstrap = await authorize(client, BOOTSTRAP_SCOPES);
        const state = await introspect(client, bootstrap.tokens.access_token);
        expect(state.scope.split(" ")).toEqual(expect.arrayContaining([...BOOTSTRAP_SCOPES]));
        expect(state.scope.split(" ")).not.toContain("platform:deploy:read");
        expect(state.scope.split(" ")).not.toContain("platform:deploy:write");
        expect((await oauth.verifyAccessToken(bootstrap.tokens.access_token))?.scopes).toEqual([...BOOTSTRAP_SCOPES]);

        cookies.clear();
        const writeClient = await register("deploy-write-without-bootstrap");
        const writeOnly = await authorize(writeClient, ["platform:deploy:write"]);
        const writeState = await introspect(writeClient, writeOnly.tokens.access_token);
        expect(writeState.scope.split(" ")).not.toContain("platform:deploy:bootstrap");
        expect((await oauth.verifyAccessToken(writeOnly.tokens.access_token))?.scopes).toEqual(["platform:deploy:write"]);
        const writeTools = (await mcpService.listTools(writeOnly.tokens.access_token)).map(tool => tool.name);
        const setupNames = ["deploy_get_setup_catalog", "deploy_start_setup", "deploy_get_setup", "deploy_advance_setup",
            "deploy_list_repository_connections", "deploy_list_repository_namespaces", "deploy_discover_repositories", "deploy_bind_repository",
            "deploy_get_repository_connection", "deploy_manage_repository_connection", "deploy_manage_repository"];
        expect(writeTools.filter(name => setupNames.includes(name))).toEqual(["deploy_bind_repository", "deploy_manage_repository"]);
        await expect(mcpService.callTool(writeOnly.tokens.access_token, "deploy_manage_repository_connection", {}))
            .rejects.toThrow("insufficient_scope");
        const bootstrapTools = (await mcpService.listTools(bootstrap.tokens.access_token)).map(tool => tool.name);
        expect(bootstrapTools).toEqual(setupNames);
        const lifecycleWrites = ["deploy_register_application", "deploy_trigger_deployment", "deploy_start_application",
            "deploy_stop_application", "deploy_restart_application", "deploy_list_deployments"];
        for (const name of lifecycleWrites)
            await expect(mcpService.callTool(bootstrap.tokens.access_token, name, {})).rejects.toThrow("insufficient_scope");
        await expect(mcpService.callTool(bootstrap.tokens.access_token, "deploy_list_targets", {})).rejects.toThrow("insufficient_scope");
        await expect(mcpService.callTool(bootstrap.tokens.access_token, "deploy_trigger_deployment", {})).rejects.toThrow("insufficient_scope");
    });

    it("does not expose or execute deploy tools for an existing content token", async () => {
        const client = await register("legacy-content-client");
        const { tokens } = await authorize(client, CONTENT_SCOPES);
        const tools = await mcpService.listTools(tokens.access_token);
        expect(tools.some(tool => tool.name.startsWith("deploy_"))).toBe(false);
        await expect(mcpService.callTool(tokens.access_token, "deploy_list_targets", {})).rejects.toThrow("insufficient_scope");
    });

    it("grants site scopes only after explicit consent", async () => {
        const client = await register("site-scope-client");
        const contentOnly = await authorize(client);
        const contentState = await introspect(client, contentOnly.tokens.access_token);
        expect(contentState.scope).not.toContain("platform:site:read");
        expect(contentState.scope).not.toContain("platform:site:write");
        const elevatedClient = await register("site-scope-elevated-client");
        cookies.clear();
        const elevated = await authorize(elevatedClient, MCP_SCOPES);
        const elevatedState = await introspect(elevatedClient, elevated.tokens.access_token);
        expect(elevatedState.scope).toContain("platform:site:read");
        expect(elevatedState.scope).toContain("platform:site:write");
    });

    it("keeps DCR management URLs public and releases quota on self-delete", async () => {
        const registered = await registerDetails("self-delete-client");
        expect(registered.registration_client_uri).toMatch(new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`));
        expect((await (adapter as any).quotas.findOne({ where: { id: "clients" } })).clientCount).toBe(1);
        const deleted = await request(registered.registration_client_uri, { method: "DELETE", headers: { authorization: `Bearer ${registered.registration_access_token}` } });
        expect(deleted.status).toBe(204);
        expect((await (adapter as any).quotas.findOne({ where: { id: "clients" } })).clientCount).toBe(0);
        expect((await (adapter as any).models.findOne({ where: { kind: "Client", id: registered.client_id } }))).toBeFalsy();
        expect((await registerDetails("after-delete-client")).client_id).toBeDefined();
    });

    it("compensates a database failure after refresh rotation by revoking the grant", async () => {
        const client = await register("rotation-failure-client");
        const { tokens } = await authorize(client);
        const original = (adapter as any).upsert.bind(adapter);
        (adapter as any).upsert = async (kind: string, ...args: any[]) => {
            if (kind === "AccessToken") throw new Error("injected access-token write failure");
            return original(kind, ...args);
        };
        const failed = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client });
        expect(failed.response.status).toBe(500);
        expect((await introspect(client, tokens.access_token)).active).toBe(false);
        expect((await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client })).response.status).toBe(400);
    });

    it("allows one concurrent refresh and revokes the resulting grant on replay", async () => {
        const client = await register("refresh-client");
        const { tokens } = await authorize(client);
        const results = await Promise.all([
            token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client }),
            token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client }),
        ]);
        expect(results.filter(result => result.response.status === 200)).toHaveLength(1);
        const failed = results.find(result => result.response.status !== 200)!;
        expect(failed.response.status).toBe(400);
        expect(failed.body.error).toBe("invalid_grant");
        const winner = results.find(result => result.response.status === 200)!;
        expect((await introspect(client, winner.body.access_token)).active).toBe(false);
    });
});
