import {
    defaultSiteConfig,
    parseSiteConfig,
    resolveSiteConfig,
    parseResolvedSiteConfig,
} from "@mosaic-base/site-contract";

/** 在默认配置上改一处，构造校验用例。 */
const config = (patch: Record<string, unknown>) => ({ ...defaultSiteConfig("https://example.test"), defaultLanguage: "zh-CN", enabledLanguages: ["zh-CN", "en-US"], ...patch });

describe("site config slim contract", () => {
    it("keeps the declared language baseline on a fresh default config", () => {
        const publicUrl = "https://example.test";
        const parsed = parseSiteConfig(defaultSiteConfig(publicUrl));
        expect(parsed.publicUrl).toBe(publicUrl);
        expect(parsed.defaultLanguage).toBe("en-US");
        expect(parsed.enabledLanguages).toEqual(["en-US", "zh-CN"]);
        // 默认语言必须有文案——它是所有回退的终点。
        expect(parsed.copy["en-US"]).toBeDefined();
        expect(parsed.copy["zh-CN"]).toBeDefined();
    });

    it("default copy no longer ships home / navigation / footer", () => {
        const parsed = parseSiteConfig(defaultSiteConfig());
        for (const code of Object.keys(parsed.copy)) {
            expect(parsed.copy[code]).not.toHaveProperty("home");
            expect(parsed.copy[code]).not.toHaveProperty("navigation");
            expect(parsed.copy[code]).not.toHaveProperty("footer");
            // 但通用文案仍在。
            expect(typeof parsed.copy[code].name).toBe("string");
            expect(typeof parsed.copy[code].description).toBe("string");
            expect(parsed.copy[code].seo).toBeDefined();
        }
    });

    it("rejects stale config that still carries home / navigation / footer (fail-closed)", () => {
        const base = defaultSiteConfig();
        const stale = {
            ...base,
            copy: {
                "zh-CN": {
                    ...base.copy["zh-CN"],
                    home: {
                        eyebrow: "",
                        title: "Old home",
                        description: "",
                        imageUrl: "",
                        action: { label: "", href: "/" },
                        highlights: [],
                    },
                },
            },
        };
        expect(() => parseSiteConfig(stale)).toThrow(/site\.copy\.zh-CN contains unknown fields: home/);

        const staleNav = {
            ...base,
            copy: {
                "zh-CN": { ...base.copy["zh-CN"], navigation: [] },
            },
        };
        expect(() => parseSiteConfig(staleNav)).toThrow(/unknown fields: navigation/);

        const staleFooter = {
            ...base,
            copy: {
                "zh-CN": { ...base.copy["zh-CN"], footer: { text: "", links: [] } },
            },
        };
        expect(() => parseSiteConfig(staleFooter)).toThrow(/unknown fields: footer/);

        // 顶层 UNKNOWN 字段同样拒绝（即便老形状里它们曾经在 copy 之下也
        // 不是顶层字段——这条用例确保旧扁平结构整体都吃 400）。
        const staleFlat = {
            ...base,
            home: {},
        };
        expect(() => parseSiteConfig(staleFlat)).toThrow(/site contains unknown fields: home/);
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

    it("resolved shape drops home / footer / navigation", () => {
        const parsed = parseSiteConfig(defaultSiteConfig());
        const resolved = resolveSiteConfig(parsed, "zh-CN");
        expect(resolved).not.toHaveProperty("home");
        expect(resolved).not.toHaveProperty("footer");
        expect(resolved).not.toHaveProperty("navigation");
        // 但保留通用字段与回退元信息。
        expect(resolved.name).toBe(parsed.copy["zh-CN"].name);
        expect(resolved.description).toBe(parsed.copy["zh-CN"].description);
        expect(resolved.seo.imageUrl).toBe(parsed.seo.imageUrl);
        expect(resolved.enabledLanguages).toEqual(parsed.enabledLanguages);
    });

    it("defaults to the configured default language when no language is requested", () => {
        const parsed = parseSiteConfig(defaultSiteConfig());
        expect(resolveSiteConfig(parsed)).toEqual(resolveSiteConfig(parsed, "en-US"));
    });

    it("throws for a language that is not enabled instead of silently degrading", () => {
        const parsed = parseSiteConfig(defaultSiteConfig());
        expect(() => resolveSiteConfig(parsed, "fr-FR")).toThrow(/not enabled: fr-FR/);
    });

    it("keeps publicUrl, logoUrl and the SEO image independent of the language", () => {
        const parsed = parseSiteConfig(
            config({ publicUrl: "https://fixed.test", logoUrl: "/logo.png", seo: { imageUrl: "/share.png" } }),
        );
        const zh = resolveSiteConfig(parsed, "zh-CN"),
            en = resolveSiteConfig(parsed, "en-US");
        for (const resolved of [zh, en]) {
            expect({
                publicUrl: resolved.publicUrl,
                logoUrl: resolved.logoUrl,
                imageUrl: resolved.seo.imageUrl,
            }).toEqual({ publicUrl: "https://fixed.test", logoUrl: "/logo.png", imageUrl: "/share.png" });
        }
    });

    it("round-trips the resolved public shape through its own validator", () => {
        const parsed = parseSiteConfig(defaultSiteConfig());
        const resolved = resolveSiteConfig(parsed, "en-US");
        expect(parseResolvedSiteConfig(resolved)).toEqual(resolved);
        expect(() => parseResolvedSiteConfig({ ...resolved, extra: 1 })).toThrow(/unknown fields: extra/);
        // 旧形状字段也被拒。
        expect(() => parseResolvedSiteConfig({ ...resolved, home: {} })).toThrow(
            /site contains unknown fields: home/,
        );
    });

    it("makes no numeric claim about usage, availability or support hours in default copy", () => {
        // 默认文案里任何数字都视为无来源的声称：客户数、可用性百分比、7x24 之类。
        const base = defaultSiteConfig();
        for (const code of Object.keys(base.copy)) {
            const copy = base.copy[code];
            for (const s of [copy.name, copy.description, copy.seo.title, copy.seo.description]) {
                expect(s).not.toMatch(/[0-9０-９]|%|％/);
            }
        }
    });

    it("does not present planned work as a shipped feature in default copy", () => {
        // 规划中的能力不进默认文案：Coming Soon / 即将推出 之类的措辞。
        const base = defaultSiteConfig();
        const text = JSON.stringify(base.copy);
        expect(text).not.toMatch(/coming soon|即将|敬请期待|roadmap|路线图|drag-and-drop|拖拽/i);
    });

    it("keeps the social preview unset by default (no fake 404 asset)", () => {
        // 默认值曾是 /social-preview.png，但仓库里没有这个文件：全新安装会对外声明一张 404 的预览图。
        const base = defaultSiteConfig();
        expect(base.seo.imageUrl).toBe("");
        expect(base.logoUrl).toBe("");
    });
});
