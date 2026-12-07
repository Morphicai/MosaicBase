import { OAuthCleanupService } from "./oauth-cleanup.service";

describe("OAuthCleanupService", () => {
    it("prevents overlapping runs and cleans both protocol and application state", async () => {
        let release: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const adapter = {
            cleanupExpired: jest.fn(async () => { await gate; return 2; }),
            cleanupExpiredGrants: jest.fn(async () => 1),
        };
        const service = new OAuthCleanupService(adapter as any);
        const first = service.cleanupExpired();
        expect(await service.cleanupExpired()).toBe(0);
        release!();
        expect(await first).toBe(3);
        expect(adapter.cleanupExpired).toHaveBeenCalledTimes(1);
        expect(adapter.cleanupExpiredGrants).toHaveBeenCalledTimes(1);
    });

    it("degrades to an observable empty result on database failure", async () => {
        const service = new OAuthCleanupService({
            cleanupExpired: jest.fn(async () => { throw new Error("database unavailable"); }),
            cleanupExpiredGrants: jest.fn(async () => 0),
        } as any);
        await expect(service.cleanupExpired()).resolves.toBe(0);
    });
});
