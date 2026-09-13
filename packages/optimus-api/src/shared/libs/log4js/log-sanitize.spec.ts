import { sanitizeLogValue } from "./log-sanitize";

describe("sanitizeLogValue", () => {
    it("默认脱敏 token、密码和用户敏感字段", () => {
        expect(sanitizeLogValue({ token: "secret", password: "secret", email: "a@example.com", ok: "yes" })).toEqual({
            token: "[redacted]",
            password: "[redacted]",
            email: "[redacted]",
            ok: "yes",
        });
    });
});
