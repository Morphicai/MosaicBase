import { SITE_ICONS } from "@mosaic-base/site-contract";
import { DEFAULT_SITE_ICON, siteIcon } from "../site-icons";

describe("siteIcon", () => {
    it("maps every icon the contract allows to a component", () => {
        for (const name of SITE_ICONS) {
            const Icon = siteIcon(name);
            expect(Icon).toBeDefined();
            // lucide 的图标是 forwardRef 对象或函数；至少不是默认图标之外的空值。
            expect(["function", "object"]).toContain(typeof Icon);
        }
    });

    it("gives each allowed name its own icon rather than the default for all of them", () => {
        const distinct = new Set(SITE_ICONS.map((name) => siteIcon(name)));
        // Sparkles 本身也在集合里，所以默认图标恰好对应一个名字，其余都应各不相同。
        expect(distinct.size).toBe(SITE_ICONS.length);
    });

    it("falls back to the default icon when there is no icon or the name is unknown", () => {
        expect(siteIcon(undefined)).toBe(DEFAULT_SITE_ICON);
        expect(siteIcon(null)).toBe(DEFAULT_SITE_ICON);
        expect(siteIcon("")).toBe(DEFAULT_SITE_ICON);
        expect(siteIcon("Skull")).toBe(DEFAULT_SITE_ICON);
        // 原型链上的名字不能被当成图标。
        expect(siteIcon("constructor")).toBe(DEFAULT_SITE_ICON);
        expect(siteIcon("toString")).toBe(DEFAULT_SITE_ICON);
    });
});
