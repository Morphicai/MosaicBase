/**
 * IntrospectAuthGuard 单测：钉住"管理端接口经 introspect 鉴权，fail-closed"和
 * "C 端接口经 introspect 鉴权"这两类场景。fetch 直接 mock 掉，不打真实网络请求。
 *
 * 迁移自 order-service/partner-service/marketing-service 三份逐字节相同的测试
 * （原三份内容完全一致，只迁移一份到共享包）。原测试直接引用各服务本地
 * auth.decorators.ts 里的 KEY 常量，迁移后改用一份固定的 AuthDecoratorKeys 测试夹具
 * （key 字符串本身不影响被测逻辑，Guard 只是把 reflector.getAllAndOverride 的调用
 * 参数从硬编码换成了从 options.decoratorKeys 读取）。
 */
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { test } from "node:test";
import assert from "node:assert/strict";
import { IntrospectAuthGuard, AuthDecoratorKeys } from "../introspect-auth.guard";

const KEYS: AuthDecoratorKeys = {
    allowAnonymous: "test:allow_anonymous",
    clientUserAuth: "test:client_user_auth",
    permCode: "test:perm_code",
    permResource: "test:perm_resource",
    allowNoPerm: "test:allow_no_perm",
    superAdmin: "test:require_super_admin",
    serviceAuth: "test:service_auth",
    requiredGrant: "test:required_grant",
};

function mkReflector(meta: Record<string, any> = {}) {
    return { getAllAndOverride: (key: string) => meta[key] } as any;
}

function mkConfig() {
    return { get: () => "http://localhost:8084/api" } as any;
}

function mkGuard(meta: Record<string, any> = {}) {
    return new IntrospectAuthGuard(mkReflector(meta), mkConfig(), {
        serviceKey: "test-service",
        decoratorKeys: KEYS,
    });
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
    (global as any).fetch = async () => ({ ok: true, status: 200, json: async () => json });
}

async function rejectsWith(promise: Promise<unknown>, ctor: new (...args: any[]) => Error): Promise<void> {
    let threw = false;
    try {
        await promise;
    } catch (error) {
        threw = true;
        if (!(error instanceof ctor)) {
            throw new Error(`expected ${ctor.name}, got ${(error as Error)?.constructor?.name}`);
        }
    }
    if (!threw) throw new Error(`expected promise to reject with ${ctor.name}`);
}

test("admin 模式：有效超管 token 放行任意声明接口(即使 perms 不含所需权限码)", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "1", type: 0 }, perms: [] } });
    const guard = mkGuard({ [KEYS.permCode]: "svc:res:read" });
    const req: any = { headers: { authorization: "Bearer t" } };
    assert.equal(await guard.canActivate(mkContext(req)), true);
    assert.equal(req.user.type, 0);
});

test("admin 模式：持有所需权限码的普通管理员放行", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["svc:res:read"] } });
    const guard = mkGuard({ [KEYS.permCode]: "svc:res:read" });
    const req: any = { headers: { authorization: "Bearer t" } };
    assert.equal(await guard.canActivate(mkContext(req)), true);
});

test("admin 模式：无权限码账号被拒绝(perms 不含所需权限码)", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["svc:other:read"] } });
    const guard = mkGuard({ [KEYS.permCode]: "svc:res:read" });
    const req: any = { headers: { authorization: "Bearer t" } };
    await rejectsWith(guard.canActivate(mkContext(req)), ForbiddenException);
});

test("admin 模式：未声明权限语义的接口默认拒绝(fail-closed)", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["svc:res:*"] } });
    const guard = mkGuard({});
    const req: any = { headers: { authorization: "Bearer t" } };
    await rejectsWith(guard.canActivate(mkContext(req)), ForbiddenException);
});

test("admin 模式：@AllowNoPerm 放行,不比对权限码", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: [] } });
    const guard = mkGuard({ [KEYS.allowNoPerm]: true });
    const req: any = { headers: { authorization: "Bearer t" } };
    assert.equal(await guard.canActivate(mkContext(req)), true);
});

test("admin 模式：@RequireSuperAdmin 时非超管即使有权限码也被拒绝", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["svc:res:read"] } });
    const guard = mkGuard({ [KEYS.superAdmin]: true, [KEYS.permCode]: "svc:res:read" });
    const req: any = { headers: { authorization: "Bearer t" } };
    await rejectsWith(guard.canActivate(mkContext(req)), ForbiddenException);
});

test("admin 模式：token 缺失直接 401", async () => {
    const guard = mkGuard({ [KEYS.permCode]: "svc:res:read" });
    const req: any = { headers: {} };
    await rejectsWith(guard.canActivate(mkContext(req)), UnauthorizedException);
});

test("admin 模式：introspect 返回 active:false 时 401", async () => {
    mockFetchOnce({ code: 200, data: { active: false } });
    const guard = mkGuard({ [KEYS.permCode]: "svc:res:read" });
    const req: any = { headers: { authorization: "Bearer bad" } };
    await rejectsWith(guard.canActivate(mkContext(req)), UnauthorizedException);
});

test("admin 模式：introspect 网络调用失败时按未认证处理,不悄悄放行", async () => {
    (global as any).fetch = async () => {
        throw new Error("network down");
    };
    const guard = mkGuard({ [KEYS.permCode]: "svc:res:read" });
    const req: any = { headers: { authorization: "Bearer t" } };
    await rejectsWith(guard.canActivate(mkContext(req)), UnauthorizedException);
});

test("三段码判定：资源通配码覆盖该资源下的具体码", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["svc:res:*"] } });
    const guard = mkGuard({ [KEYS.permCode]: "svc:res:write" });
    const req: any = { headers: { authorization: "Bearer t" }, method: "GET" };
    assert.equal(await guard.canActivate(mkContext(req)), true);
});

test("三段码判定：平台命名空间的通配不覆盖子服务的码", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["platform:*"] } });
    const guard = mkGuard({ [KEYS.permCode]: "svc:res:read" });
    const req: any = { headers: { authorization: "Bearer t" }, method: "GET" };
    await rejectsWith(guard.canActivate(mkContext(req)), ForbiddenException);
});

test("三段码判定：@PermResource 下 GET 推导成 :read", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["svc:res:read"] } });
    const guard = mkGuard({ [KEYS.permResource]: "svc:res" });
    const req: any = { headers: { authorization: "Bearer t" }, method: "GET" };
    assert.equal(await guard.canActivate(mkContext(req)), true);
});

test("三段码判定：@PermResource 下非 GET 推导成 :write", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["svc:res:write"] } });
        const guard = mkGuard({ [KEYS.permResource]: "svc:res" });
        const req: any = { headers: { authorization: "Bearer t" }, method };
        assert.equal(await guard.canActivate(mkContext(req)), true);
    }
});

test("三段码判定：只读角色调写接口被拒", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["svc:res:read"] } });
    const guard = mkGuard({ [KEYS.permResource]: "svc:res" });
    const req: any = { headers: { authorization: "Bearer t" }, method: "DELETE" };
    await rejectsWith(guard.canActivate(mkContext(req)), ForbiddenException);
});

test("三段码判定：方法级 @Perm 盖过类级 @PermResource 的推导", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["svc:res:read"] } });
    const guard = mkGuard({ [KEYS.permCode]: "svc:res:write", [KEYS.permResource]: "svc:res" });
    const req: any = { headers: { authorization: "Bearer t" }, method: "GET" };
    await rejectsWith(guard.canActivate(mkContext(req)), ForbiddenException);
});

test("三段码判定：遗留扁平码既不能当要求也不能当授予", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["FlatCode"] } });
    const guard1 = mkGuard({ [KEYS.permCode]: "FlatCode" });
    await rejectsWith(guard1.canActivate(mkContext({ headers: { authorization: "Bearer t" }, method: "GET" })), ForbiddenException);

    mockFetchOnce({ code: 200, data: { active: true, type: "admin", user: { id: "2", type: 1 }, perms: ["FlatCode"] } });
    const guard2 = mkGuard({ [KEYS.permCode]: "svc:res:read" });
    await rejectsWith(guard2.canActivate(mkContext({ headers: { authorization: "Bearer t" }, method: "GET" })), ForbiddenException);
});

test("client 模式：有效 clientAccessToken 放行,设置 req.clientUser", async () => {
    mockFetchOnce({ code: 200, data: { active: true, type: "client", user: { id: "8", username: "u1" } } });
    const guard = mkGuard({ [KEYS.clientUserAuth]: true });
    const req: any = { headers: {}, cookies: { clientAccessToken: "ct" } };
    assert.equal(await guard.canActivate(mkContext(req)), true);
    assert.equal(req.clientUser.userId, "8");
});

test("client 模式：未登录访问被拒绝:无 token 401", async () => {
    const guard = mkGuard({ [KEYS.clientUserAuth]: true });
    const req: any = { headers: {}, cookies: {} };
    await rejectsWith(guard.canActivate(mkContext(req)), UnauthorizedException);
});

test("client 模式：未登录访问被拒绝:token 未通过 introspect 校验", async () => {
    mockFetchOnce({ code: 200, data: { active: false } });
    const guard = mkGuard({ [KEYS.clientUserAuth]: true });
    const req: any = { headers: {}, cookies: { clientAccessToken: "bad" } };
    await rejectsWith(guard.canActivate(mkContext(req)), UnauthorizedException);
});

test("@AllowAnonymous：完全放行,不调用 introspect", async () => {
    let fetchCalled = false;
    (global as any).fetch = async () => {
        fetchCalled = true;
        return { ok: true, status: 200, json: async () => ({}) };
    };
    const guard = mkGuard({ [KEYS.allowAnonymous]: true });
    const req: any = { headers: {} };
    assert.equal(await guard.canActivate(mkContext(req)), true);
    assert.equal(fetchCalled, false);
});
