import { AuthCredentialService } from "../auth-credential.service";

describe("AuthCredentialService", () => {
    const encodedKey = Buffer.alloc(32, 9).toString("base64");

    function setup(key = encodedKey) {
        const rows: any[] = [];
        const repo: any = {
            create: jest.fn((input: any) => ({ ...input, credentialId: String(rows.length + 1), createdAt: new Date("2026-09-23T00:00:00.000Z") })),
            save: jest.fn(async (row: any) => {
                const existing = rows.findIndex((candidate) => candidate.credentialId === row.credentialId);
                if (existing >= 0) rows[existing] = { ...row };
                else rows.push({ ...row });
                return { ...row };
            }),
            findOne: jest.fn(async ({ where }: any) => rows.find((row) =>
                Object.entries(where).every(([keyName, value]) => row[keyName] === value),
            ) || null),
            find: jest.fn(async ({ where }: any) => rows.filter((row) =>
                Object.entries(where || {}).every(([keyName, value]) => row[keyName] === value),
            )),
        };
        repo.manager = { transaction: jest.fn(async (callback: any) => {
            const before = rows.map((row) => ({ ...row }));
            try { return await callback({ getRepository: () => repo }); }
            catch (error) { rows.splice(0, rows.length, ...before); throw error; }
        }) };
        const operationLogs = { createLog: jest.fn(async () => null) } as any;
        const config = { get: jest.fn(() => key) } as any;
        return { service: new AuthCredentialService(repo, config, operationLogs), rows, operationLogs, repo };
    }

    it("stores encrypted payload and returns metadata without secret values", async () => {
        const { service, rows, operationLogs } = setup();
        const metadata = await service.create({ clientSecret: "never-return-this" }, "0");

        expect(metadata).toEqual(expect.objectContaining({ credentialRef: expect.stringMatching(/^authcred_/), version: 1 }));
        expect(JSON.stringify(rows)).not.toContain("never-return-this");
        expect(JSON.stringify(metadata)).not.toContain("never-return-this");
        expect(await service.resolve(metadata.credentialRef)).toEqual({ clientSecret: "never-return-this" });
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({
            afterData: expect.objectContaining({ credentialRef: metadata.credentialRef, version: 1 }),
        }));
        expect(JSON.stringify(operationLogs.createLog.mock.calls)).not.toContain("never-return-this");
    });

    it("rotates by adding a new active version and deactivating the old one", async () => {
        const { service, rows } = setup();
        const first = await service.create({ clientSecret: "old" });
        const second = await service.rotate(first.credentialRef, { clientSecret: "new" });

        expect(second.version).toBe(2);
        expect(rows.filter((row) => row.credentialRef === first.credentialRef && row.isActive)).toHaveLength(1);
        expect(await service.resolve(first.credentialRef)).toEqual({ clientSecret: "new" });
        expect(JSON.stringify(rows)).not.toContain('"old"');
        expect(JSON.stringify(rows)).not.toContain('"new"');
    });

    it("keeps the previous Credential active when writing the replacement fails", async () => {
        const { service, rows, repo } = setup();
        const first = await service.create({ clientSecret: "previous" });
        const save = repo.save.getMockImplementation();
        repo.save.mockImplementation((row: any) => row.version === 2
            ? Promise.reject(new Error("database write failed")) : save(row));
        await expect(service.rotate(first.credentialRef, { clientSecret: "replacement" })).rejects.toThrow("database write failed");
        expect(await service.resolve(first.credentialRef)).toEqual({ clientSecret: "previous" });
        expect(rows.filter((row) => row.credentialRef === first.credentialRef && row.isActive)).toHaveLength(1);
        expect(rows.find((row) => row.credentialRef === first.credentialRef).version).toBe(1);
    });

    it("does not fail app construction without a key but fails closed on secret access", async () => {
        const { service } = setup("");
        await expect(service.create({ clientSecret: "x" })).rejects.toThrow("AUTH_SECRET_ENCRYPTION_KEY");
    });

    it("lists only active credential metadata", async () => {
        const { service } = setup();
        const first = await service.create({ clientSecret: "first" });
        await service.rotate(first.credentialRef, { clientSecret: "second" });
        const listed = await service.listMetadata();
        expect(listed).toHaveLength(1);
        expect(listed[0]).toMatchObject({ credentialRef: first.credentialRef, version: 2 });
        expect(JSON.stringify(listed)).not.toContain("second");
    });
});
