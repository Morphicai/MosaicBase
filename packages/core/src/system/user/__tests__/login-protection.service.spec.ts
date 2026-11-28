import { ConfigService } from "@nestjs/config";
import { LoginProtectionService } from "../login-protection.service";

/**
 * IAtomicCacheService 的计数替身:increment 递增并记录 key,ttl 回放剩余秒数。
 * 只实现 beforeAdminSsoBegin 用到的面(requireHealthy/increment/ttl)。
 */
function countingState(remainingSeconds = 42) {
    const counts = new Map<string, number>();
    return {
        counts,
        requireHealthy: jest.fn(async () => undefined),
        increment: jest.fn(async (namespace: string, key: string) => (counts.set(key, (counts.get(key) || 0) + 1), counts.get(key)!)),
        ttl: jest.fn(async (namespace: string, key: string) => (counts.has(key) ? { exists: true, remainingSeconds } : { exists: false, remainingSeconds: 0 })),
    };
}

function service(state = countingState()) {
    return { protection: new LoginProtectionService(state as any, new ConfigService()), state };
}

describe("LoginProtectionService admin SSO begin rate limit (task 5.3)", () => {
    it("admits 30 begins per peer per window then reports the remaining wait", async () => {
        const { protection, state } = service();
        for (let i = 1; i <= 30; i++) expect(await protection.beforeAdminSsoBegin("203.0.113.7")).toBe(0);
        expect(await protection.beforeAdminSsoBegin("203.0.113.7")).toBe(42);
        expect(state.counts.get("sso-begin:peer:" + protection["hash"]("203.0.113.7"))).toBe(31);
    });

    it("counts peers independently and never trusts the peer string as the raw key", async () => {
        const { protection, state } = service();
        for (let i = 0; i < 30; i++) await protection.beforeAdminSsoBegin("203.0.113.7");
        expect(await protection.beforeAdminSsoBegin("198.51.100.9")).toBe(0);
        for (const key of state.counts.keys()) expect(key).not.toContain("203.0.113.7");
    });

    it("falls back to a 1 second wait when the counter window already lapsed", async () => {
        const { protection, state } = service();
        for (let i = 0; i < 30; i++) await protection.beforeAdminSsoBegin("203.0.113.7");
        // 窗口已过期但计数仍超限:回放 exists=false,服务仍要求至少等 1 秒而不是放行。
        state.counts.set("sso-begin:peer:" + protection["hash"]("203.0.113.7"), 99);
        state.ttl.mockImplementation(async () => ({ exists: false, remainingSeconds: 0 }));
        expect(await protection.beforeAdminSsoBegin("203.0.113.7")).toBe(1);
    });
});
