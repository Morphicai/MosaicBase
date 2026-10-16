import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { ArticleSDK } from "../business/ArticleSDK";
import { BaseHttpService } from "../http/BaseHttpService";

test("actual HTTP distinguishes missing articles, server failure, malformed success and valid empty lists", async () => {
    const requests: string[] = [];
    const server = createServer((req, res) => {
        requests.push(req.url!);
        res.setHeader("Content-Type", "application/json");
        if (req.url?.includes("missing")) {
            res.statusCode = 404;
            res.end("{}");
        } else if (req.url?.includes("offline")) {
            res.statusCode = 503;
            res.end("{}");
        } else if (req.url?.includes("broken"))
            res.end(JSON.stringify({ code: 200, data: { status: "draft" } }));
        else if (req.url?.includes("/slug/"))
            res.end(
                JSON.stringify({
                    code: 200,
                    data: {
                        id: 2,
                        slug: "encoded",
                        title: "Published",
                        status: "published",
                    },
                }),
            );
        else
            res.end(
                JSON.stringify({
                    code: 200,
                    data: {
                        items: [],
                        total: 0,
                        page: 1,
                        pageSize: 10,
                        totalPages: 0,
                    },
                }),
            );
    });
    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
    );
    const sdk = new ArticleSDK(
        new BaseHttpService({
            baseURL:
                "http://127.0.0.1:" +
                (server.address() as { port: number }).port,
        }),
    );
    try {
        assert.equal(await sdk.getBySlug("missing", "en-US"), null);
        await assert.rejects(
            sdk.getBySlug("offline"),
            (error) => (error as { status?: number }).status === 503,
        );
        await assert.rejects(sdk.list({ keyword: "offline" }));
        await assert.rejects(sdk.getBySlug("broken"), /Invalid public article/);
        assert.equal((await sdk.list()).total, 0);
        assert.equal((await sdk.getBySlug("a/b? c#d"))?.id, "2");
        assert(
            requests.some((path) => path.includes("/slug/a%2Fb%3F%20c%23d")),
        );
    } finally {
        await new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
        );
    }
});

test("connection failures cannot masquerade as a missing article or an empty list", async () => {
    const sdk = new ArticleSDK(
        new BaseHttpService({ baseURL: "http://127.0.0.1:0", timeout: 1000 }),
    );
    await assert.rejects(sdk.getById("7"));
    await assert.rejects(sdk.list());
});

test("published article and site readers reject HTTP200 business failure even with valid data", async () => {
    const { SiteSDK } = await import("../business/SiteSDK");
    const { defaultSiteConfig, resolveSiteConfig } = await import(
        "@mosaic-base/site-contract"
    );
    const article = { id: 1, slug: "x", title: "X", status: "published" };
    const server = createServer((req, res) => {
        const data = req.url?.includes("/site")
            ? resolveSiteConfig(defaultSiteConfig())
            : req.url?.includes("/slug/")
            ? article
            : {
                  items: [article],
                  total: 1,
                  page: 1,
                  pageSize: 10,
                  totalPages: 1,
              };
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ code: 500, data }));
    });
    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
    );
    const http = new BaseHttpService({
        baseURL:
            "http://127.0.0.1:" + (server.address() as { port: number }).port,
    });
    try {
        await assert.rejects(new ArticleSDK(http).getBySlug("x"), {
            status: 502,
        });
        await assert.rejects(new ArticleSDK(http).list(), { status: 502 });
        await assert.rejects(new SiteSDK(http).getConfig(), { status: 502 });
    } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
});
