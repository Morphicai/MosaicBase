import { uiText } from "../ui-text";

describe("uiText", () => {
    it("uses Chinese for any zh locale", () => {
        expect(uiText("zh-CN").blog).toBe("博客");
        expect(uiText("zh-TW").next).toBe("下一页");
    });

    it("uses English for English and falls back to English for any other language", () => {
        expect(uiText("en-US").blog).toBe("Blog");
        expect(uiText("fr-FR").blog).toBe("Blog");
        expect(uiText(undefined).blog).toBe("Blog");
        expect(uiText(null).blog).toBe("Blog");
    });

    it("formats the page counter in the language", () => {
        expect(uiText("zh-CN").pageOf(2, 5)).toBe("第 2 / 5 页");
        expect(uiText("en-US").pageOf(2, 5)).toBe("Page 2 of 5");
    });
});

describe("uiText: article, preview, auth dialog and 404 strings", () => {
    const keys = [
        "author",
        "published",
        "views",
        "tags",
        "previewBanner",
        "createAccount",
        "signInTitle",
        "closeSignInDialog",
        "notFoundTitle",
        "notFoundDescription",
        "backToHome",
    ] as const;

    it("has a non-empty string for every key in both languages", () => {
        for (const language of ["zh-CN", "en-US"]) {
            for (const key of keys) {
                const value = uiText(language)[key];
                expect(typeof value).toBe("string");
                expect(value).not.toBe("");
            }
        }
    });

    it("localizes the article meta labels", () => {
        const zh = uiText("zh-CN");
        expect([zh.author, zh.published, zh.views, zh.tags]).toEqual(["作者", "发布时间", "浏览量", "标签"]);
        const en = uiText("en-US");
        expect([en.author, en.published, en.views, en.tags]).toEqual(["Author", "Published", "Views", "Tags"]);
    });

    it("localizes the preview banner, the auth dialog and the 404 page", () => {
        expect(uiText("zh-CN").previewBanner).toBe("授权预览 · 未发布内容 · 过期 1 小时");
        expect(uiText("en-US").previewBanner).toMatch(/preview/i);
        expect(uiText("zh-CN").createAccount).toBe("创建账户");
        expect(uiText("en-US").createAccount).toBe("Create account");
        expect(uiText("en-US").signInTitle).toBe("Sign in");
        expect(uiText("en-US").closeSignInDialog).toBe("Close sign-in dialog");
        expect(uiText("zh-CN").notFoundTitle).toBe("页面未找到");
        expect(uiText("en-US").notFoundTitle).toBe("Page Not Found");
        expect(uiText("zh-CN").backToHome).toBe("返回首页");
        expect(uiText("en-US").backToHome).toBe("Back to Home");
    });

    it("keeps the English fallback for languages without their own set, and for no language", () => {
        for (const language of ["fr-FR", undefined, null]) {
            expect(uiText(language).author).toBe("Author");
            expect(uiText(language).notFoundTitle).toBe("Page Not Found");
        }
    });
});

describe("blog search and docs button texts", () => {
    it("exist in both languages and the keyword is interpolated", () => {
        expect(uiText("zh-CN").searchButton).toBe("搜索");
        expect(uiText("en-US").searchButton).toBe("Search");
        expect(uiText("zh-CN").noMatches("春天")).toContain("春天");
        expect(uiText("en-US").noMatches("spring")).toContain("spring");
        expect(uiText("zh-CN").viewDocs).toBe("查看文档");
        expect(uiText("en-US").viewDocs).toBe("View Docs");
    });
    it("falls back to English for a language without built-in text", () => {
        expect(uiText("ja-JP").searchPlaceholder).toBe(uiText("en-US").searchPlaceholder);
    });
});
