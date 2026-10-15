import { test } from "node:test";
import assert from "node:assert/strict";
import { ArticleSDK } from "../business/ArticleSDK";
import { BaseHttpService } from "../http/BaseHttpService";

/**
 * 文章 SDK 的语言行为（public-build-portal-data-wiring，client-sdk 规格）。
 *
 * 前五个用例只看"请求长什么样"，用一个记录请求的假 http。最后两个用例用真实的
 * BaseHttpService（只桩掉底层 axios），因为它有一个按 URL 去重的机制，而语言恰恰是以
 * 查询参数而非 URL 传递的——去重键如果不含参数，并发请求会串语言。
 */

type Recorded = { url: string; params?: Record<string, unknown> };

function recordingHttp(
    respond: (url: string, params?: Record<string, unknown>) => unknown,
) {
    const requests: Recorded[] = [];
    return {
        requests,
        async get(url: string, options?: { params?: Record<string, unknown> }) {
            requests.push({ url, params: options?.params });
            return respond(url, options?.params);
        },
    };
}

const emptyList = {
    code: 200,
    data: { items: [], total: 0, page: 1, pageSize: 10, totalPages: 0 },
};

test("list sends the language parameter when one is given", async () => {
    const http = recordingHttp(() => emptyList);
    await new ArticleSDK(http as unknown as BaseHttpService).list({
        language: "en-US",
        page: 2,
    });
    assert.equal(http.requests.length, 1);
    assert.equal(http.requests[0].url, "/public/articles");
    assert.deepEqual(http.requests[0].params, { language: "en-US", page: 2 });
});

test("list leaves the language out when none is given", async () => {
    const http = recordingHttp(() => emptyList);
    await new ArticleSDK(http as unknown as BaseHttpService).list({ page: 1 });
    assert.equal("language" in (http.requests[0].params ?? {}), false);
});

test("search passes the language through to the list request", async () => {
    const http = recordingHttp(() => emptyList);
    await new ArticleSDK(http as unknown as BaseHttpService).search("hello", {
        language: "zh-CN",
    });
    assert.deepEqual(http.requests[0].params, {
        language: "zh-CN",
        keyword: "hello",
    });
});

test("getBySlug and getById send the language only when given", async () => {
    const http = recordingHttp(() => ({
        code: 200,
        data: { id: "1", slug: "x", title: "t", status: "published" },
    }));
    const sdk = new ArticleSDK(http as unknown as BaseHttpService);
    await sdk.getBySlug("x", "en-US");
    await sdk.getBySlug("x");
    await sdk.getById("7", "zh-CN");
    await sdk.getById("7");
    assert.deepEqual(
        http.requests.map((r) => r.params),
        [{ language: "en-US" }, undefined, { language: "zh-CN" }, undefined],
    );
    assert.deepEqual(
        http.requests.map((r) => r.url),
        [
            "/public/articles/slug/x",
            "/public/articles/slug/x",
            "/public/articles/7",
            "/public/articles/7",
        ],
    );
});

test("a missing translation is null and is never retried in another language", async () => {
    const http = recordingHttp(() => {
        throw Object.assign(new Error("not found"), { status: 404 });
    });
    const originalError = console.error;
    console.error = () => {};
    try {
        const result = await new ArticleSDK(
            http as unknown as BaseHttpService,
        ).getBySlug("only-in-zh", "en-US");
        assert.equal(result, null);
    } finally {
        console.error = originalError;
    }
    // 没有"再用默认语言试一次"这种回退：恰好一次请求。
    assert.equal(http.requests.length, 1);
    assert.deepEqual(http.requests[0].params, { language: "en-US" });
});

test("language and published translations in the response reach the caller unchanged", async () => {
    const payload = {
        id: "1",
        slug: "zh-original",
        title: "中文原文",
        status: "published",
        language: "zh-CN",
        translations: [{ language: "en-US", slug: "en-counterpart" }],
    };
    const http = recordingHttp(() => ({ code: 200, data: payload }));
    const article = await new ArticleSDK(
        http as unknown as BaseHttpService,
    ).getBySlug("zh-original", "zh-CN");
    assert.equal(article?.language, "zh-CN");
    assert.deepEqual(article?.translations, [
        { language: "en-US", slug: "en-counterpart" },
    ]);
});

/** 用真实 BaseHttpService，只把底层 axios 换成按语言返回不同内容的桩。 */
function realHttpWithStubbedAxios() {
    const calls: Recorded[] = [];
    const service = new BaseHttpService({ baseURL: "http://localhost" });
    (service as unknown as { client: unknown }).client = {
        async get(url: string, config?: { params?: Record<string, unknown> }) {
            calls.push({ url, params: config?.params });
            await new Promise((resolve) => setTimeout(resolve, 20));
            const language =
                (config?.params?.language as string | undefined) ?? "none";
            return {
                data: {
                    code: 200,
                    data: {
                        id: "1",
                        slug: "shared",
                        title: `title-${language}`,
                        language,
                        status: "published",
                    },
                },
            };
        },
    };
    return { service, calls };
}

test("concurrent reads of the same slug in different languages do not share a response", async () => {
    const { service, calls } = realHttpWithStubbedAxios();
    const sdk = new ArticleSDK(service);
    const [zh, en] = await Promise.all([
        sdk.getBySlug("shared", "zh-CN"),
        sdk.getBySlug("shared", "en-US"),
    ]);
    assert.equal(zh?.language, "zh-CN");
    assert.equal(en?.language, "en-US");
    assert.equal(zh?.title, "title-zh-CN");
    assert.equal(en?.title, "title-en-US");
    assert.equal(calls.length, 2);
});

test("concurrent identical reads are still collapsed into one request", async () => {
    const { service, calls } = realHttpWithStubbedAxios();
    const sdk = new ArticleSDK(service);
    const [first, second] = await Promise.all([
        sdk.getBySlug("shared", "zh-CN"),
        sdk.getBySlug("shared", "zh-CN"),
    ]);
    assert.equal(first?.language, "zh-CN");
    assert.equal(second?.language, "zh-CN");
    assert.equal(calls.length, 1);
});

test("concurrent list pages are not collapsed either", async () => {
    const { service, calls } = realHttpWithStubbedAxios();
    await Promise.all([
        service.get("/public/articles", { params: { page: 1 } }),
        service.get("/public/articles", { params: { page: 2 } }),
    ]);
    assert.deepEqual(
        calls.map((c) => c.params),
        [{ page: 1 }, { page: 2 }],
    );
});
