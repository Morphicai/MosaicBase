/**
 * design.md Testing Strategy 单元测试:"空数据库场景下 listToolProviders()
 * 仍返回四个内置服务"——op_sys_service_registry 表为空时调用
 * rows()/listToolProviders(),验证返回结果包含四个 Builtin_Core_Service
 * 的 toolsPath 声明(目前只有 optimus-api 声明了 toolsPath)。
 *
 * 对应 Requirement 6.4 的具体回归锚点:即使从未有人往数据库写过一行,
 * 平台自身的四个组成部分也必须可见——这是"配置声明,不占数据库行"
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
    it("list() 在数据库为空时仍返回四个 Builtin_Core_Service", async () => {
        const list = await svc().list();
        expect(list).toHaveLength(builtinCoreServices().length);
        expect(list.map((r) => r.key).sort()).toEqual(builtinCoreServices().map((c) => c.key).sort());
    });

    it("listToolProviders() 在数据库为空时仍包含 optimus-api 项,且该项声明了 toolsPath", async () => {
        const providers = await svc().listToolProviders();
        const optimusApi = providers.find((p) => p.key === "optimus-api");
        expect(optimusApi).toBeTruthy();
        expect(optimusApi!.toolsPath).toBe("/system/agent/tools");
    });

    it("四个内置服务默认 enabled,除 optimus-api 外其余三项不声明 toolsPath", async () => {
        const providers = await svc().listToolProviders();
        // listToolProviders 过滤掉没有 toolsPath 的项,所以数据库为空时
        // 只应该看到 optimus-api 这一条(其余三个内置服务没有 toolsPath)
        expect(providers).toHaveLength(1);
        expect(providers[0].key).toBe("optimus-api");
    });
});
