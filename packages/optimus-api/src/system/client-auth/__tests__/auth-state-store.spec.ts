import { AuthStateStoreService } from "../auth-state-store.service";

describe("AuthStateStoreService", () => {
    it("delegates Auth semantics to the atomic cache contract", async () => {
        const cache: any = {
            setIfAbsent: jest.fn(async () => true),
            consume: jest.fn(async () => ({ hit: true, value: { state: "x" } })),
            set: jest.fn(async () => undefined),
            has: jest.fn(async () => true),
            increment: jest.fn(async () => 2),
            requireHealthy: jest.fn(async () => undefined),
        };
        const store = new AuthStateStoreService(cache);

        expect(await store.putTransaction("t", { state: "x" }, 60)).toBe(true);
        expect(await store.consumeTransaction("t")).toEqual({ state: "x" });
        await store.revokeSession("sid", 60);
        expect(await store.isSessionRevoked("sid")).toBe(true);
        expect(await store.incrementRateLimit("bucket", 60)).toBe(2);
        expect(await store.healthCheck()).toBe("healthy");
    });
});
