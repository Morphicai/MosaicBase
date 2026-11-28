import { ServiceRegistryService } from "../service-registry.service";

const mkRepo = () => ({
    find: jest.fn().mockResolvedValue([]), // 空表
    findOne: jest.fn().mockResolvedValue(null),
    save: jest.fn(),
    create: jest.fn((x: any) => x),
    remove: jest.fn(),
});
const mkEvents = () => ({ emit: jest.fn().mockResolvedValue({ id: 1 }) });
const svc = () => new ServiceRegistryService(mkRepo() as any, mkEvents() as any);

describe("Built-in service catalog", () => {
    it("lists only Core, Portal and Admin, even before Setup", async () => {
        const list = await svc().list();
        expect(list.map(row => row.key).sort()).toEqual(["mosaic-admin", "mosaic-core", "mosaic-portal"]);
        expect(list.every(row => row.enabled && !row.toolsPath)).toBe(true);
    });

    it("shows the current name when an older installed database still contains the legacy catalog row", async () => {
        const repo = mkRepo();
        repo.find.mockResolvedValue([{ id: 1, key: "mosaic-core", name: "Platform API (mosaic-core)" }]);
        const list = await new ServiceRegistryService(repo as any, mkEvents() as any).list();
        expect(list.filter(row => row.key === "mosaic-core")).toEqual([
            expect.objectContaining({ key: "mosaic-core", name: "Mosaic Core", builtin: true }),
        ]);
    });
});
