import assert from "node:assert/strict";
import test from "node:test";
import { adminOAuthLoginUrl } from "../src/lib/oauth-interaction";

test("OAuth login handoff uses the configured public Admin origin", () => {
    const target = adminOAuthLoginUrl("https://cms-admin.example.com", "interaction-id");
    assert.equal(target?.toString(), "https://cms-admin.example.com/login?oauth=interaction-id");
    assert.equal(adminOAuthLoginUrl("https://cms-admin.example.com")?.toString(), "https://cms-admin.example.com/login");
});

test("OAuth login handoff fails closed without a valid public Admin origin", () => {
    assert.equal(adminOAuthLoginUrl(undefined, "interaction-id"), undefined);
    assert.equal(adminOAuthLoginUrl("not-a-url", "interaction-id"), undefined);
    assert.equal(adminOAuthLoginUrl("file:///tmp/admin", "interaction-id"), undefined);
});
