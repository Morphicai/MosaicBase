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
