import { test } from "node:test";
import assert from "node:assert/strict";
import { ContentEntriesSDK } from "../business/ContentEntriesSDK";
import type { BaseHttpService } from "../http/BaseHttpService";

/**
 * 通用内容条目 SDK 的读取契约（unify-content-management-with-payload，client-sdk 规格）。
 *
 * 用一个记录请求的假 http 只看「请求长什么样、结果怎么收敛」：缺失是 null，空列表是成功，
 * 其余失败一律抛出——依赖不可用时不能悄悄变成「没有内容」。
 */

type Respond = (url: string, params?: Record<string, unknown>) => unknown;

function recordingHttp(respond: Respond) {
    const requests: Array<{ url: string; params?: Record<string, unknown> }> = [];
    return {
        requests,
        async get(url: string, options?: { params?: Record<string, unknown> }) {
            requests.push({ url, params: options?.params });
            return respond(url, options?.params);
        },
    };
}

const sdk = (respond: Respond) => {
    const http = recordingHttp(respond);
    return { http, sdk: new ContentEntriesSDK(http as unknown as BaseHttpService) };
};

const ready = (data: Record<string, unknown>, fieldLocales: Record<string, string> = {}) => ({
    code: 200,
    data: { status: "ready", data, fieldLocales },
});
const missing = { code: 200, data: { status: "missing" } };
const page = (items: unknown[], nextCursor: string | null = null) => ({ code: 200, data: { status: "ready", items, nextCursor } });
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

test("getSingleton reads the site model and sends the locale", async () => {
    const { http, sdk: entries } = sdk(() => ready({ name: "活动", registrationOpen: true }, { name: "zh-CN" }));
    assert.deepEqual(await entries.getSingleton({ model: "activity-settings", locale: "zh-CN" }), {
        data: { name: "活动", registrationOpen: true },
        fieldLocales: { name: "zh-CN" },
    });
    assert.deepEqual(http.requests, [{ url: "/public/content/site/activity-settings", params: { locale: "zh-CN" } }]);
});

test("app scope addresses the app route and every key is encoded", async () => {
    const { http, sdk: entries } = sdk(() => ready({}));
    await entries.getRecord({ scope: "app:events", model: "speakers", recordKey: "s-001", locale: "en-US" });
    await entries.getRecord({ scope: "app:events", model: "speakers", recordKey: "a/b" });
    assert.equal(http.requests[0].url, "/public/content/app/events/speakers/records/s-001");
    assert.equal(http.requests[1].url, "/public/content/app/events/speakers/records/a%2Fb");
});

test("missing is null for single entries and lists; an empty list is a success", async () => {
    const { sdk: entries } = sdk(() => missing);
    assert.equal(await entries.getSingleton({ model: "activity-settings" }), null);
    assert.equal(await entries.getRecord({ model: "speakers", recordKey: "s-007" }), null);
    assert.equal(await entries.list({ model: "speakers" }), null);
    const empty = sdk(() => page([]));
    assert.deepEqual(await empty.sdk.list({ model: "speakers" }), { items: [], nextCursor: null });
    assert.deepEqual(empty.http.requests, [{ url: "/public/content/site/speakers/records", params: {} }]);
});

test("a record carries its key; the next cursor is passed through as given", async () => {
    const { sdk: entries } = sdk(() => page([{ recordKey: "s-002", data: { name: "B" }, fieldLocales: {} }, { recordKey: "s-005", data: { name: "E" }, fieldLocales: {} }], "cursor-2"));
    assert.deepEqual(await entries.list({ model: "speakers" }), {
        items: [
            { recordKey: "s-002", data: { name: "B" }, fieldLocales: {} },
            { recordKey: "s-005", data: { name: "E" }, fieldLocales: {} },
        ],
        nextCursor: "cursor-2",
    });
});

test("list sends filters, limit and cursor as flat query parameters", async () => {
    const { http, sdk: entries } = sdk(() => page([]));
    await entries.list({ model: "speakers", locale: "zh-CN", filter: { track: "b" }, limit: 10, cursor: "c1" });
    assert.deepEqual(http.requests, [
        { url: "/public/content/site/speakers/records", params: { track: "b", limit: 10, cursor: "c1", locale: "zh-CN" } },
    ]);
    await assert.rejects(entries.list({ model: "speakers", filter: { track: 1 as unknown as string } }), /filters must map a field key to an option key/);
});

test("invalid filters, unsupported locales and engine failures are rethrown, never turned into missing", async () => {
    for (const status of [400, 403, 503]) {
        const { sdk: entries } = sdk(() => {
            throw httpError(status);
        });
        await assert.rejects(entries.getSingleton({ model: "activity-settings" }), (error: { status?: number }) => error.status === status);
        await assert.rejects(entries.list({ model: "speakers" }), (error: { status?: number }) => error.status === status);
    }
});

test("HTTP 404 (route not mounted) is missing", async () => {
    const { sdk: entries } = sdk(() => {
        throw httpError(404);
    });
    assert.equal(await entries.getSingleton({ model: "activity-settings" }), null);
});

test("metadata keeps source types and optionally converts one field for its consumer", async () => {
    const { http, sdk: entries } = sdk((_path, params) => {
        const values = { seats: "0", open: "false", unsafe: "javascript:alert(1)", invalid: "", poster: { url: "/api/proxy/file/poster" } };
        const field = params?.field as keyof typeof values;
        return ready(field ? { [field]: values[field] } : values, { seats: "en-US" });
    });
    assert.equal((await entries.getMetadata("events.workshop"))?.data.seats, "0");
    assert.deepEqual(await entries.getMetadata("events.workshop", { field: "seats", as: "number", locale: "en-US" }), {
        data: { seats: 0 }, fieldLocales: { seats: "en-US" },
    });
    assert.deepEqual(http.requests[1], {
        url: "/public/content/metadata/groups/events.workshop", params: { field: "seats", locale: "en-US" },
    });
    assert.equal((await entries.getMetadata("events.workshop", { field: "open", as: "boolean" }))?.data.open, false);
    assert.equal((await entries.getMetadata("events.workshop", { field: "poster", as: "link" }))?.data.poster, "/api/proxy/file/poster");
    assert.equal(await entries.getMetadata("events.workshop", { field: "invalid", as: "number" }), null);
    assert.equal(await entries.getMetadata("events.workshop", { field: "unsafe", as: "link" }), null);
});

test("a malformed envelope or payload is an error, not empty content", async () => {
    for (const respond of [() => ({ code: 500, data: missing.data }), () => ({ code: 200 }), () => ({ code: 200, data: { status: "ready" } }), () => ({ code: 200, data: { status: "ready", items: "nope", nextCursor: null } }), () => page([{ recordKey: "", data: {}, fieldLocales: {} }])]) {
        const { sdk: entries } = sdk(respond);
        await assert.rejects(entries.list({ model: "speakers" }), /Invalid public content/);
    }
});
