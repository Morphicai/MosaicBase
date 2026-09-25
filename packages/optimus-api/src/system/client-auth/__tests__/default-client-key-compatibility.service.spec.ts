import { DefaultClientKeyCompatibilityService } from "../default-client-key-compatibility.service";

describe("DefaultClientKeyCompatibilityService", () => {
    it("renames only historical SQLite keys while preserving the same row objects", async () => {
        const domain = { domainKey: "legacy-client-users" };
        const realm = { realmKey: "legacy-client" };
        const connection = { connectionKey: "legacy-local-password" };
        const repository = (row: Record<string, unknown>) => ({
            findOne: jest.fn(async ({ where }: any) => Object.entries(where).every(([key, value]) => row[key] === value) ? row : null),
            save: jest.fn(async (value: any) => value),
        }) as any;
        const originalProvider = process.env.DATABASE_PROVIDER;
        process.env.DATABASE_PROVIDER = "sqlite";
        try {
            const service = new DefaultClientKeyCompatibilityService(repository(domain), repository(realm), repository(connection));
            await service.onApplicationBootstrap();
            expect(domain.domainKey).toBe("default-client-users");
            expect(realm.realmKey).toBe("default-client");
            expect(connection.connectionKey).toBe("username-password");
        } finally {
            if (originalProvider === undefined) delete process.env.DATABASE_PROVIDER;
            else process.env.DATABASE_PROVIDER = originalProvider;
        }
    });
});
