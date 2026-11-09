/**
 * design.md Testing Strategy 单元测试:"空数据库场景下 list() 仍返回全部
 * Builtin_Core_Service"——op_sys_service_registry 表为空时调用 rows()/list(),
 * 验证返回结果包含全部内置服务。
 *
 * 对应 Requirement 6.4 的具体回归锚点:即使从未有人往数据库写过一行,
 * 平台自身的组成部分也必须可见——这是"配置声明,不占数据库行"
 * 这条设计承诺最直接的验证。
 */
import { ServiceRegistryService } from "../service-registry.service";
import { builtinCoreServices } from "../builtin-services.config";

const mkRepo = () => ({
    find: jest.fn().mockResolvedValue([]), // 空表
    findOne: jest.fn().mockResolvedValue(null),
    save: jest.fn(),
    create: jest.fn((x: any) => x),
    remove: jest.fn(),
});
const mkEvents = () => ({ emit: jest.fn().mockResolvedValue({ id: 1 }) });
const svc = () => new ServiceRegistryService(mkRepo() as any, mkEvents() as any);

describe("空数据库场景下内置服务可见性(Requirement 6.4)", () => {
    it("list() 在数据库为空时仍返回全部 Builtin_Core_Service", async () => {
        const list = await svc().list();
        expect(list).toHaveLength(builtinCoreServices().length);
        expect(list.map((r) => r.key).sort()).toEqual(builtinCoreServices().map((c) => c.key).sort());
    });

    it("内置服务默认 enabled", async () => {
        const list = await svc().list();
        expect(list.every((r) => r.enabled !== false)).toBe(true);
    });
});
