import { buildRobots } from "../robots";

const rule = (robots: ReturnType<typeof buildRobots>) => (Array.isArray(robots.rules) ? robots.rules[0] : robots.rules);

describe("buildRobots", () => {
    it("allows each served language and keeps the private paths out", () => {
        const robots = buildRobots({ publicUrl: "https://example.test", languages: ["zh-CN", "en-US"] });
        const r = rule(robots);
        expect(r.userAgent).toBe("*");
        expect(r.allow).toEqual(expect.arrayContaining(["/", "/zh-CN/", "/en-US/"]));
        expect(r.disallow).toEqual(
            expect.arrayContaining(["/api/", "/admin/", "/auth/", "/profile/", "/debug-login/"]),
        );
    });

    it("keeps the registered marketing pages indexable (components is not a debug page)", () => {
        const r = rule(buildRobots({ publicUrl: "https://example.test", languages: ["zh-CN"] }));
        expect(r.disallow).not.toContain("/components/");
    });

    it("points at this site's own sitemap, never at a placeholder host", () => {
        const robots = buildRobots({ publicUrl: "https://example.test/", languages: ["zh-CN"] });
        expect(robots.sitemap).toBe("https://example.test/sitemap.xml");
        expect(JSON.stringify(robots)).not.toContain("example.com");
    });

    it("never disallows a content page", () => {
        const r = rule(buildRobots({ publicUrl: "https://example.test", languages: ["zh-CN", "en-US"] }));
        for (const language of ["zh-CN", "en-US"]) {
            for (const disallowed of r.disallow as string[]) {
                expect(`/${language}/blog`.startsWith(disallowed)).toBe(false);
            }
        }
    });

    it("keeps the private paths out even when the site configuration could not be read", () => {
        // 配置读不到时 robots.txt 不能 5xx（抓取方会当成"全站禁止"）：仍给出保守规则，只是没有 sitemap。
        const robots = buildRobots(null);
        const r = rule(robots);
        expect(r.allow).toEqual(["/"]);
        expect(r.disallow).toEqual(expect.arrayContaining(["/api/", "/profile/"]));
        expect(robots.sitemap).toBeUndefined();
    });
});
