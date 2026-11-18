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
        expect(list.map(row => row.key).sort()).toEqual(["mosaic-admin", "optimus-api", "optimus-next"]);
        expect(list.every(row => row.enabled && !row.toolsPath)).toBe(true);
    });
});
