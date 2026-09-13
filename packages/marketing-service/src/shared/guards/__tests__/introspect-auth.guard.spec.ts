/**
 * IntrospectAuthGuard 单测:钉住 spec.md 里"管理端接口经 introspect 鉴权,fail-closed"
 * 和"C 端接口经 introspect 鉴权"这两条 Requirement 下的四个场景。
 * fetch 直接 mock 掉,不打真实网络请求。
 */
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { IntrospectAuthGuard } from "../introspect-auth.guard";
import { ALLOW_NO_PERM_KEY, PERM_CODE_KEY, PERM_RESOURCE_KEY, SUPER_ADMIN_KEY, CLIENT_USER_AUTH_KEY, ALLOW_ANONYMOUS_KEY } from "../../decorators/auth.decorators";

function mkReflector(meta: Record<string, any> = {}) {
    return { getAllAndOverride: jest.fn((key: string) => meta[key]) } as any;
}

function mkConfig() {
    return { get: jest.fn().mockReturnValue("http://localhost:8084/api") } as any;
}

function mkContext(req: any) {
    // method 有缺省值:@PermResource 的动作推导读的就是它,漏给会静默推成 write
    if (!req.method) req.method = "GET";
    return {
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({ getRequest: () => req }),
    } as any;
}

function mockFetchOnce(json: any) {
    (global as any).fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => json });
}

describe("IntrospectAuthGuard 管理端(admin)模式", () => {
    it("有效超管 token 放行任意声明接口(即使 perms 不含所需权限码)", async () => {
        mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "1", type: 0 }, perms: [] } });
        const guard = new IntrospectAuthGuard(mkReflector({ [PERM_CODE_KEY]: "partner-service:partner:read" }), mkConfig());
        const req: any = { headers: { authorization: "Bearer t" } };
        await expect(guard.canActivate(mkContext(req))).resolves.toBe(true);
        expect(req.user.type).toBe(0);
    });

    // 这条以前是缺的。上面两个"放行"用例走的都是**绕过码比对**的分支
    // (超管 / @AllowNoPerm),所以哪怕 matches 恒返回 false,整个 admin 段
    // 也照样全绿——正向路径一次都没被覆盖过。
    it("持有所需权限码的普通管理员放行", async () => {
        mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["partner-service:partner:read"] } });
        const guard = new IntrospectAuthGuard(mkReflector({ [PERM_CODE_KEY]: "partner-service:partner:read" }), mkConfig());
        const req: any = { headers: { authorization: "Bearer t" } };
        await expect(guard.canActivate(mkContext(req))).resolves.toBe(true);
    });

    it("无权限码账号被拒绝(perms 不含所需权限码,普通管理员)", async () => {
        mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["partner-service:external-task:read"] } });
        const guard = new IntrospectAuthGuard(mkReflector({ [PERM_CODE_KEY]: "partner-service:partner:read" }), mkConfig());
        const req: any = { headers: { authorization: "Bearer t" } };
        await expect(guard.canActivate(mkContext(req))).rejects.toThrow(ForbiddenException);
    });

    it("未声明权限语义的接口默认拒绝(fail-closed)", async () => {
        mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["partner-service:partner:*"] } });
        // 没有任何 PERM_CODE_KEY/ALLOW_NO_PERM_KEY/SUPER_ADMIN_KEY 元数据
        const guard = new IntrospectAuthGuard(mkReflector({}), mkConfig());
        const req: any = { headers: { authorization: "Bearer t" } };
        await expect(guard.canActivate(mkContext(req))).rejects.toThrow(ForbiddenException);
    });

    it("@AllowNoPerm 放行,不比对权限码", async () => {
        mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: [] } });
        const guard = new IntrospectAuthGuard(mkReflector({ [ALLOW_NO_PERM_KEY]: true }), mkConfig());
        const req: any = { headers: { authorization: "Bearer t" } };
        await expect(guard.canActivate(mkContext(req))).resolves.toBe(true);
    });

    it("@RequireSuperAdmin 时非超管即使有权限码也被拒绝", async () => {
        mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["partner-service:partner:read"] } });
        const guard = new IntrospectAuthGuard(mkReflector({ [SUPER_ADMIN_KEY]: true, [PERM_CODE_KEY]: "partner-service:partner:read" }), mkConfig());
        const req: any = { headers: { authorization: "Bearer t" } };
        await expect(guard.canActivate(mkContext(req))).rejects.toThrow(ForbiddenException);
    });

    it("token 缺失直接 401", async () => {
        const guard = new IntrospectAuthGuard(mkReflector({ [PERM_CODE_KEY]: "partner-service:partner:read" }), mkConfig());
        const req: any = { headers: {} };
        await expect(guard.canActivate(mkContext(req))).rejects.toThrow(UnauthorizedException);
    });

    it("introspect 返回 active:false 时 401", async () => {
        mockFetchOnce({ code: 200, data: { active: false } });
        const guard = new IntrospectAuthGuard(mkReflector({ [PERM_CODE_KEY]: "partner-service:partner:read" }), mkConfig());
        const req: any = { headers: { authorization: "Bearer bad" } };
        await expect(guard.canActivate(mkContext(req))).rejects.toThrow(UnauthorizedException);
    });

    it("introspect 网络调用失败时按未认证处理,不悄悄放行", async () => {
        (global as any).fetch = jest.fn().mockRejectedValue(new Error("network down"));
        const guard = new IntrospectAuthGuard(mkReflector({ [PERM_CODE_KEY]: "partner-service:partner:read" }), mkConfig());
        const req: any = { headers: { authorization: "Bearer t" } };
        await expect(guard.canActivate(mkContext(req))).rejects.toThrow(UnauthorizedException);
    });
});

/**
 * 这段判定与 optimus-api 的 UnifiedAuthGuard 是**镜像实现**,两边必须同步改。
 * 各自都有测试是有意的:哪天只改了一边,红的是没改那边——比"只在主服务测一遍"
 * 更早暴露漂移。
 */
describe("IntrospectAuthGuard 三段码判定", () => {
    const admin = (perms: string[]) => ({
        code: 200,
        data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms },
    });
    const run = (perms: string[], meta: Record<string, any>, method = "GET") => {
        mockFetchOnce(admin(perms));
        const guard = new IntrospectAuthGuard(mkReflector(meta), mkConfig());
        return guard.canActivate(mkContext({ headers: { authorization: "Bearer t" }, method }));
    };

    it("资源通配码覆盖该资源下的具体码", async () => {
        await expect(
            run(["partner-service:partner:*"], { [PERM_CODE_KEY]: "partner-service:partner:write" }),
        ).resolves.toBe(true);
    });

    // 命名空间边界是信任模型的支点:子服务只能声明自己 namespace 下的码,
    // 平台侧的通配不该顺着漏进来
    it("平台命名空间的通配不覆盖子服务的码", async () => {
        await expect(
            run(["platform:*"], { [PERM_CODE_KEY]: "partner-service:partner:read" }),
        ).rejects.toThrow(ForbiddenException);
    });

    it("@PermResource 下 GET 推导成 :read", async () => {
        await expect(
            run(["partner-service:partner:read"], { [PERM_RESOURCE_KEY]: "partner-service:partner" }, "GET"),
        ).resolves.toBe(true);
    });

    it.each(["POST", "PUT", "PATCH", "DELETE"])("@PermResource 下 %s 推导成 :write", async (method) => {
        await expect(
            run(["partner-service:partner:write"], { [PERM_RESOURCE_KEY]: "partner-service:partner" }, method),
        ).resolves.toBe(true);
    });

    it("只读角色调写接口被拒", async () => {
        await expect(
            run(["partner-service:partner:read"], { [PERM_RESOURCE_KEY]: "partner-service:partner" }, "DELETE"),
        ).rejects.toThrow(ForbiddenException);
    });

    it("方法级 @Perm 盖过类级 @PermResource 的推导", async () => {
        await expect(
            run(["partner-service:partner:read"], {
                [PERM_CODE_KEY]: "partner-service:partner:write",
                [PERM_RESOURCE_KEY]: "partner-service:partner",
            }),
        ).rejects.toThrow(ForbiddenException);
    });

    // 迁移漏改的地方会拒人而不是放人。这个方向是有意选的:
    // 漏改导致 403 有人来报,漏改导致放行没有人会发现
    it("遗留扁平码既不能当要求也不能当授予", async () => {
        await expect(
            run(["PartnerManagement"], { [PERM_CODE_KEY]: "PartnerManagement" }),
        ).rejects.toThrow(ForbiddenException);
        await expect(
            run(["PartnerManagement"], { [PERM_CODE_KEY]: "partner-service:partner:read" }),
        ).rejects.toThrow(ForbiddenException);
    });
});

describe("IntrospectAuthGuard C 端(client)模式", () => {
    it("合伙人查询自己的积分:有效 clientAccessToken 放行,设置 req.clientUser", async () => {
        mockFetchOnce({ code: 200, data: { active: true, type: "client", user: { id: "8", username: "u1" } } });
        const guard = new IntrospectAuthGuard(mkReflector({ [CLIENT_USER_AUTH_KEY]: true }), mkConfig());
        const req: any = { headers: {}, cookies: { clientAccessToken: "ct" } };
        await expect(guard.canActivate(mkContext(req))).resolves.toBe(true);
        expect(req.clientUser.userId).toBe("8");
    });

    it("未登录访问被拒绝:无 token 401", async () => {
        const guard = new IntrospectAuthGuard(mkReflector({ [CLIENT_USER_AUTH_KEY]: true }), mkConfig());
        const req: any = { headers: {}, cookies: {} };
        await expect(guard.canActivate(mkContext(req))).rejects.toThrow(UnauthorizedException);
    });

    it("未登录访问被拒绝:token 未通过 introspect 校验", async () => {
        mockFetchOnce({ code: 200, data: { active: false } });
        const guard = new IntrospectAuthGuard(mkReflector({ [CLIENT_USER_AUTH_KEY]: true }), mkConfig());
        const req: any = { headers: {}, cookies: { clientAccessToken: "bad" } };
        await expect(guard.canActivate(mkContext(req))).rejects.toThrow(UnauthorizedException);
    });
});

describe("IntrospectAuthGuard @AllowAnonymous", () => {
    it("完全放行,不调用 introspect", async () => {
        const fetchSpy = jest.fn();
        (global as any).fetch = fetchSpy;
        const guard = new IntrospectAuthGuard(mkReflector({ [ALLOW_ANONYMOUS_KEY]: true }), mkConfig());
        const req: any = { headers: {} };
        await expect(guard.canActivate(mkContext(req))).resolves.toBe(true);
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});
