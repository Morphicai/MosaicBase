import { inspect } from "node:util";
import { SensitiveString, REDACTED, isSensitiveString } from "./sensitive-string";
import { sanitizeLogValue } from "../libs/log4js/log-sanitize";

describe("SensitiveString", () => {
    const secret = new SensitiveString("sk_live_fixture");

    it("redacts every default stringification path and only reveal() returns the value", () => {
        expect(secret.toString()).toBe(REDACTED);
        expect(`${secret}`).toBe(REDACTED);
        expect("key=" + secret).toBe(`key=${REDACTED}`);
        expect(JSON.stringify({ apiKey: secret })).toBe(`{"apiKey":"${REDACTED}"}`);
        expect(inspect(secret)).toBe(REDACTED);
        expect(inspect({ apiKey: secret }, false, 3)).not.toContain("sk_live_fixture");
        expect(inspect({ apiKey: secret }, false, 3)).toContain(REDACTED);
        expect(String(secret)).toBe(REDACTED);
        expect(secret.reveal()).toBe("sk_live_fixture");
        expect(isSensitiveString(secret)).toBe(true);
        expect(isSensitiveString("plain")).toBe(false);
    });

    it("is redacted by the default log sanitizer and by the console capture path", () => {
        expect(sanitizeLogValue({ apiKey: secret, nested: { token: secret } })).toEqual({ apiKey: "[redacted]", nested: { token: "[redacted]" } });
        const lines: string[] = [];
        const original = console.log;
        console.log = (...args: unknown[]) => { lines.push(args.map(arg => inspect(arg)).join(" ")); };
        try { console.log("sending with", secret, { headers: { Authorization: `Bearer ${secret}` } }); }
        finally { console.log = original; }
        expect(lines.join("\n")).not.toContain("sk_live_fixture");
    });

    it("rejects non-string input", () => {
        expect(() => new SensitiveString(undefined as unknown as string)).toThrow(TypeError);
    });
});
