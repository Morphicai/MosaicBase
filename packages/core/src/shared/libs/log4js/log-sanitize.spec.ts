import { sanitizeLogUrl, sanitizeLogValue } from "./log-sanitize";

describe("sanitizeLogValue", () => {
    it("默认脱敏 token、密码和用户敏感字段", () => {
        expect(sanitizeLogValue({ token: "secret", password: "secret", email: "a@example.com", ok: "yes" })).toEqual({
            token: "[redacted]",
            password: "[redacted]",
            email: "[redacted]",
            ok: "yes",
        });
    });

    it("redacts callback and PKCE values in nested query objects", () => {
        expect(sanitizeLogValue({ query: { code: "oauth-code", state: "oauth-state", code_verifier: "verifier", flowId: "flow", project: "sample" } })).toEqual({
            query: { code: "[redacted]", state: "[redacted]", code_verifier: "[redacted]", flowId: "[redacted]", project: "sample" },
        });
    });
});

describe("sanitizeLogUrl", () => {
    it("redacts encoded and repeated OAuth credentials while preserving the request path", () => {
        const url = sanitizeLogUrl("/api/auth/onboarding/oauth/supabase/callback?%63ode=oauth-code&code=second-code&state=oauth-state&code_challenge=challenge&project=sample");
        expect(url.startsWith("/api/auth/onboarding/oauth/supabase/callback?")).toBe(true);
        expect(url).not.toMatch(/oauth-code|second-code|oauth-state|challenge&/);
        const params = new URLSearchParams(url.split("?")[1]);
        expect(params.getAll("code")).toEqual(["[redacted]"]);
        expect(params.get("state")).toBe("[redacted]");
        expect(params.get("code_challenge")).toBe("[redacted]");
        expect(params.get("project")).toBe("sample");
    });

    it("preserves URLs without query parameters", () => {
        expect(sanitizeLogUrl("/api/auth/config")).toBe("/api/auth/config");
    });

    it("redacts enrollment tickets on both the Core and Admin paths", () => {
        const ticket = "a".repeat(43);
        for (const prefix of ["/api/system/deploy", "/api/deploy"]) {
            expect(sanitizeLogUrl(`${prefix}/onboarding/enrollments/${ticket}`)).toBe(`${prefix}/onboarding/enrollments/[redacted]`);
        }
    });

    it("redacts invitation credentials in the path", () => {
        const token = "a".repeat(43);
        expect(sanitizeLogUrl(`/api/auth/invitations/${token}/begin-verify`)).toBe("/api/auth/invitations/[redacted]/begin-verify");
        expect(sanitizeLogUrl(`/invite/%61${token.slice(1)}`)).toBe("/invite/[redacted]");
    });
});


describe("custom login credentials", () => {
    it("redacts opaque adapter values and completion receipts", () => {
        expect(sanitizeLogValue({ completionTicket: "private-receipt", transactionToken: "private-owner", values: { passphrase: "private" }, action: "authenticate" })).toEqual({ completionTicket: "[redacted]", transactionToken: "[redacted]", values: "[redacted]", action: "authenticate" });
    });
});
