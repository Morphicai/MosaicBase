/**
 * 路由级权限码校验的核心情形，含 fail-closed 默认拒绝。
 * 只测 validateRolePermissions 这一段逻辑，guard 的其余依赖全部打桩——
 * 这里守的是"打了标的接口真的会拒人，没打标的接口默认也拒人"，不是整条认证链。
 */
import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { UnifiedAuthGuard } from "../unified-auth.guard";
import { PERM_CODE_KEY, PERM_RESOURCE_KEY } from "../../decorators/perm.decorator";
import { UserType } from "../../enums/user.enum";

describe("UnifiedAuthGuard 路由级权限码校验", () => {
    let guard: UnifiedAuthGuard;
    let reflector: Reflector;

    const makeContext = () =>
        ({
            getHandler: () => ({}),
            getClass: () => ({}),
        } as unknown as ExecutionContext);

    const makeRequest = (user: any, method = "GET") =>
        ({ user, method, url: "/api/test", route: { path: "/api/test" } } as any);

    beforeEach(() => {
        reflector = new Reflector();
        // 其余依赖在本方法路径上用不到，给空桩即可
        guard = new UnifiedAuthGuard(
            reflector,
            {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
        );
        // 白名单检查走配置，这里直接短路掉
        jest.spyOn(guard as any, "checkWhitelist").mockResolvedValue(false);
    });

    /** meta: 装饰器元数据。`perm` 对应 @Perm，`resource` 对应 @PermResource */
    const run = (
        user: any,
        meta: { perm?: string; resource?: string } = {},
        method = "GET",
    ) => {
        jest.spyOn(reflector, "getAllAndOverride").mockImplementation((key: any) => {
            if (key === PERM_CODE_KEY) return meta.perm;
            if (key === PERM_RESOURCE_KEY) return meta.resource;
            return undefined; // ALLOW_NO_PERM / SUPER_ADMIN_KEY 均未设置
        });
        return (guard as any).validateRolePermissions(makeRequest(user, method), makeContext());
    };

    const ordinary = (perms: string[]) =>
        ({ id: "2", account: "t", type: UserType.ORDINARY_USER, perms } as any);
    const superAdmin = { id: "1", account: "a", type: UserType.SUPER_ADMIN, perms: ["*"] };

    it("无所需权限码的用户被拒绝(403)", async () => {
        await expect(
            run(ordinary(["platform:dashboard:read"]), { perm: "platform:content:read" }),
        ).rejects.toThrow(ForbiddenException);
    });

    it("持有权限码的用户放行", async () => {
        await expect(
            run(ordinary(["platform:content:read"]), { perm: "platform:content:read" }),
        ).resolves.toBeUndefined();
    });

    it("超级管理员对任意标注接口放行", async () => {
        await expect(run(superAdmin, { perm: "platform:content:read" })).resolves.toBeUndefined();
    });

    it("未标注 @Perm 的接口默认拒绝(fail-closed,2026-08-24 起)", async () => {
        await expect(run(ordinary([]), {})).rejects.toThrow(ForbiddenException);
    });

    it("超级管理员即便未标注 @Perm 也放行(super admin 分支在 fail-closed 检查之前)", async () => {
        await expect(run(superAdmin, {})).resolves.toBeUndefined();
    });

    // ── 后缀通配 ──────────────────────────────────────────────────
    it("持有资源通配码覆盖该资源下的具体码", async () => {
        await expect(
            run(ordinary(["platform:content:*"]), { perm: "platform:content:write" }),
        ).resolves.toBeUndefined();
    });

    // 通配是**后缀**通配。命名空间边界是整套设计的安全支点:一个服务只能声明
    // 自己 namespace 下的码。`platform:*` 不该漏进 marketing-service 的命名空间。
    it("命名空间通配不跨命名空间", async () => {
        await expect(
            run(ordinary(["platform:*"]), { perm: "marketing-service:marketing:read" }),
        ).rejects.toThrow(ForbiddenException);
    });

    // ── @PermResource + HTTP 方法推导 ─────────────────────────────
    // 这是三段码带来的新判定路径。写错方向的后果很具体:GET 推成 write,
    // 只读角色进不去列表页;非 GET 推成 read,只读角色能删数据。
    it("@PermResource 下 GET 推导成 :read", async () => {
        await expect(
            run(ordinary(["platform:content:read"]), { resource: "platform:content" }, "GET"),
        ).resolves.toBeUndefined();
    });

    it.each(["POST", "PUT", "PATCH", "DELETE"])(
        "@PermResource 下 %s 推导成 :write",
        async (method) => {
            await expect(
                run(ordinary(["platform:content:write"]), { resource: "platform:content" }, method),
            ).resolves.toBeUndefined();
        },
    );

    // 只读角色是三段码的全部理由——这条塌了整件事就白做了
    it("只读角色调写接口被拒", async () => {
        await expect(
            run(ordinary(["platform:content:read"]), { resource: "platform:content" }, "DELETE"),
        ).rejects.toThrow(ForbiddenException);
    });

    it("方法级 @Perm 盖过类级 @PermResource 的推导", async () => {
        // 类级推导会得到 platform:content:read，方法级显式要的是 :write
        await expect(
            run(
                ordinary(["platform:content:read"]),
                { perm: "platform:content:write", resource: "platform:content" },
                "GET",
            ),
        ).rejects.toThrow(ForbiddenException);
    });

    // ── 遗留扁平码 ────────────────────────────────────────────────
    // 迁移后扁平码不再是合法形态。fail-closed 意味着**漏改的地方会拒人而不是放人**——
    // 这个方向是有意选的:漏改导致 403 会有人来报，漏改导致放行没有人会发现。
    it("遗留扁平码既不能当要求也不能当授予", async () => {
        await expect(
            run(ordinary(["ContentManagement"]), { perm: "ContentManagement" }),
        ).rejects.toThrow(ForbiddenException);
        await expect(
            run(ordinary(["ContentManagement"]), { perm: "platform:content:read" }),
        ).rejects.toThrow(ForbiddenException);
    });
});
