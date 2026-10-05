import { DEBUG_PREFIXES, PRIVATE_PREFIXES, isPrivatePath } from "../private-paths";

describe("private paths", () => {
    it("treats API, admin, auth, profile and every debug route as private", () => {
        for (const path of ["/api/health", "/admin/x", "/auth/callback", "/profile", "/debug-login", "/components/x"]) {
            expect(isPrivatePath(path)).toBe(true);
        }
    });

    it("does not treat content pages or lookalikes as private", () => {
        for (const path of ["/", "/zh-CN", "/en-US/blog", "/blogging", "/authors", "/profiles", "/apis"]) {
            expect(isPrivatePath(path)).toBe(false);
        }
    });

    it("keeps the debug list inside the private list's reach", () => {
        for (const prefix of DEBUG_PREFIXES) expect(isPrivatePath(prefix)).toBe(true);
        expect(PRIVATE_PREFIXES.length).toBeGreaterThan(DEBUG_PREFIXES.length);
    });
});
