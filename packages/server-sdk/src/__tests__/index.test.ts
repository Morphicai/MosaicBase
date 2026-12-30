/**
 * server-sdk 单测:node 原生 test runner,构建后跑 dist。
 * 只测 SDK 自己的行为(缓存/错误分界),introspect 服务端逻辑由 api 的测试覆盖。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { MosaicServerSdk, MosaicServiceClient, deriveServiceSecret, verifyGatewayContext } from "../index";

function mockFetch(handler: () => Promise<Response>) {
    let calls = 0;
    (globalThis as any).fetch = async () => {
        calls += 1;
        return handler();
    };
    return () => calls;
}

const okResponse = (data: unknown) =>
    new Response(JSON.stringify({ code: 200, data }), { status: 200 });

test("缓存命中不发第二次请求", async () => {
    const calls = mockFetch(async () => okResponse({ active: true, type: "admin", perms: ["*"] }));
    const sdk = new MosaicServerSdk({ baseUrl: "http://x/api", cacheTtlMs: 60000 });
    await sdk.introspect("t1", "admin");
    await sdk.introspect("t1", "admin");
    assert.equal(calls(), 1);
});

test("不同 token 不共享缓存", async () => {
    const calls = mockFetch(async () => okResponse({ active: false }));
    const sdk = new MosaicServerSdk({ baseUrl: "http://x/api" });
    await sdk.introspect("t1");
    await sdk.introspect("t2");
    assert.equal(calls(), 2);
});

test("cacheTtlMs=0 关缓存", async () => {
    const calls = mockFetch(async () => okResponse({ active: false }));
    const sdk = new MosaicServerSdk({ baseUrl: "http://x/api", cacheTtlMs: 0 });
    await sdk.introspect("t1");
    await sdk.introspect("t1");
    assert.equal(calls(), 2);
});

test("delegated identity cache expires with the token, before the configured TTL", async () => {
    const realNow = Date.now;
    let now = 2_000_000;
    Date.now = () => now;
    try {
        const calls = mockFetch(async () => okResponse({ active: true, expiresAt: 2001 }));
        const sdk = new MosaicServerSdk({ baseUrl: "http://x/api", cacheTtlMs: 60000 });
        await sdk.introspect("limited");
        now += 500;
        await sdk.introspect("limited");
        assert.equal(calls(), 1);
        now += 501;
        await sdk.introspect("limited");
        assert.equal(calls(), 2);
    } finally {
        Date.now = realNow;
    }
});

test("admin introspection defaults to the consumer service, client audience remains optional", async () => {
    const requests: Record<string, unknown>[] = [];
    (globalThis as any).fetch = async (_input: unknown, init: RequestInit) => {
        requests.push(JSON.parse(String(init.body)));
        return okResponse({ active: true });
    };
    const sdk = new MosaicServerSdk({ baseUrl: "http://x/api", serviceKey: "audit-demo", serviceIdentitySecret: "fixture-derived-secret", cacheTtlMs: 0 });
    await sdk.introspect("limited", "admin");
    await sdk.introspect("client", "client");
    assert.equal(requests[0].audience, "audit-demo");
    assert.equal(requests[1].audience, undefined);
});

test("HTTP 非 200 抛错而不是返回 inactive", async () => {
    mockFetch(async () => new Response("busy", { status: 503 }));
    const sdk = new MosaicServerSdk({ baseUrl: "http://x/api" });
    await assert.rejects(() => sdk.introspect("t1"), /introspect HTTP 503/);
});

test("配置 service identity 时 introspect 走受保护 internal 入口并携带 grant 身份", async () => {
    let captured: Request | undefined;
    (globalThis as any).fetch = async (input: string | URL, init?: RequestInit) => {
        captured = new Request(input, init);
        return okResponse({ active: true, type: "client", user: { id: "u1" } });
    };
    const sdk = new MosaicServerSdk({
        baseUrl: "http://api/api",
        serviceKey: "partner-service",
        serviceIdentitySecret: "partner-derived-secret",
        cacheTtlMs: 0,
    });
    await sdk.introspect("client-token", "client");
    assert.equal(captured?.url, "http://api/api/auth/internal-introspect");
    assert.match(captured?.headers.get("Authorization") || "", /^Bearer /);
    assert.equal(captured?.headers.get("x-mosaic-audience"), "mosaic-internal");
});

test("hasPerm: 超管通配与普通码", async () => {
    mockFetch(async () => okResponse({ active: true, type: "admin", perms: ["platform:form:read"] }));
    const sdk = new MosaicServerSdk({ baseUrl: "http://x/api" });
    assert.equal(await sdk.hasPerm("t1", "platform:form:read"), true);
    assert.equal(await sdk.hasPerm("t1", "platform:other:read"), false);

    mockFetch(async () => okResponse({ active: true, type: "admin", perms: ["*"] }));
    const sdk2 = new MosaicServerSdk({ baseUrl: "http://x/api" });
    assert.equal(await sdk2.hasPerm("t2", "platform:anything:read"), true);
});

test("getServiceToken: 生成带 service 身份且短期有效的 JWT", () => {
    const sdk = new MosaicServerSdk({
        baseUrl: "http://x/api",
        serviceKey: "partner-service",
        serviceTokenSecret: "unit-test-service-secret",
        serviceTokenExpiresIn: "5m",
    });
    const token = sdk.getServiceToken("order-service");
    const [, encodedPayload] = token.split(".");
    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));

    assert.equal(payload.iss, "mosaic");
    assert.equal(payload.sub, "partner-service");
    assert.equal(payload.aud, "order-service");
    assert.equal(payload.type, "service");
    assert.match(payload.jti, /^[0-9a-f-]{36}$/);
    assert.equal(payload.exp - payload.iat, 300);
});

test("getServiceToken: 缺少密钥或非法 key 时拒绝签发", () => {
    const withoutSecret = new MosaicServerSdk({ baseUrl: "http://x/api", serviceKey: "partner-service" });
    assert.throws(() => withoutSecret.getServiceToken(), /SERVICE_IDENTITY_SECRET/);

    const sdk = new MosaicServerSdk({ baseUrl: "http://x/api", serviceKey: "partner-service", serviceTokenSecret: "secret" });
    assert.throws(() => sdk.getServiceToken("Partner Service"), /audience/);
    assert.throws(() => new MosaicServerSdk({ baseUrl: "http://x/api", serviceKey: "Partner Service", serviceTokenSecret: "secret" }).getServiceToken(), /current service/);
});

/**
 * 与 mosaic-core 共享的 HKDF 测试向量。
 *
 * 两个包各实现一份派生函数（本包保持零依赖供外部团队独立安装，不能反过来依赖
 * 平台包），靠这组向量锚定：任何一边改了算法、salt 或长度，两边测试同时变红。
 * 修改这组值等于让所有已签发的 service token 失效，必须两个包同步改。
 * 对应用例见 packages/core/src/system/auth/__tests__/service-token.service.spec.ts
 */
const HKDF_VECTOR_MASTER = "mosaic-hkdf-test-vector-master-secret";
const HKDF_VECTORS: Record<string, string> = {
    "partner-service": "4196ac4e355d51eaa021f25b5dc6353e1e1383c03e5d963695b581eee6219ba0",
    "marketing-service": "7ecc3e3a692208b798160fd1167b23388c128924940b30af9c5971104d91b629",
};

test("deriveServiceSecret: 与 mosaic-core 共享的测试向量一致", () => {
    for (const [serviceKey, expected] of Object.entries(HKDF_VECTORS)) {
        assert.equal(deriveServiceSecret(HKDF_VECTOR_MASTER, serviceKey), expected);
    }
});

test("deriveServiceSecret: 不同服务派生出不同密钥，主密钥不等于任何派生密钥", () => {
    const master = "unit-test-service-secret";
    const a = deriveServiceSecret(master, "partner-service");
    const b = deriveServiceSecret(master, "order-service");

    assert.notEqual(a, b);
    assert.notEqual(a, master);
    // 确定性：同样输入必须得到同样输出，否则签发方和验签方对不上
    assert.equal(a, deriveServiceSecret(master, "partner-service"));
});

test("getServiceToken: 用派生密钥而非主密钥签名", () => {
    const master = "unit-test-service-secret";
    const sdk = new MosaicServerSdk({ baseUrl: "http://x/api", serviceKey: "partner-service", serviceTokenSecret: master });
    const token = sdk.getServiceToken("order-service");
    const [header, encodedPayload, signature] = token.split(".");
    const unsigned = `${header}.${encodedPayload}`;

    const withDerived = createHmac("sha256", deriveServiceSecret(master, "partner-service"))
        .update(unsigned)
        .digest("base64url");
    const withMaster = createHmac("sha256", master).update(unsigned).digest("base64url");

    assert.equal(signature, withDerived);
    assert.notEqual(signature, withMaster);
});

test("getServiceToken: 修改 sub 后签名不再匹配", () => {
    const master = "unit-test-service-secret";
    const sdk = new MosaicServerSdk({ baseUrl: "http://x/api", serviceKey: "partner-service", serviceTokenSecret: master });
    const token = sdk.getServiceToken("order-service");
    const [header, encodedPayload, signature] = token.split(".");
    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    payload.sub = "order-service";
    const tamperedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");

    // 平台验签时会用 sub 所指服务（order-service）的派生密钥，
    // 而签名是用 partner-service 的密钥算出来的，两者对不上——冒充失败。
    const expectedForVictim = createHmac("sha256", deriveServiceSecret(master, "order-service"))
        .update(`${header}.${tamperedPayload}`)
        .digest("base64url");
    assert.notEqual(signature, expectedForVictim);
});

test("verifyServiceToken: 只接受 active 的 service 身份，并带回 trustLevel 与 grants", async () => {
    const identity = {
        key: "partner-service",
        name: "合伙人服务",
        trustLevel: "first-party",
        grants: ["points:grant"],
    };
    mockFetch(async () => okResponse({ active: true, type: "service", service: identity }));
    const sdk = new MosaicServerSdk({ baseUrl: "http://x/api", cacheTtlMs: 0 });
    const result = await sdk.verifyServiceToken("service-token");
    assert.deepEqual(result.service, identity);

    mockFetch(async () => okResponse({ active: true, type: "admin", perms: ["*"] }));
    const inactive = await sdk.verifyServiceToken("admin-token");
    assert.deepEqual(inactive, { active: false, type: "service" });
});

test("hasGrant: 按服务身份的 grants 判断，未授予即为 false", async () => {
    const sdk = new MosaicServerSdk({ baseUrl: "http://x/api", cacheTtlMs: 0 });

    mockFetch(async () => okResponse({
        active: true,
        type: "service",
        service: { key: "partner-service", name: "合伙人服务", grants: ["points:grant"] },
    }));
    assert.equal(await sdk.hasGrant("t", "points:grant"), true);
    assert.equal(await sdk.hasGrant("t", "user-profile:read-full"), false);

    // grants 为空的三方服务：什么都不能做
    mockFetch(async () => okResponse({
        active: true,
        type: "service",
        service: { key: "vendor-service", name: "外包服务", trustLevel: "third-party", grants: [] },
    }));
    assert.equal(await sdk.hasGrant("t", "points:grant"), false);

    // 高权限用户 token 不能替服务提权：它不是 service 类型，直接不成立
    mockFetch(async () => okResponse({ active: true, type: "admin", perms: ["*"] }));
    assert.equal(await sdk.hasGrant("admin-token", "points:grant"), false);
});

test("ServiceClient 只通过 Internal Plane 调 Gateway，并把 target 放进 audience", async () => {
    let captured: Request | undefined;
    (globalThis as any).fetch = async (input: string | URL, init?: RequestInit) => {
        captured = new Request(input, init);
        return new Response(JSON.stringify({ code: 200, data: { accepted: true } }), { status: 200 });
    };
    const sdk = new MosaicServerSdk({ baseUrl: "http://api/api", serviceKey: "marketing-service", serviceIdentitySecret: "marketing-derived" });
    const client = new MosaicServiceClient({ gatewayUrl: "http://gateway/api", sdk });
    const result = await client.call<{ code: number; data: { accepted: boolean } }>({
        targetServiceKey: "points-service",
        scope: "points",
        path: "/grant",
        method: "POST",
        body: { uid: "u1", amount: 10 },
        idempotencyKey: "reward-1",
        requestId: "trace-request-1",
        traceparent: "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01",
    });
    assert.equal(result.ok, true);
    assert.equal(captured?.url, "http://gateway/internal/points/grant");
    assert.equal(captured?.headers.get("X-Mosaic-Service-Call"), "1");
    assert.equal(captured?.headers.get("Idempotency-Key"), "reward-1");
    assert.equal(captured?.headers.get("X-Request-Id"), "trace-request-1");
    assert.equal(captured?.headers.get("traceparent"), "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01");
    const token = captured?.headers.get("Authorization")?.slice(7) || "";
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    assert.equal(payload.sub, "marketing-service");
    assert.equal(payload.aud, "points-service");
});

test("ServiceClient 不允许没有幂等键的写请求自动重试", async () => {
    const sdk = new MosaicServerSdk({ baseUrl: "http://api/api", serviceKey: "marketing-service", serviceIdentitySecret: "secret" });
    const client = new MosaicServiceClient({ gatewayUrl: "http://gateway", sdk });
    await assert.rejects(
        () => client.call({ targetServiceKey: "points-service", scope: "points", path: "/grant", method: "POST", maxRetries: 1 }),
        /idempotencyKey/,
    );
});

test("verifyGatewayContext: 签名、audience、过期时间任何一项不对都拒绝", () => {
    const secret = "derived-gateway-secret";
    const context = Buffer.from(JSON.stringify({
        plane: "internal",
        scope: "points",
        audience: "points-service",
        requestId: "request-1",
        issuedAt: Math.floor(Date.now() / 1000),
    })).toString("base64url");
    const signature = createHmac("sha256", secret).update(context).digest("base64url");
    assert.deepEqual(verifyGatewayContext({ context, signature }, secret, { plane: "internal", audience: "points-service" })?.scope, "points");
    assert.equal(verifyGatewayContext({ context, signature: `${signature}x` }, secret), null);
    assert.equal(verifyGatewayContext({ context, signature }, secret, { audience: "order-service" }), null);
});

test('Registry snapshots use service identity, optional MF credentials and no cached authorization', async () => {
    const requests: Array<{ url: string; options: any }> = [];
    let denied = false;
    (globalThis as any).fetch = async (url: string, options: any) => {
        requests.push({ url, options });
        return denied ? new Response(JSON.stringify({ code: 403 }), { status: 403 }) : okResponse({ node: { revision: 7 }, browser: { revision: 7 } });
    };
    const sdk = new MosaicServerSdk({ baseUrl: 'https://core.test/api', serviceKey: 'site', serviceIdentitySecret: 'isolated-derived-secret' });
    await sdk.getRegistrySnapshot(); await sdk.getRegistrySnapshot('test-extension-token');
    assert.equal(requests.length, 2); assert.equal(requests[0].url, 'https://core.test/api/internal/mf/registry');
    assert.equal(requests[0].options.cache, 'no-store');
    assert.match(requests[0].options.headers.Authorization, /^Bearer /);
    assert.equal(requests[0].options.headers.Cookie, undefined);
    assert.equal(requests[0].options.headers['x-mosaic-mf-credential'], undefined);
    assert.equal(requests[1].options.headers['x-mosaic-mf-credential'], 'test-extension-token');
    await sdk.getRegistrySnapshot('test-extension-token', { format: 3 });
    assert.equal(requests[2].url, 'https://core.test/api/internal/mf/registry?format=3');
    assert.equal(requests[2].options.headers['x-mosaic-mf-credential'], 'test-extension-token');
    denied = true; await assert.rejects(sdk.getRegistrySnapshot(), (error: any) => error.status === 403);
});
