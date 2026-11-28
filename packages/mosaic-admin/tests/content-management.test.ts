import { test } from "node:test";
import assert from "node:assert/strict";
import { contentManagement } from "../src/lib/content-management";
import { CoreError } from "../src/lib/core";

const origin = "https://admin.example.test";
const token = "fixture-token";
const operator = { perms: ["platform:content:read", "platform:content:write"] };
const definer = { perms: ["platform:content-model:define"] };
const admin = { perms: ["*"] };

type Options = { user?: typeof operator; body?: string; requestOrigin?: string | null; contentType?: string | null; query?: string };

function call(route: string, method = "GET", options: Options = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    if (options.requestOrigin !== null) headers.origin = options.requestOrigin ?? origin;
    if (options.contentType !== null) headers["Content-Type"] = options.contentType ?? "application/json";
  }
  const request = new Request(`${origin}/api/content-models/${route}${options.query ?? ""}`, {
    method, headers, ...(method === "GET" ? {} : { body: options.body ?? "{}" }),
  });
  return contentManagement(request, route, options.user ?? admin, token, origin);
}

/** 开关只在开发模式生效；每个用例自己设置并还原环境。 */
async function withEnvironment(values: Record<string, string | undefined>, run: () => Promise<void>): Promise<void> {
  const before = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("the content management relay stays closed unless the development pilot switch is on", async t => {
  const mocked = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected Core call"); });
  await withEnvironment({ NODE_ENV: undefined, MOSAIC_ADMIN_PAYLOAD_PILOT: "1" }, async () => {
    await assert.rejects(call("menus"), { kind: "notFound" });
  });
  await withEnvironment({ NODE_ENV: "production", MOSAIC_ADMIN_PAYLOAD_PILOT: "1" }, async () => {
    await assert.rejects(call("menus"), { kind: "notFound" });
  });
  await withEnvironment({ NODE_ENV: "development", MOSAIC_ADMIN_PAYLOAD_PILOT: undefined }, async () => {
    await assert.rejects(call("menus"), { kind: "notFound" });
  });
  assert.equal(mocked.mock.callCount(), 0);
});

test("mirrors the platform permission guards of the site management routes and rejects unknown routes before contacting Core", async t => {
  const mocked = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected Core call"); });
  await withEnvironment({ NODE_ENV: "development", MOSAIC_ADMIN_PAYLOAD_PILOT: "1" }, async () => {
    // 没有「定义模型」权限的运营不能经 Admin 提交候选或新建模型。
    await assert.rejects(call("site/models", "POST", { user: operator, body: JSON.stringify({ kind: "singleton" }) }), { kind: "forbidden" });
    await assert.rejects(call("site/models/activity-settings/candidate", "PUT", { user: operator }), { kind: "forbidden" });
    // 只有定义权限、没有启用权限的账号不能启用、停用或改公开范围。
    await assert.rejects(call("site/models/activity-settings/activate", "POST", { user: definer }), { kind: "forbidden" });
    await assert.rejects(call("site/models/activity-settings/deactivate", "POST", { user: definer }), { kind: "forbidden" });
    await assert.rejects(call("site/models/activity-settings/access", "PUT", { user: definer }), { kind: "forbidden" });
    await assert.rejects(call("site/grants", "PUT", { user: definer }), { kind: "forbidden" });
    await assert.rejects(call("site/grants/12", "DELETE", { user: definer }), { kind: "forbidden" });
    // 写请求必须同源，且必须是 JSON 对象。
    await assert.rejects(call("site/models", "POST", { user: definer, requestOrigin: "https://other.example.test" }), { kind: "forbidden" });
    await assert.rejects(call("site/models", "POST", { user: definer, requestOrigin: null }), { kind: "forbidden" });
    await assert.rejects(call("site/models", "POST", { user: definer, contentType: null }), { kind: "validation" });
    await assert.rejects(call("site/models", "POST", { user: definer, body: "[]" }), { kind: "validation" });
    await assert.rejects(call("site/models", "POST", { user: definer, body: "{" }), { kind: "validation" });
    // 只转发 Core 内容管理面已有的路由形状。
    for (const [route, method] of [
      ["menus", "POST"], ["site", "GET"], ["site/models", "DELETE"], ["site/models/UPPER/candidate", "PUT"],
      ["site/models/activity-settings/records/_singleton/visibility", "PUT"], ["site/models/activity-settings/records/_singleton", "PATCH"],
      ["app", "GET"], ["app/events/grants/12", "POST"], ["site/models/activity-settings/records/a/b", "GET"],
    ] as const) {
      await assert.rejects(call(route, method, { user: admin }), { kind: "notFound" }, `${method} ${route}`);
    }
  });
  assert.equal(mocked.mock.callCount(), 0);
});

test("forwards allowed operations to Core with the session token, a filtered query and the caller's JSON body", async t => {
  const mocked = t.mock.method(globalThis, "fetch", async () => Response.json({ code: 200, data: { outcome: "created" } }));
  await withEnvironment({ NODE_ENV: "development", MOSAIC_ADMIN_PAYLOAD_PILOT: "1" }, async () => {
    const definition = JSON.stringify({ kind: "multiple", modelKey: "speakers", label: { "zh-CN": "讲师记录" } });
    // 应用作用域的定义与记录读写不要求平台码，由 Core 按应用授权判定。
    await call("app/events/models", "POST", { user: operator });
    await call("site/models", "GET", { user: operator });
    const response = await call("app/events/models/speakers/records", "POST", { user: operator, body: definition, query: "?track=a&track=b&cursor=abc&Bad-Key=1" });
    assert.deepEqual(await response.json(), { outcome: "created" });
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const callArgs = mocked.mock.calls[2].arguments;
    assert.equal(callArgs[0], "http://localhost:8084/api/manage/content/app/events/models/speakers/records?track=a&cursor=abc");
    const init = callArgs[1] as RequestInit;
    assert.equal(init.method, "POST");
    assert.equal((init.headers as Record<string, string>).Authorization, "Bearer " + token);
    assert.equal(init.body, definition);

    // 站内模型的记录读写跟随内容管理权限，运营不需要内容模型的平台码。
    await call("site/models/activity-settings/records/_singleton", "PUT", { user: operator, body: JSON.stringify({ values: { shared: { title: "x" } } }) });
    assert.equal(mocked.mock.callCount(), 4);
    assert.match(String(mocked.mock.calls[3].arguments[0]), /\/manage\/content\/site\/models\/activity-settings\/records\/_singleton$/);

    // 有启用权限的账号可以改公开范围；查询参数里的 modelKey 被保留。
    await call("site/models/activity-settings/access", "PUT", { user: admin });
    await call("app/events/grants", "GET", { user: admin, query: "?modelKey=speakers" });
    assert.match(String(mocked.mock.calls[5].arguments[0]), /\/manage\/content\/app\/events\/grants\?modelKey=speakers$/);
  });
});

test("keeps the stable failure code, field errors and Core's reason when a write is rejected", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    code: 400, error: "内容值未通过校验", failureCode: "CONTENT_FIELDS_INVALID",
    fields: { title: "REQUIRED" }, details: { messages: { title: "必填项不能为空" } },
  }, { status: 400 }));
  await withEnvironment({ NODE_ENV: "development", MOSAIC_ADMIN_PAYLOAD_PILOT: "1" }, async () => {
    await assert.rejects(call("site/models/activity-settings/records/_singleton", "PUT", { user: operator }), (error: unknown) => {
      assert.ok(error instanceof CoreError);
      assert.equal(error.kind, "validation");
      assert.equal(error.status, 400);
      assert.equal(error.failureCode, "CONTENT_FIELDS_INVALID");
      assert.equal(error.message, "内容值未通过校验");
      assert.deepEqual(error.details, { fields: { title: "REQUIRED" }, details: { messages: { title: "必填项不能为空" } } });
      return true;
    });
  });
});
