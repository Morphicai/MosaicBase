import { defaultSiteConfig, parseSiteConfig, resolveSiteConfig, parseResolvedSiteConfig } from "@optimus/site-contract";

/** 在默认配置上改一处，构造校验用例。 */
const config = (patch: Record<string, unknown>) => ({ ...defaultSiteConfig("https://example.test"), ...patch });

describe("site config language contract", () => {
    it("keeps the declared language baseline on a fresh default config", () => {
        const parsed = parseSiteConfig(defaultSiteConfig());
        expect(parsed.defaultLanguage).toBe("zh-CN");
        expect(parsed.enabledLanguages).toEqual(["zh-CN", "en-US"]);
        // 默认语言必须有文案——它是所有回退的终点。
        expect(parsed.copy["zh-CN"]).toBeDefined();
    });

    it("rejects copy for a language that is not enabled", () => {
        const base = defaultSiteConfig();
        const copy = { ...base.copy, "fr-FR": { ...base.copy["zh-CN"], name: "Français" } };
        expect(() => parseSiteConfig(config({ copy }))).toThrow(/undeclared language: fr-FR/);
    });

    it("rejects an empty or duplicated enabled language list", () => {
        expect(() => parseSiteConfig(config({ enabledLanguages: [] }))).toThrow(/at least one language/);
        expect(() => parseSiteConfig(config({ enabledLanguages: ["zh-CN", "zh-CN"] }))).toThrow(/duplicates/);
    });

    it("rejects a default language outside the enabled list and a missing default copy", () => {
        expect(() => parseSiteConfig(config({ defaultLanguage: "fr-FR" }))).toThrow(/must be one of/);
        const base = defaultSiteConfig();
        const copy = { "en-US": base.copy["en-US"] };
        expect(() => parseSiteConfig(config({ copy }))).toThrow(/must contain the default language/);
    });

    it("accepts an enabled language without copy so it can fall back", () => {
        const base = defaultSiteConfig();
        const copy = { "zh-CN": base.copy["zh-CN"] };
        expect(parseSiteConfig(config({ copy })).enabledLanguages).toEqual(["zh-CN", "en-US"]);
    });

    it("still refuses unknown fields at every level, including inside copy", () => {
        expect(() => parseSiteConfig(config({ secretKey: "x" }))).toThrow(/unknown fields: secretKey/);
        const base = defaultSiteConfig();
        const copy = { "zh-CN": { ...base.copy["zh-CN"], hidden: true } };
        expect(() => parseSiteConfig(config({ copy }))).toThrow(/site\.copy\.zh-CN contains unknown fields: hidden/);
    });

    it("resolves the requested language and flags a fallback as copy missing", () => {
        const base = defaultSiteConfig();
        const parsed = parseSiteConfig(config({ copy: { "zh-CN": base.copy["zh-CN"] } }));

        const zh = resolveSiteConfig(parsed, "zh-CN");
        expect({ language: zh.language, copyMissing: zh.copyMissing }).toEqual({
            language: "zh-CN",
            copyMissing: false,
        });
        expect(zh.name).toBe(base.copy["zh-CN"].name);

        // en-US 已启用但没有文案：回退默认语言并标记，而不是伪造已翻译的内容。
        const en = resolveSiteConfig(parsed, "en-US");
        expect({ language: en.language, copyMissing: en.copyMissing }).toEqual({
            language: "zh-CN",
            copyMissing: true,
        });
        expect(en.name).toBe(base.copy["zh-CN"].name);
    });

    it("defaults to the configured default language when no language is requested", () => {
        const parsed = parseSiteConfig(defaultSiteConfig());
        expect(resolveSiteConfig(parsed)).toEqual(resolveSiteConfig(parsed, "zh-CN"));
    });

    it("throws for a language that is not enabled instead of silently degrading", () => {
        const parsed = parseSiteConfig(defaultSiteConfig());
        expect(() => resolveSiteConfig(parsed, "fr-FR")).toThrow(/not enabled: fr-FR/);
    });

    it("keeps publicUrl, logoUrl and the SEO image independent of the language", () => {
        const parsed = parseSiteConfig(config({ publicUrl: "https://fixed.test", logoUrl: "/logo.png" }));
        const zh = resolveSiteConfig(parsed, "zh-CN"),
            en = resolveSiteConfig(parsed, "en-US");
        for (const resolved of [zh, en]) {
            expect({
                publicUrl: resolved.publicUrl,
                logoUrl: resolved.logoUrl,
                imageUrl: resolved.seo.imageUrl,
            }).toEqual({ publicUrl: "https://fixed.test", logoUrl: "/logo.png", imageUrl: "/social-preview.png" });
        }
    });

    it("round-trips the resolved public shape through its own validator", () => {
        const parsed = parseSiteConfig(defaultSiteConfig());
        const resolved = resolveSiteConfig(parsed, "en-US");
        expect(parseResolvedSiteConfig(resolved)).toEqual(resolved);
        expect(() => parseResolvedSiteConfig({ ...resolved, extra: 1 })).toThrow(/unknown fields: extra/);
    });
});
