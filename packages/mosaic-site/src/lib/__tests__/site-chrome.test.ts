jest.mock('../../platform/server', () => require('../../../test/public-sdk-fixture.cjs'));
import { defaultSiteConfig, resolveSiteConfig } from "@mosaic-base/site-contract";

import { createServer, type Server } from "node:http";

let upstream: Server;
let endpoint: string;
let respond: (url: URL) => Reply;
let requested: string[];

type Reply = { status?: number; body?: unknown } | Error;

/** 按请求 URL 里的语言返回不同的回复；没有语言参数的是"默认语言"。 */
function mockGateway(byLanguage: Record<string, Reply>) {
    respond = (url) =>
        byLanguage[url.searchParams.get("language") ?? "default"];
    return requested;
}

const site = (language: string) => ({
    status: 200,
    body: {
        code: 200,
        data: resolveSiteConfig(
            defaultSiteConfig("https://example.test"),
            language,
        ),
    },
});

async function load() {
    jest.resetModules();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    return await import("../site-chrome");
}

beforeEach(async () => {
    requested = [];
    upstream = createServer((req, res) => {
        const url = new URL(req.url!, endpoint);
        requested.push(url.href);
        const reply = respond(url);
        if (reply instanceof Error) {
            req.destroy();
            return;
        }
        res.statusCode = reply?.status ?? 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(reply?.body));
    });
    await new Promise<void>((resolve) =>
        upstream.listen(0, "127.0.0.1", resolve),
    );
    endpoint =
        "http://127.0.0.1:" + (upstream.address() as { port: number }).port;
    process.env.MOSAIC_API_URL = endpoint + '/api';
});
afterEach(async () => {
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    delete process.env.MOSAIC_API_URL;
    jest.restoreAllMocks();
});

describe("getChromeSite", () => {
    it("returns the site configuration in the requested language", async () => {
        mockGateway({ "en-US": site("en-US") });
        const { getChromeSite } = await load();
        const result = await getChromeSite("en-US");
        expect(result?.language).toBe("en-US");
        expect(result?.name).toBeTruthy();
        expect(result?.seo).toBeDefined();
    });

    it("returns null instead of throwing when the content service is down, so unrelated pages keep working", async () => {
        mockGateway({ "en-US": new Error("ECONNREFUSED") });
        const { getChromeSite } = await load();
        await expect(getChromeSite("en-US")).resolves.toBeNull();
    });

    it("returns null on a 5xx and on a response that breaks the contract", async () => {
        mockGateway({
            a: { status: 503 },
            b: {
                status: 200,
                body: { code: 200, data: { name: "only a name" } },
            },
        });
        const { getChromeSite } = await load();
        await expect(getChromeSite("a")).resolves.toBeNull();
        await expect(getChromeSite("b")).resolves.toBeNull();
    });

    it("logs the failure rather than hiding it", async () => {
        mockGateway({ "en-US": { status: 500 } });
        const { getChromeSite } = await load();
        await getChromeSite("en-US");
        expect(console.error).toHaveBeenCalled();
    });

    it("falls back to the default language when the requested one is not enabled, so a 404 page still has a header", async () => {
        const calls = mockGateway({
            "fr-FR": { status: 400 },
            default: site("zh-CN"),
        });
        const { getChromeSite } = await load();
        const result = await getChromeSite("fr-FR");
        expect(result?.language).toBe("zh-CN");
        expect(calls).toHaveLength(2);
        expect(new URL(calls[1]).searchParams.has("language")).toBe(false);
    });

    it("does not retry forever: a default-language failure is a plain null", async () => {
        const calls = mockGateway({
            "fr-FR": { status: 400 },
            default: { status: 400 },
        });
        const { getChromeSite } = await load();
        await expect(getChromeSite("fr-FR")).resolves.toBeNull();
        expect(calls).toHaveLength(2);
    });

    it("asks for the default language when no language is known", async () => {
        const calls = mockGateway({ default: site("zh-CN") });
        const { getChromeSite } = await load();
        expect((await getChromeSite())?.language).toBe("zh-CN");
        expect(new URL(calls[0]).searchParams.has("language")).toBe(false);
    });
});
