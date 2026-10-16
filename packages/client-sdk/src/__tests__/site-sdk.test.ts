import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultSiteConfig, resolveSiteConfig } from "@mosaic-base/site-contract";
import { createOptimusClient } from "../index";
import { SiteSDK } from "../business/SiteSDK";
import type { BaseHttpService } from "../http/BaseHttpService";

/**
 * 站点配置客户端（client-sdk 规格「站点配置客户端」的四个场景）。
 *
 * 载荷用契约自己的 `defaultSiteConfig` + `resolveSiteConfig` 生成，而不是手写一个"看起来像"
 * 的对象——这样契约改动时，这里会跟着失败，而不是各自漂移。
 */

type Recorded = { url: string; params?: Record<string, unknown> };

function http(respond: (params?: Record<string, unknown>) => unknown) {
    const requests: Recorded[] = [];
    return {
        requests,
        async get(url: string, options?: { params?: Record<string, unknown> }) {
            requests.push({ url, params: options?.params });
            return respond(options?.params);
        },
    };
}

const asHttp = (value: unknown) => value as BaseHttpService;

test("reads the site configuration in the requested language", async () => {
    const site = defaultSiteConfig("https://example.test");
    const fake = http((params) => ({
        code: 200,
        data: resolveSiteConfig(site, params?.language as string | undefined),
    }));
    const result = await new SiteSDK(asHttp(fake)).getConfig("en-US");

    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0].url, "/public/site");
    assert.deepEqual(fake.requests[0].params, { language: "en-US" });
    assert.equal(result.language, "en-US");
    assert.equal(result.copyMissing, false);
    assert.equal(result.name, site.copy["en-US"].name);
    assert.deepEqual(result.enabledLanguages, site.enabledLanguages);
});

test("leaves the language out when none is given", async () => {
    const fake = http(() => ({
        code: 200,
        data: resolveSiteConfig(defaultSiteConfig()),
    }));
    await new SiteSDK(asHttp(fake)).getConfig();
    assert.equal(fake.requests[0].params, undefined);
});

test("a language with no copy yet comes back as a visible fallback", async () => {
    const site = defaultSiteConfig();
    const target = site.enabledLanguages.find(
        (language) => language !== site.defaultLanguage,
    )!;
    delete site.copy[target];
    const fake = http((params) => ({
        code: 200,
        data: resolveSiteConfig(site, params?.language as string | undefined),
    }));
    const result = await new SiteSDK(asHttp(fake)).getConfig(target);

    assert.equal(result.copyMissing, true);
    // 实际采用的是默认语言，调用方能据此区分，而不是被悄悄蒙过去。
    assert.equal(result.language, site.defaultLanguage);
});

test("a language the site has not enabled is an error, not a silent default", async () => {
    const fake = http(() => {
        throw Object.assign(new Error("site.language is not enabled: fr-FR"), {
            status: 400,
        });
    });
    await assert.rejects(
        () => new SiteSDK(asHttp(fake)).getConfig("fr-FR"),
        /not enabled/,
    );
    // 没有"再用默认语言试一次"：恰好一次请求。
    assert.equal(fake.requests.length, 1);
});

test("a response that breaks the contract is reported, not passed on", async () => {
    const broken = { ...resolveSiteConfig(defaultSiteConfig()) } as Record<
        string,
        unknown
    >;
    delete broken.enabledLanguages;
    const fake = http(() => ({ code: 200, data: broken }));
    await assert.rejects(() => new SiteSDK(asHttp(fake)).getConfig());
});

test("the business client exposes the site configuration client", () => {
    const client = createOptimusClient({ http: http(() => ({})) as never });
    assert.equal(client.site instanceof SiteSDK, true);
});
