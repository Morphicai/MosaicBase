import { createServer, Server } from "http";
import { AuthProviderConnection, AuthProviderTransaction } from "@mosaic-base/auth-provider-contract";
import { WeChatMiniProvider, WeChatWebProvider } from "../wechat.provider";

function transaction(driverKey: string): AuthProviderTransaction {
    return { transactionId: "tx-wechat", realmKey: "shop", connectionId: "wechat-1", driverKey, createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), context: {} };
}

describe("WeChat providers", () => {
    let server: Server;
    let apiBaseUrl: string;

    beforeAll(async () => {
        server = createServer((request, response) => {
            response.setHeader("content-type", "application/json");
            const url = new URL(request.url || "/", "http://fixture");
            if (url.pathname === "/sns/oauth2/access_token") {
                expect(url.searchParams.get("secret")).toBe("app-secret-not-returned");
                response.end(JSON.stringify({ access_token: "wechat-access-not-returned", refresh_token: "wechat-refresh-not-returned", openid: "web-openid", unionid: "union-user" }));
                return;
            }
            if (url.pathname === "/sns/jscode2session") {
                expect(url.searchParams.get("secret")).toBe("app-secret-not-returned");
                response.end(JSON.stringify({ session_key: "mini-session-key-not-returned", openid: "mini-openid" }));
                return;
            }
            response.statusCode = 404;
            response.end(JSON.stringify({ errcode: 404 }));
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        apiBaseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
    });

    afterAll(async () => { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });

    const connection = (driverKey: string, extra: Record<string, unknown> = {}): AuthProviderConnection => ({
        connectionId: "wechat-1",
        connectionKey: "wechat-main",
        driverKey,
        publicConfig: { appId: "wx-app-id", redirectUri: "http://127.0.0.1/callback", apiBaseUrl, ...extra },
        secrets: { appSecret: "app-secret-not-returned" },
    });

    it("uses web code exchange server-side and emits unionid without AppSecret/upstream tokens", async () => {
        const provider = new WeChatWebProvider();
        const started = await provider.begin(connection("wechat-web"), transaction("wechat-web"));
        expect(started.authorizationUrl).toContain("/connect/qrconnect");
        expect(started.transactionContext?.state).toBeDefined();
        expect(started.authorizationUrl).not.toContain("app-secret-not-returned");
        const identity = await provider.complete(connection("wechat-web"), transaction("wechat-web"), { code: "web-code" });
        expect(identity.subject).toBe("union-user");
        expect(identity.issuer).toContain("unionid");
        const output = JSON.stringify(identity);
        expect(output).not.toContain("app-secret-not-returned");
        expect(output).not.toContain("wechat-access-not-returned");
        expect(output).not.toContain("wechat-refresh-not-returned");
    });

    it("uses application-scoped openid when mini-program response has no unionid and never returns session_key", async () => {
        const provider = new WeChatMiniProvider();
        const identity = await provider.complete(connection("wechat-mini"), transaction("wechat-mini"), { code: "mini-code" });
        expect(identity.subject).toBe("mini-openid");
        expect(identity.issuer).toContain("wechat-mini-code/wx-app-id");
        expect(JSON.stringify(identity)).not.toContain("mini-session-key-not-returned");
    });

    it("rejects non-WeChat API origins outside local fixture mode", async () => {
        const provider = new WeChatMiniProvider();
        await expect(provider.complete(connection("wechat-mini", { apiBaseUrl: "https://evil.example" }), transaction("wechat-mini"), { code: "code" })).rejects.toThrow("official origin");
    });
});
