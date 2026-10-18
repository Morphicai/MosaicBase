/**
 * platform-client 单测：node 原生 test runner，构建后跑 dist（与 server-sdk 同款）。
 * 只测封装自己的行为——契约解包、字段归一、错误分界、缓存。
 * 平台侧的上传/短链逻辑由 optimus-api 的测试覆盖。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PlatformClient, PlatformApiError, extractClientToken } from "../index";

interface Capture {
    url?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
}

function mockFetch(handler: (capture: Capture) => Promise<Response>) {
    const captures: Capture[] = [];
    (globalThis as any).fetch = async (url: string, init: any) => {
        const capture: Capture = { url, method: init?.method, headers: init?.headers, body: init?.body };
        captures.push(capture);
        return handler(capture);
    };
    return captures;
}

const ok = (data: unknown) => new Response(JSON.stringify({ code: 200, data }), { status: 200 });
const fail = (code: number, msg: string, status = 200) =>
    new Response(JSON.stringify({ code, msg }), { status });

const client = () => new PlatformClient({ baseUrl: "http://api.test/api/" });
const file = { buffer: new Uint8Array([1, 2, 3]), mimetype: "image/png", originalname: "a.png" };

test("baseUrl 尾斜杠被去掉，不会拼出双斜杠", async () => {
    const captures = mockFetch(async () => ok({ environment: "dev", rootDomain: "http://x", cookieDomain: "" }));
    await client().getEnvironment();
    assert.equal(captures[0].url, "http://api.test/api/environment");
});

test("缺 baseUrl 直接构造失败", () => {
    assert.throws(() => new PlatformClient({ baseUrl: "" }), /baseUrl is required/);
});

// —— 上传与私有读取 ——
const uploaded = { id: 7, contentUrl: "/api/files/7/client-content", thumbnailContentUrl: "/api/files/7/client-content?variant=thumbnail", fileKey: "opaque", storageId: "connection-a", storageName: "A", storageState: "enabled", status: "ready", type: "image/png", size: 3, url: "" };
test("private uploads return authenticated content and explicit connection metadata without raw provider data", async () => {
    mockFetch(async () => ok([uploaded]));
    const result = await client().uploadFile(file, { token: "ct" });
    assert.equal(result.contentUrl, uploaded.contentUrl);
    assert.equal(result.storageId, "connection-a");
    assert.equal(result.publicUrl, undefined);
    assert.equal("raw" in result, false);
    assert.equal("ossKey" in result, false);
});
test("an explicit retry preserves uploadId and cannot choose admin purpose or a physical bucket", async () => {
    const captures = mockFetch(async () => ok([uploaded]));
    const uploadId = "c8a7c73b-22ef-4e50-862b-cb2f4c39f880";
    await client().uploadFile(file, { token: "ct", uploadId, needThumbnail: true });
    await client().uploadFile(file, { token: "ct", uploadId, needThumbnail: true });
    for (const capture of captures) {
        const form = capture.body as FormData;
        assert.equal(form.get("uploadId"), uploadId);
        assert.equal(form.get("purpose"), "client-media");
        assert.equal(form.get("business"), "client-media");
        assert.equal(form.get("needThumbnail"), "true");
        assert.equal(form.has("provider"), false);
        assert.equal(form.has("bucket"), false);
        assert.equal(capture.headers?.Authorization, "Bearer ct");
    }
});
test("new operations get distinct ids and omit optional thumbnail dimensions", async () => {
    const captures = mockFetch(async () => ok([uploaded]));
    await client().uploadFile(file, { token: "ct", needThumbnail: false });
    await client().uploadFile(file, { token: "ct" });
    const one = captures[0].body as FormData, two = captures[1].body as FormData;
    assert.match(String(one.get("uploadId")), /^[a-f0-9-]{36}$/);
    assert.notEqual(one.get("uploadId"), two.get("uploadId"));
    for (const key of ["width", "height", "quality", "needThumbnail"]) assert.equal(one.has(key), false);
});
test("an unconfirmed result is rejected", async () => {
    mockFetch(async () => ok([{ ...uploaded, status: "pending" }]));
    await assert.rejects(() => client().uploadFile(file, { token: "ct" }), /已确认/);
});
test("upload rejects missing token before making a request", async () => {
    const captures = mockFetch(async () => ok([uploaded]));
    await assert.rejects(() => client().uploadFile(file, { token: "" }), /token is required/);
    assert.equal(captures.length, 0);
});
test("client private reads forward the user's token and return actual bytes", async () => {
    const captures = mockFetch(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png" } }));
    const result = await client().downloadFile(7, { token: "ct", variant: "thumbnail" });
    assert.equal(captures[0].url, "http://api.test/api/files/7/client-content?variant=thumbnail");
    assert.equal(captures[0].headers?.Authorization, "Bearer ct");
    assert.deepEqual([...result.bytes], [1, 2, 3]);
    assert.equal(result.contentType, "image/png");
});
test("private read denial stays an explicit API error", async () => {
    mockFetch(async () => fail(403, "forbidden", 403));
    await assert.rejects(() => client().downloadFile(7, { token: "other" }), (error: unknown) => error instanceof PlatformApiError && error.status === 403);
});
test("upload cleanup errors preserve the safe reason and operation id for an explicit retry", async () => {
    const operationId = "c8a7c73b-22ef-4e50-862b-cb2f4c39f880";
    mockFetch(async () => new Response(JSON.stringify({ code: 503, msg: "UPLOAD_CLEANUP_PENDING", data: { code: "UPLOAD_CLEANUP_PENDING", operationId, credentials: "must-not-copy" } }), { status: 503 }));
    await assert.rejects(() => client().uploadFile(file, { token: "ct", uploadId: operationId }), (error: unknown) => error instanceof PlatformApiError && error.status === 503 && error.failureCode === "UPLOAD_CLEANUP_PENDING" && error.operationId === operationId && !("credentials" in error));
});
test("a non-successful HTTP status cannot become a successful upload through a code 200 envelope", async () => {
    mockFetch(async () => new Response(JSON.stringify({ code: 200, data: [uploaded] }), { status: 503 }));
    await assert.rejects(() => client().uploadFile(file, { token: "ct" }), (error: unknown) => error instanceof PlatformApiError && error.status === 503);
});

// —— 短链 ——

test("短链返回 token 与站点相对路径，不替消费方拼域名", async () => {
    mockFetch(async () => ok({ token: "abc", url: "/public/short-link/resolve/abc" }));
    const r = await client().createShortLink({ token: "ct", target: { a: "1" }, remark: "推广" });
    assert.deepEqual(r, { token: "abc", url: "/public/short-link/resolve/abc" });
});

test("短链请求体是 {target, remark}", async () => {
    const captures = mockFetch(async () => ok({ token: "abc", url: "/u" }));
    await client().createShortLink({ token: "ct", target: "https://x", remark: "r" });
    assert.deepEqual(JSON.parse(captures[0].body as string), { target: "https://x", remark: "r" });
    assert.equal(captures[0].headers?.["Content-Type"], "application/json");
});

test("短链缺 target 在发请求前就失败", async () => {
    const captures = mockFetch(async () => ok({ token: "abc" }));
    await assert.rejects(() => client().createShortLink({ token: "ct", target: "" }), /target is required/);
    assert.equal(captures.length, 0);
});

test("短链响应缺 token 报错", async () => {
    mockFetch(async () => ok({ url: "/u" }));
    await assert.rejects(() => client().createShortLink({ token: "ct", target: "x" }), /未返回 token/);
});

// —— 环境信息 ——

test("环境信息原样返回三个字段", async () => {
    mockFetch(async () => ok({ environment: "staging", rootDomain: "https://s.example", cookieDomain: ".example" }));
    assert.deepEqual(await client().getEnvironment(), {
        environment: "staging",
        rootDomain: "https://s.example",
        cookieDomain: ".example",
    });
});

test("认不出的环境名归到 prod（与平台侧同方向）", async () => {
    mockFetch(async () => ok({ environment: "wat", rootDomain: "", cookieDomain: "" }));
    assert.equal((await client().getEnvironment()).environment, "prod");
});

test("字段缺失时给空串而不是 undefined", async () => {
    mockFetch(async () => ok({ environment: "dev" }));
    const r = await client().getEnvironment();
    assert.equal(r.rootDomain, "");
    assert.equal(r.cookieDomain, "");
});

test("环境信息命中缓存不发第二次请求", async () => {
    const captures = mockFetch(async () => ok({ environment: "dev", rootDomain: "", cookieDomain: "" }));
    const c = client();
    await c.getEnvironment();
    await c.getEnvironment();
    assert.equal(captures.length, 1);
});

test("clearCache 后重新请求", async () => {
    const captures = mockFetch(async () => ok({ environment: "dev", rootDomain: "", cookieDomain: "" }));
    const c = client();
    await c.getEnvironment();
    c.clearCache();
    await c.getEnvironment();
    assert.equal(captures.length, 2);
});

test("environmentCacheTtlMs=0 关缓存", async () => {
    const captures = mockFetch(async () => ok({ environment: "dev", rootDomain: "", cookieDomain: "" }));
    const c = new PlatformClient({ baseUrl: "http://api.test/api", environmentCacheTtlMs: 0 });
    await c.getEnvironment();
    await c.getEnvironment();
    assert.equal(captures.length, 2);
});

// —— 用户资料查询 ——

test("basic 查询打 /service/user-profile/basic/<uid>，带 service token", async () => {
    const captures = mockFetch(async () => ok({ userId: "42", username: "u", nickname: "n", avatar: null }));
    const r = await client().getUserProfileBasic({ serviceToken: "st", userId: "42" });
    assert.equal(captures[0].url, "http://api.test/api/service/user-profile/basic/42");
    assert.equal(captures[0].method, "GET");
    assert.equal(captures[0].headers?.Authorization, "Bearer st");
    assert.deepEqual(r, { userId: "42", username: "u", nickname: "n", avatar: null });
});

test("full 查询打 full 路由", async () => {
    const captures = mockFetch(async () =>
        ok({ userId: "42", username: "u", nickname: "n", avatar: null, email: "a@b.c", status: "active", createdAt: "2026-01-01T00:00:00.000Z" }),
    );
    const r = await client().getUserProfileFull({ serviceToken: "st", userId: "42" });
    assert.equal(captures[0].url, "http://api.test/api/service/user-profile/full/42");
    assert.equal(r.email, "a@b.c");
    assert.equal(r.createdAt, "2026-01-01T00:00:00.000Z");
});

test("uid 做 URL 编码——否则带 / 的值会改变请求含义", async () => {
    const captures = mockFetch(async () => ok({ userId: "x" }));
    await client().getUserProfileBasic({ serviceToken: "st", userId: "../../admin/users" });
    assert.equal(captures[0].url, "http://api.test/api/service/user-profile/basic/..%2F..%2Fadmin%2Fusers");
});

test("缺 serviceToken / userId 在发请求前就失败", async () => {
    const captures = mockFetch(async () => ok({ userId: "x" }));
    await assert.rejects(
        () => client().getUserProfileBasic({ serviceToken: "", userId: "42" }),
        /serviceToken is required/,
    );
    await assert.rejects(
        () => client().getUserProfileBasic({ serviceToken: "st", userId: "" }),
        /userId is required/,
    );
    assert.equal(captures.length, 0);
});

test("用户不存在 → PlatformApiError.code 404（与 403 授权失败区分开）", async () => {
    mockFetch(async () => fail(404, "用户不存在: 999", 404));
    await assert.rejects(
        () => client().getUserProfileBasic({ serviceToken: "st", userId: "999" }),
        (e: unknown) => {
            assert.ok(e instanceof PlatformApiError);
            assert.equal(e.code, 404);
            return true;
        },
    );
});

test("未被授予 grant → code 403，调用方据此区别处理", async () => {
    mockFetch(async () => fail(403, "服务未被授予能力：user-profile:read-full", 403));
    await assert.rejects(
        () => client().getUserProfileFull({ serviceToken: "st", userId: "42" }),
        (e: unknown) => {
            assert.ok(e instanceof PlatformApiError);
            assert.equal(e.code, 403);
            return true;
        },
    );
});

test("平台回 200 但 data 为空时报错，不返回 undefined", async () => {
    mockFetch(async () => new Response(JSON.stringify({ code: 200 }), { status: 200 }));
    await assert.rejects(
        () => client().getUserProfileBasic({ serviceToken: "st", userId: "42" }),
        /未返回用户资料/,
    );
});

// —— 错误分界 ——

test("平台业务失败抛 PlatformApiError，带 endpoint/status/code", async () => {
    mockFetch(async () => fail(401, "未登录", 200));
    await assert.rejects(
        () => client().createShortLink({ token: "ct", target: "x" }),
        (e: unknown) => {
            assert.ok(e instanceof PlatformApiError);
            assert.equal(e.endpoint, "/system/short-link/client-shorten");
            assert.equal(e.code, 401);
            assert.equal(e.status, 200);
            assert.equal(e.message, "未登录");
            return true;
        },
    );
});

test("响应体不是 JSON（网关 HTML 错误页）也给可诊断的错误", async () => {
    mockFetch(async () => new Response("<html>502</html>", { status: 502 }));
    await assert.rejects(
        () => client().getEnvironment(),
        (e: unknown) => {
            assert.ok(e instanceof PlatformApiError);
            assert.equal(e.status, 502);
            assert.match(e.message, /HTTP 502/);
            return true;
        },
    );
});

test("网络失败原样抛出，不包装成 PlatformApiError——重试策略由调用方定", async () => {
    mockFetch(async () => {
        throw new TypeError("fetch failed");
    });
    await assert.rejects(
        () => client().getEnvironment(),
        (e: unknown) => {
            assert.ok(!(e instanceof PlatformApiError));
            assert.ok(e instanceof TypeError);
            return true;
        },
    );
});

// —— token 提取 ——

test("extractClientToken：header 优先", () => {
    const token = extractClientToken({
        headers: { authorization: "Bearer h" },
        cookies: { clientAccessToken: "c" },
    });
    assert.equal(token, "h");
});

test("extractClientToken：无 header 时回落 cookie", () => {
    assert.equal(extractClientToken({ cookies: { clientAccessToken: "c" } }), "c");
});

test("extractClientToken：非 Bearer 的 header 不当作 token", () => {
    assert.equal(extractClientToken({ headers: { authorization: "Basic xyz" } }), undefined);
});

test("extractClientToken：空请求不抛错", () => {
    assert.equal(extractClientToken(undefined), undefined);
    assert.equal(extractClientToken({}), undefined);
});
