import {
    defaultSiteConfig,
    parseSiteConfig,
    resolveSiteConfig,
    parseResolvedSiteConfig,
    SITE_ICONS,
} from "@optimus/site-contract";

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
    });
});

describe("home highlight icons", () => {
    /** 把 highlights 放进某个语言的文案里，构造校验用例。 */
    const withHighlights = (highlights: unknown[], code = "zh-CN") => {
        const base = defaultSiteConfig("https://example.test");
        const copy = { ...base.copy, [code]: { ...base.copy[code], home: { ...base.copy[code].home, highlights } } };
        return { ...base, copy };
    };

    it("exports a fixed set of 18 icons", () => {
        expect(SITE_ICONS).toHaveLength(18);
        expect(new Set(SITE_ICONS).size).toBe(18);
    });

    it("accepts every icon in the set", () => {
        const highlights = SITE_ICONS.slice(0, 6).map((icon) => ({ title: icon, description: "", icon }));
        const parsed = parseSiteConfig(withHighlights(highlights));
        expect(parsed.copy["zh-CN"].home.highlights.map((h) => h.icon)).toEqual(SITE_ICONS.slice(0, 6));
        for (const icon of SITE_ICONS) {
            expect(() => parseSiteConfig(withHighlights([{ title: "t", description: "", icon }]))).not.toThrow();
        }
    });

    it("passes the icon through to the public shape and keeps it through its own validator", () => {
        const parsed = parseSiteConfig(withHighlights([{ title: "Fast", description: "d", icon: "Zap" }], "en-US"));
        const resolved = resolveSiteConfig(parsed, "en-US");
        expect(resolved.home.highlights[0].icon).toBe("Zap");
        expect(parseResolvedSiteConfig(resolved)).toEqual(resolved);
    });

    it("rejects an unknown icon and says which entry it is", () => {
        const bad = withHighlights([
            { title: "ok", description: "", icon: "Zap" },
            { title: "bad", description: "", icon: "Skull" },
        ]);
        expect(() => parseSiteConfig(bad)).toThrow(/zh-CN.*highlights\.1.*icon.*Skull/s);
    });

    it("rejects a non-string icon, including an empty one", () => {
        for (const icon of [1, null, "", "zap", { name: "Zap" }]) {
            expect(() => parseSiteConfig(withHighlights([{ title: "t", description: "", icon }]))).toThrow(/icon/);
        }
    });

    it("rejects an unknown icon in the public shape too, so a stale server cannot leak one", () => {
        const resolved = resolveSiteConfig(parseSiteConfig(defaultSiteConfig()), "zh-CN");
        const broken = { ...resolved, home: { ...resolved.home, highlights: [{ title: "t", description: "", icon: "Skull" }] } };
        expect(() => parseResolvedSiteConfig(broken)).toThrow(/icon/);
    });

    it("treats an entry without an icon as valid and leaves the field out of the public shape", () => {
        const parsed = parseSiteConfig(withHighlights([{ title: "Plain", description: "d" }], "en-US"));
        const resolved = resolveSiteConfig(parsed, "en-US");
        expect(resolved.home.highlights[0]).toEqual({ title: "Plain", description: "d" });
        expect("icon" in resolved.home.highlights[0]).toBe(false);
        expect(JSON.stringify(resolved)).not.toContain('"icon"');
    });

    it("still accepts a configuration saved before icons existed", () => {
        // 旧形状：highlights 项只有 title / description，且整份配置没有任何图标。
        const legacy = withHighlights([
            { title: "A", description: "a" },
            { title: "B", description: "b" },
        ]);
        expect(() => parseSiteConfig(legacy)).not.toThrow();
    });

    it("still refuses other unknown fields on a highlight", () => {
        expect(() => parseSiteConfig(withHighlights([{ title: "t", description: "", color: "red" }]))).toThrow(
            /unknown fields: color/,
        );
    });
});

describe("default site configuration content", () => {
    const base = defaultSiteConfig();
    const languages = Object.keys(base.copy);

    it("is valid and keeps the zh-CN / en-US baseline", () => {
        expect(() => parseSiteConfig(base)).not.toThrow();
        expect(languages.sort()).toEqual(["en-US", "zh-CN"]);
    });

    it("shows one group of exactly six highlights in each language, each with an icon", () => {
        for (const code of languages) {
            const highlights = base.copy[code].home.highlights;
            expect(highlights).toHaveLength(6);
            for (const h of highlights) {
                expect(h.title.trim()).not.toBe("");
                expect(h.description.trim()).not.toBe("");
                expect(SITE_ICONS).toContain(h.icon);
            }
            expect(new Set(highlights.map((h) => h.title)).size).toBe(6);
        }
    });

    it("uses the same icon for the same entry in both languages", () => {
        const icons = (code: string) => base.copy[code].home.highlights.map((h) => h.icon);
        expect(icons("zh-CN")).toEqual(icons("en-US"));
        expect(new Set(icons("en-US")).size).toBe(6);
    });

    it("does not point the social preview at a file nobody ships", () => {
        // 默认值曾是 /social-preview.png，但仓库里没有这个文件：全新安装会对外声明一张 404 的预览图。
        expect(base.seo.imageUrl).toBe("");
        expect(base.logoUrl).toBe("");
    });

    it("makes no numeric claim about usage, availability or support hours", () => {
        // 默认文案里任何数字都视为无来源的声称：客户数、可用性百分比、7x24 之类。
        for (const code of languages) {
            const copy = base.copy[code];
            const strings = [
                copy.name,
                copy.description,
                copy.home.eyebrow,
                copy.home.title,
                copy.home.description,
                copy.home.action.label,
                ...copy.home.highlights.flatMap((h) => [h.title, h.description]),
                ...copy.navigation.map((l) => l.label),
                copy.footer.text,
                ...copy.footer.links.map((l) => l.label),
            ];
            for (const s of strings) expect(s).not.toMatch(/[0-9０-９]|%|％/);
        }
    });

    it("does not present planned work as a shipped feature", () => {
        // 规划中的能力不进默认文案：Coming Soon / 即将推出 之类的措辞，以及已知尚不存在的能力。
        const text = JSON.stringify(base.copy);
        expect(text).not.toMatch(/coming soon|即将|敬请期待|roadmap|路线图|drag-and-drop|拖拽/i);
    });

    it("keeps every default link on a page the portal serves", () => {
        const served = new Set(["/", "/blog", "/docs", "/docs/getting-started"]);
        for (const code of languages) {
            const copy = base.copy[code];
            for (const l of [copy.home.action, ...copy.navigation, ...copy.footer.links]) {
                expect(served.has(l.href)).toBe(true);
            }
        }
    });
});
