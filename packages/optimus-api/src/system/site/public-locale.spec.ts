import { resolveLocale } from "./public-locale";

const enabled = ["zh-CN", "en-US", "fr-FR"];

describe("public locale negotiation", () => {
    it("uses the canonical enabled cookie before the browser, ignoring invalid and duplicated preferences", () => {
        expect(resolveLocale(enabled, "session=ignored; mosaic_locale=ZH-cn", "en-US"))
            .toMatchObject({ locale: "zh-CN", source: "preference" });
        expect(resolveLocale(enabled, "mosaic_locale=ja-JP", "fr-FR")).toMatchObject({ locale: "fr-FR", source: "browser" });
        expect(resolveLocale(enabled, "mosaic_locale=zh-CN; mosaic_locale=fr-FR", "en-US")).toMatchObject({ locale: "en-US", source: "browser" });
    });

    it("orders browser hints by weight then client order and can match a bare language", () => {
        expect(resolveLocale(enabled, "", "ZH-cn;q=0.6, en;q=0.9").locale).toBe("en-US");
        expect(resolveLocale(enabled, "", "ja-JP, fr;q=0.8, zh;q=0.8").locale).toBe("fr-FR");
        expect(resolveLocale(["en-GB", "en-US"], "", "en").locale).toBe("en-US");
        expect(resolveLocale(enabled, "", "zh-TW, en-US;q=0.4").locale).toBe("en-US");
    });

    it("does not reselect a regional variant excluded by the browser", () => {
        expect(resolveLocale(enabled, "", "fr-FR;q=0,fr;q=1,en-US;q=0.5"))
            .toMatchObject({ locale: "en-US", source: "browser" });
        expect(resolveLocale(enabled, "", "fr-FR;q=0,fr;q=1,zh;q=0.5").locale).toBe("zh-CN");
    });

    it("uses product English rather than the first enabled language when no hint matches", () => {
        expect(resolveLocale(["zh-CN"], "", "ja-JP, *, zh;q=broken, zh-CN;q=0"))
            .toEqual({ locale: "en-US", fallbackLocale: "en-US", supportedLocales: ["zh-CN"], source: "fallback" });
        expect(resolveLocale(enabled, "", "en-US;q=0").source).toBe("fallback");
    });
});
