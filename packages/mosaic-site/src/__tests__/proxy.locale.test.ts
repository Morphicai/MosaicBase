/**
 * @jest-environment <rootDir>/jest.environment.web.cjs
 */
jest.mock('@mosaic-base/site-kit/server', () => ({ withPublicSdk: async (_key: string, read: (sdk: unknown) => unknown) => read({ getConfig: async () => { const response = await fetch('http://fixture.test/api/public/site'); return (await response.json()).data; } }) }));
import { NextRequest } from "next/server";

/**
 * proxy 的语言前缀行为（portal-content-rendering：内容驱动的公开页面使用语言前缀 URL）。
 *
 * proxy 里保留上次成功的语言用于故障降级，所以每个用例都用 `jest.resetModules()` 重新加载，
 * 避免上一个用例缓存的默认语言影响下一个。
 */

type Gateway = { defaultLanguage?: string; siteFails?: boolean };

function mockGateway({ defaultLanguage = "zh-CN", siteFails = false }: Gateway = {}) {
    const requested: string[] = [];
    global.fetch = jest.fn(async (input: unknown) => {
        const url = String(input);
        requested.push(url);
        if (url.includes("/api/public/zone-routes")) return new Response(JSON.stringify({ code: 200, data: [] }));
        if (url.includes("/api/public/site")) {
            if (siteFails) throw new Error("gateway down");
            return new Response(JSON.stringify({ code: 200, data: { language: defaultLanguage } }));
        }
        return new Response(JSON.stringify({ code: 404 }), { status: 404 });
    }) as unknown as typeof fetch;
    return requested;
}

async function run(path: string, init: { method?: string } = {}) {
    const { proxy } = await import("../proxy");
    return proxy(new NextRequest(`http://localhost:8086${path}`, init));
}

const location = (response: Response) => response.headers.get("location");
const passedThrough = (response: Response) => response.headers.get("x-middleware-next") === "1";

beforeEach(() => {
    jest.resetModules();
    delete (process.env as Record<string, string | undefined>).OPTIMUS_INTERNAL_CALL_SECRET;
});

describe("unprefixed content paths", () => {
    it("redirects the home page temporarily without caching to the default language", async () => {
        mockGateway({ defaultLanguage: "zh-CN" });
        const response = await run("/");
        expect(response.status).toBe(307);
        expect(location(response)).toBe("http://localhost:8086/zh-CN");
    });

    it("follows the language the site configures as its default", async () => {
        mockGateway({ defaultLanguage: "en-US" });
        const response = await run("/blog");
        expect(response.status).toBe(307);
        expect(location(response)).toBe("http://localhost:8086/en-US/blog");
    });

    it("keeps the rest of the path and the query string", async () => {
        mockGateway({ defaultLanguage: "en-US" });
        const response = await run("/blog/some-post?utm=a&x=1");
        expect(response.status).toBe(307);
        expect(location(response)).toBe("http://localhost:8086/en-US/blog/some-post?utm=a&x=1");
    });

    it("falls back to en-US when the site configuration cannot be read at all", async () => {
        mockGateway({ siteFails: true });
        const response = await run("/");
        expect(response.status).toBe(307);
        expect(location(response)).toBe("http://localhost:8086/en-US");
    });

    it("uses a changed default on the next request and the explicit baseline during failure", async () => {
        mockGateway({ defaultLanguage: "en-US" });
        await run("/");
        mockGateway({ defaultLanguage: "zh-CN" });
        const changed = await run("/");
        expect(location(changed)).toBe("http://localhost:8086/zh-CN");
        expect(changed.headers.get("cache-control")).toBe("no-store");
        mockGateway({ siteFails: true });
        expect(location(await run("/"))).toBe("http://localhost:8086/en-US");
    });

    it("does not redirect a write", async () => {
        mockGateway();
        const response = await run("/blog", { method: "POST" });
        expect(response.status).not.toBe(307);
        expect(location(response)).toBeNull();
    });
});

describe("paths that must be left alone", () => {
    it.each([
        "/products",
        "/use-cases",
        "/pricing",
        "/docs/getting-started",
        "/auth/callback",
        "/profile",
        "/sitemap.xml",
        "/robots.txt",
        "/logo.png",
        "/blogging",
    ])("passes %s through untouched", async (path) => {
        mockGateway();
        const response = await run(path);
        expect(location(response)).toBeNull();
        expect(passedThrough(response)).toBe(true);
    });

    it("does not redirect a path that already has a language", async () => {
        mockGateway();
        for (const path of ["/zh-CN", "/en-US/blog", "/en-US/blog/post"]) {
            const response = await run(path);
            expect(location(response)).toBeNull();
            expect(passedThrough(response)).toBe(true);
        }
    });
});

describe("the language reaches the page", () => {
    it("passes the URL's language to the render as a request header", async () => {
        mockGateway();
        const response = await run("/en-US/blog");
        expect(response.headers.get("x-middleware-request-x-mosaic-locale")).toBe("en-US");
    });

    it("sets no language header for a page that has none", async () => {
        mockGateway();
        const response = await run("/products");
        expect(response.headers.get("x-middleware-request-x-mosaic-locale")).toBeNull();
    });
});

describe("existing behaviour is unchanged", () => {
    it("still blocks demo pages in production", async () => {
        mockGateway();
        const env = process.env as Record<string, string | undefined>;
        const previous = env.NODE_ENV;
        env.NODE_ENV = "production";
        try {
            const response = await run("/debug-login");
            expect(response.headers.get("x-middleware-rewrite")).toContain("/__blocked");
        } finally {
            env.NODE_ENV = previous;
        }
    });
});

describe("proxy: retired /news routes", () => {
    it("redirects /news to the blog under the default language, permanently", async () => {
        mockGateway({ defaultLanguage: "zh-CN" });
        const response = await run("/news");
        expect(response.status).toBe(301);
        expect(new URL(location(response)!).pathname).toBe("/zh-CN/blog");
    });

    it("carries the slug and the query string over, and follows a non-default site language", async () => {
        mockGateway({ defaultLanguage: "en-US" });
        const response = await run("/news/hello-world?utm=1");
        expect(response.status).toBe(301);
        const url = new URL(location(response)!);
        expect(url.pathname).toBe("/en-US/blog/hello-world");
        expect(url.search).toBe("?utm=1");
    });

    it("does not touch paths that merely start with the same letters", async () => {
        mockGateway();
        expect(passedThrough(await run("/newsletter"))).toBe(true);
    });

    it("does not redirect writes", async () => {
        mockGateway();
        expect(passedThrough(await run("/news", { method: "POST" }))).toBe(true);
    });
});
