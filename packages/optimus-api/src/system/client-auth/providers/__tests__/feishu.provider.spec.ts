import { createServer, Server, IncomingMessage } from "http";
import { BadRequestException, Logger, ServiceUnavailableException } from "@nestjs/common";
import { AuthProviderConnection, AuthProviderTransaction } from "@mosaic-base/auth-provider-contract";
import { FeishuWebProvider } from "../feishu.provider";

function transaction(): AuthProviderTransaction {
    return { transactionId: "tx-feishu", realmKey: "console", connectionId: "feishu-1", driverKey: "feishu-web", createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), context: { state: "feishu-state-1" } };
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString("utf8");
    return raw ? JSON.parse(raw) : {};
}

describe("FeishuWebProvider", () => {
    let server: Server;
    let apiBaseUrl: string;
    let failureStep: "app_token" | "user_token" | "userinfo" | null;
    let omitUnionId: boolean;
    let emailValue: string | null;

    beforeAll(async () => {
        server = createServer(async (request, response) => {
            response.setHeader("content-type", "application/json");
            const url = new URL(request.url || "/", "http://fixture");
            if (url.pathname === "/open-apis/auth/v3/app_access_token/internal") {
                const body = await readBody(request);
                if (body.app_secret !== "app-secret-not-returned") { response.statusCode = 400; response.end("{}"); return; }
                if (failureStep === "app_token") { response.end(JSON.stringify({ code: 99991663, msg: "app secret invalid (upstream detail not returned)" })); return; }
                response.end(JSON.stringify({ code: 0, app_access_token: "t-app-not-returned" }));
                return;
            }
            if (url.pathname === "/open-apis/authen/v1/access_token") {
                if (request.headers.authorization !== "Bearer t-app-not-returned") { response.statusCode = 401; response.end("{}"); return; }
                const body = await readBody(request);
                if (body.grant_type !== "authorization_code" || body.code !== "fs-code") { response.statusCode = 400; response.end("{}"); return; }
                if (failureStep === "user_token") { response.end(JSON.stringify({ code: 20028, msg: "code expired (upstream detail not returned)" })); return; }
                // 真实飞书 v1 authen 形态:业务字段包在 data 里(live 验收实证,勿改平铺)。
                response.end(JSON.stringify({ code: 0, msg: "success", data: { access_token: "t-user-not-returned", token_type: "Bearer", expires_in: 7140 } }));
                return;
            }
            if (url.pathname === "/open-apis/authen/v1/user_info") {
                if (request.headers.authorization !== "Bearer t-user-not-returned") { response.statusCode = 401; response.end("{}"); return; }
                if (failureStep === "userinfo") { response.end(JSON.stringify({ code: 99991672, msg: "token invalid (upstream detail not returned)" })); return; }
                response.end(JSON.stringify({ code: 0, msg: "success", data: { name: "平台管理员", open_id: "ou_open_1", ...(omitUnionId ? {} : { union_id: "ou_union_1" }), ...(emailValue ? { email: emailValue } : {}) } }));
                return;
            }
            response.statusCode = 404;
            response.end(JSON.stringify({ code: 404 }));
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        apiBaseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
    });

    afterAll(async () => { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });

    beforeEach(() => { failureStep = null; omitUnionId = false; emailValue = null; });

    const connection = (extra: Record<string, unknown> = {}): AuthProviderConnection => ({
        connectionId: "feishu-1",
        connectionKey: "feishu-admin",
        driverKey: "feishu-web",
        publicConfig: { appId: "cli_fixture_app", redirectUri: "http://127.0.0.1/api/auth/callback", apiBaseUrl, ...extra },
        secrets: { appSecret: "app-secret-not-returned" },
    });

    it("runs the full code flow server-side and emits a union_id identity without echoing secrets or tokens", async () => {
        const provider = new FeishuWebProvider();
        const started = await provider.begin(connection(), transaction());
        expect(started.mode).toBe("redirect");
        const authorize = new URL(started.authorizationUrl!);
        expect(authorize.origin + authorize.pathname).toBe("https://open.feishu.cn/open-apis/authen/v1/index");
        expect(authorize.searchParams.get("app_id")).toBe("cli_fixture_app");
        expect(started.authorizationUrl).not.toContain("app-secret-not-returned");
        expect(typeof started.transactionContext?.state).toBe("string");

        const identity = await provider.complete(connection(), transaction(), { code: "fs-code", state: "feishu-state-1" });
        expect(identity.issuer).toBe("https://open.feishu.cn");
        expect(identity.subject).toBe("ou_union_1");
        expect(identity.evidence.protocol).toBe("feishu-web-code");
        const output = JSON.stringify(identity);
        expect(output).not.toContain("app-secret-not-returned");
        expect(output).not.toContain("t-app-not-returned");
        expect(output).not.toContain("t-user-not-returned");
    });

    it("emits a verifiedEmail proof when the app is granted email read permission (feishu-live-verification)", async () => {
        const provider = new FeishuWebProvider();
        emailValue = "admin@corp.example";
        const identity = await provider.complete(connection(), transaction(), { code: "fs-code", state: "feishu-state-1" });
        expect(identity.verifiedEmail).toMatchObject({
            value: "admin@corp.example",
            source: "feishu-tenant-email",
            method: "feishu-userinfo",
            upstreamIssuer: "https://open.feishu.cn",
            upstreamSubject: "ou_union_1",
        });
        // 证明引用不含任何令牌/凭据
        expect(JSON.stringify(identity.verifiedEmail)).not.toContain("t-user-not-returned");
        expect(JSON.stringify(identity.verifiedEmail)).not.toContain("app-secret-not-returned");
    });

    it("emits no verifiedEmail proof (and no error) when the app lacks email permission", async () => {
        const provider = new FeishuWebProvider();
        emailValue = null;
        const identity = await provider.complete(connection(), transaction(), { code: "fs-code", state: "feishu-state-1" });
        expect(identity.subject).toBe("ou_union_1");
        expect(identity.verifiedEmail).toBeUndefined();
    });

    it("admits its own email proof at the runtime evidence gate and rejects tampered proofs", async () => {
        const provider = new FeishuWebProvider();
        emailValue = "admin@corp.example";
        // 运行期闸口(auth-provider-runtime.service)先查 identityEvidenceSources 再调 validateIdentityEvidence
        expect(provider.identityEvidenceSources?.(connection())?.email).toContain("feishu-tenant-email");
        const identity = await provider.complete(connection(), transaction(), { code: "fs-code", state: "feishu-state-1" });
        expect(() => provider.validateIdentityEvidence(connection(), transaction(), identity)).not.toThrow();
        // 篡改证明来源/方法/引用任一项即拒(白名单精确形态,不是 substring 放行)
        for (const patch of [{ source: "oidc-domain-email" }, { method: "feishu-contact-sync" }, { evidenceRef: "forged" }]) {
            const tampered = { ...identity, verifiedEmail: { ...identity.verifiedEmail!, ...patch } };
            expect(() => provider.validateIdentityEvidence(connection(), transaction(), tampered)).toThrow("untrusted email proof");
        }
    });

    it("scopes the issuer by app when subject is configured as open_id", async () => {
        const provider = new FeishuWebProvider();
        const identity = await provider.complete(connection({ subject: "open_id" }), transaction(), { code: "fs-code", state: "feishu-state-1" });
        expect(identity.subject).toBe("ou_open_1");
        expect(identity.issuer).toBe("https://open.feishu.cn/app/cli_fixture_app");
    });

    it("fails closed when the configured subject field is missing from userinfo", async () => {
        const provider = new FeishuWebProvider();
        omitUnionId = true;
        await expect(provider.complete(connection(), transaction(), { code: "fs-code", state: "feishu-state-1" })).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it("maps upstream failures to a retryable generic 503 and records the real reason server-side only", async () => {
        const provider = new FeishuWebProvider();
        const warn = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
        try {
            const expectUnavailable = async () => {
                await expect(provider.complete(connection(), transaction(), { code: "fs-code", state: "feishu-state-1" })).rejects.toThrow("飞书登录暂时不可用");
            };
            failureStep = "app_token";
            await expectUnavailable();
            failureStep = "user_token";
            await expectUnavailable();
            failureStep = "userinfo";
            await expectUnavailable();
            const reasons = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("飞书上游故障"));
            expect(reasons).toEqual([
                expect.stringContaining("step=app_access_token exchange reason=99991663"),
                expect.stringContaining("step=user_access_token exchange reason=20028"),
                expect.stringContaining("step=userinfo request reason=99991672"),
            ]);
            const serialized = JSON.stringify(warn.mock.calls);
            expect(serialized).not.toContain("app-secret-not-returned");
            expect(serialized).not.toContain("t-app-not-returned");
            expect(serialized).not.toContain("t-user-not-returned");
        } finally {
            warn.mockRestore();
        }
    });

    it("rejects malformed configuration before any upstream call", async () => {
        const provider = new FeishuWebProvider();
        await expect(provider.complete(connection({ subject: "email" as unknown as string }), transaction(), { code: "fs-code", state: "feishu-state-1" })).rejects.toThrow("union_id or open_id");
        await expect(provider.complete(connection({ appId: "" }), transaction(), { code: "fs-code", state: "feishu-state-1" })).rejects.toThrow("requires appId");
        await expect(provider.complete({ ...connection(), secrets: {} }, transaction(), { code: "fs-code", state: "feishu-state-1" })).rejects.toThrow("must contain appSecret");
        await expect(provider.complete(connection(), transaction(), { state: "feishu-state-1" })).rejects.toThrow("authorization code is required");
    });

    it("rejects redirectUri outside the fixed platform callback at configuration time (same contract as the inspector)", async () => {
        const provider = new FeishuWebProvider();
        // 错路径/带 query:与 withFeishuInspection.checkRuntime 同一契约,配置期即拒,不在登录时炸 503
        await expect(provider.complete(connection({ redirectUri: "http://127.0.0.1/callback" }), transaction(), { code: "fs-code", state: "feishu-state-1" })).rejects.toThrow("platform callback");
        await expect(provider.complete(connection({ redirectUri: "http://127.0.0.1/api/auth/callback?x=1" }), transaction(), { code: "fs-code", state: "feishu-state-1" })).rejects.toThrow("platform callback");
    });

    it("binds completion to the begin state and fails closed on mismatch (login-CSRF)", async () => {
        const provider = new FeishuWebProvider();
        // 攻击者持有的 code 换事务提交,或伪造回调 state:一律拒绝
        await expect(provider.complete(connection(), transaction(), { code: "fs-code", state: "attacker-state" })).rejects.toThrow("Feishu state is invalid");
        // review C2:结构化 400 拒绝(BadRequestException),不是裸 Error → 500(污染 5xx 监控)
        const rejected = await provider.complete(connection(), transaction(), { code: "fs-code", state: "attacker-state" }).then(() => null, (e) => e);
        expect(rejected).toBeInstanceOf(BadRequestException);
        expect(rejected.getStatus()).toBe(400);
        expect(rejected.getResponse()).toMatchObject({ code: "invalid_state" });
        await expect(provider.complete(connection(), transaction(), { code: "fs-code" })).rejects.toThrow("Feishu state is invalid");
        const stateless = { ...transaction(), context: {} };
        await expect(provider.complete(connection(), stateless, { code: "fs-code", state: "feishu-state-1" })).rejects.toThrow("Feishu state is invalid");
    });
});
