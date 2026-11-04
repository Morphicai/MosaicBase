import { generateInvitationToken, hashInvitationToken, matchInvitationToken } from "../admin-invitation-token";

describe("admin-invitation-token", () => {
    it("generates url-safe 43-char tokens with deterministic hash", () => {
        const { token, tokenHash } = generateInvitationToken();
        expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
        expect(hashInvitationToken(token)).toBe(tokenHash);
    });

    it("matches only the exact token (timing-safe)", () => {
        const { token, tokenHash } = generateInvitationToken();
        expect(matchInvitationToken(token, tokenHash)).toBe(true);
        const other = generateInvitationToken();
        expect(matchInvitationToken(other.token, tokenHash)).toBe(false);
        expect(matchInvitationToken(token, "0".repeat(64))).toBe(false);
        expect(matchInvitationToken(token, "short")).toBe(false);
    });

    it("rotation invalidates the old token", () => {
        const first = generateInvitationToken();
        const second = generateInvitationToken();
        expect(second.tokenHash).not.toBe(first.tokenHash);
        expect(matchInvitationToken(first.token, second.tokenHash)).toBe(false);
    });
});
