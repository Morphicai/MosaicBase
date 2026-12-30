/**
 * introspect controller 单测:mock 三个依赖服务,钉住对外契约——
 * 无效 token 一律 { active: false } 且不区分原因,有效 token 返回用户与权限。
 */
import { HttpException } from "@nestjs/common";
import { AuthIntrospectController } from "../auth-introspect.controller";
import { REQUIRED_GRANT_KEY } from "../../../shared/decorators/require-grant.decorator";

const mkController = (
    overrides: Partial<Record<"verifyToken" | "validateUser" | "verifyClient" | "verifyService" | "getService" | "getRaw" | "getTarget", any>> = {},
) => {
    const userService = { verifyToken: overrides.verifyToken ?? jest.fn().mockReturnValue(null) } as any;
    const authService = { validateUser: overrides.validateUser ?? jest.fn() } as any;
    const clientUserService = { verifyToken: overrides.verifyClient ?? jest.fn().mockResolvedValue(null) } as any;
    const serviceTokenService = { verify: overrides.verifyService ?? jest.fn().mockReturnValue(null) } as any;
    const serviceRegistry = { getRawByKey: overrides.getRaw ?? jest.fn(), resolveGatewayTarget: overrides.getTarget ?? jest.fn(), getByKey: overrides.getService ?? jest.fn().mockResolvedValue(null) } as any;
    return new AuthIntrospectController(authService, userService, clientUserService, serviceTokenService, serviceRegistry);
};

// 每个用例换一个 IP,避免撞进共享限频桶
let ipSeq = 0;
const mkReq = () => ({ ip: `10.0.0.${++ipSeq}` }) as any;

describe("AuthIntrospectController", () => {
    it("internal introspect 明确要求 auth:introspect grant，不能作为匿名入口", () => {
        const descriptor = Object.getOwnPropertyDescriptor(AuthIntrospectController.prototype, "internalIntrospect");
        expect(descriptor).toBeDefined();
        expect(Reflect.getMetadata(REQUIRED_GRANT_KEY, descriptor?.value)).toBe("auth:introspect");
    });

    it("returns live transaction draft grants only to the order service", async () => {
        const getService = jest.fn()
            .mockResolvedValueOnce({ enabled: true, grants: ["commerce:transaction:prepare", "commerce:transaction:price"] })
            .mockResolvedValueOnce({ enabled: true, grants: ["commerce:transaction:prepare"] })
            .mockResolvedValueOnce({ enabled: false, grants: ["commerce:transaction:prepare", "commerce:transaction:price"] });
        const controller = mkController({ getService });
        const request = { serviceKey: "dental-service", businessPricing: true };
        await expect(controller.commerceDraftAuthorization(request, { service: { key: "other-service" } } as any))
            .rejects.toThrow("Commerce service required");
        expect(getService).not.toHaveBeenCalled();
        const orderService = { service: { key: "order-service" } } as any;
        expect((await controller.commerceDraftAuthorization(request, orderService)).data).toEqual({ authorized: true });
        expect((await controller.commerceDraftAuthorization(request, orderService)).data).toEqual({ authorized: false });
        expect((await controller.commerceDraftAuthorization(request, orderService)).data).toEqual({ authorized: false });
    });

    it("空 token 返回 inactive", async () => {
        const c = mkController();
        const res = await c.introspect({ token: "", type: "admin" }, mkReq());
        expect(res.data).toEqual({ active: false });
    });

    it("超长 token 返回 inactive(不进验证逻辑)", async () => {
        const verifyToken = jest.fn();
        const c = mkController({ verifyToken });
        const res = await c.introspect({ token: "x".repeat(3000), type: "admin" }, mkReq());
        expect(res.data).toEqual({ active: false });
        expect(verifyToken).not.toHaveBeenCalled();
    });

    it("admin token 验签失败返回 inactive", async () => {
        const c = mkController({ verifyToken: jest.fn().mockReturnValue(null) });
        const res = await c.introspect({ token: "bad", type: "admin" }, mkReq());
        expect(res.data).toEqual({ active: false });
    });

    it("admin token 有效返回用户与权限码", async () => {
        const c = mkController({
            verifyToken: jest.fn().mockReturnValue({ id: "1" }),
            validateUser: jest.fn().mockResolvedValue({
                id: "1", account: "admin", fullName: "系统管理员", email: "", type: 0, perms: ["*"],
            }),
        });
        const res = await c.introspect({ token: "good", type: "admin" }, mkReq());
        expect(res.data).toMatchObject({
            active: true,
            type: "admin",
            user: { account: "admin" },
            perms: ["*"],
        });
    });

    it("用户查询抛错(已删/已禁)对外同样只是 inactive", async () => {
        const c = mkController({
            verifyToken: jest.fn().mockReturnValue({ id: "9" }),
            validateUser: jest.fn().mockRejectedValue(new Error("user not found")),
        });
        const res = await c.introspect({ token: "orphan", type: "admin" }, mkReq());
        expect(res.data).toEqual({ active: false });
    });

    it("client token 有效返回 client 用户,无 perms 字段", async () => {
        const c = mkController({
            verifyClient: jest.fn().mockResolvedValue({
                userId: "7", username: "demo_user", nickname: null, email: "demo@example.com",
            }),
        });
        const res = await c.introspect({ token: "ct", type: "client" }, mkReq());
        expect(res.data).toMatchObject({ active: true, type: "client", user: { id: "7" } });
        expect((res.data as any).perms).toBeUndefined();
    });

    it("service token 有效返回服务身份，含信任级别与授权", async () => {
        const c = mkController({
            verifyService: jest.fn().mockReturnValue({ sub: "partner-service", type: "service" }),
            getService: jest.fn().mockResolvedValue({
                key: "partner-service",
                name: "合伙人服务",
                enabled: true,
                trustLevel: "first-party",
                grants: ["points:grant"],
            }),
        });
        const res = await c.introspect({ token: "st", type: "service" }, mkReq());
        expect(res.data).toEqual({
            active: true,
            type: "service",
            service: {
                key: "partner-service",
                name: "合伙人服务",
                trustLevel: "first-party",
                grants: ["points:grant"],
            },
        });
    });

    it("目录条目缺少信任字段时按最保守值兜底", async () => {
        // 存量条目在 migration 落地前可能没有这两列,不能因此让自省整个失败;
        // grants 兜底成空数组而不是"全都给",宁可拒绝也不误放
        const c = mkController({
            verifyService: jest.fn().mockReturnValue({ sub: "legacy-service", type: "service" }),
            getService: jest.fn().mockResolvedValue({ key: "legacy-service", name: "存量服务", enabled: true }),
        });
        const res = await c.introspect({ token: "st", type: "service" }, mkReq());
        expect((res.data as any).service).toEqual({
            key: "legacy-service",
            name: "存量服务",
            trustLevel: "first-party",
            grants: [],
        });
    });

    it("service 对应服务已下线时返回 inactive", async () => {
        const c = mkController({
            verifyService: jest.fn().mockReturnValue({ sub: "partner-service", type: "service" }),
            getService: jest.fn().mockResolvedValue({ key: "partner-service", name: "合伙人服务", enabled: false }),
        });
        const res = await c.introspect({ token: "st", type: "service" }, mkReq());
        expect(res.data).toEqual({ active: false });
    });

    it("过期或篡改的 service token 返回 inactive", async () => {
        const verifyService = jest.fn().mockReturnValue(null);
        const c = mkController({ verifyService });
        const res = await c.introspect({ token: "expired-or-tampered", type: "service" }, mkReq());
        expect(res.data).toEqual({ active: false });
        expect(verifyService).toHaveBeenCalledWith("expired-or-tampered", undefined);
    });

    it("未知 type 按 admin 处理", async () => {
        const verifyToken = jest.fn().mockReturnValue(null);
        const c = mkController({ verifyToken });
        await c.introspect({ token: "t", type: "whatever" }, mkReq());
        expect(verifyToken).toHaveBeenCalled();
    });

    it("单 IP 超限被 429 拒绝", async () => {
        const c = mkController();
        const req = { ip: "10.9.9.9" } as any;
        for (let i = 0; i < 60; i++) {
            await c.introspect({ token: "", type: "admin" }, req);
        }
        await expect(c.introspect({ token: "", type: "admin" }, req)).rejects.toThrow(HttpException);
    });
});

describe("scoped embed identities", () => {
 const descriptor={ownerKey:"demo",scope:"demo",serviceKey:"demo-service"};
 const controller=(disabled=false,perms=["demo:records:read"])=>mkController({verifyToken:()=>({id:"1",exp:Math.floor(Date.now()/1000)+60,mosaicEmbed:descriptor}),validateUser:async()=>({id:"1",type:1,account:"editor",perms}),getRaw:async()=>({scope:"demo",enabled:!disabled,entryType:"embed",permCode:"demo:records:read"}),getTarget:async()=>({serviceKey:"demo-service"})});
 it("requires the actual target audience",async()=>{
  expect((await controller().introspect({token:"fixture",type:"admin",audience:"wrong"},mkReq())).data).toEqual({active:false});
  expect((await controller().introspect({token:"fixture",type:"admin",audience:"demo-service"},mkReq())).data).toMatchObject({active:true,embed:descriptor});
 });
 it("rejects disabled entries and revoked entry permission",async()=>{
  expect((await controller(true).introspect({token:"fixture",audience:"demo-service"},mkReq())).data).toEqual({active:false});
  expect((await controller(false,[]).introspect({token:"fixture",audience:"demo-service"},mkReq())).data).toEqual({active:false});
 });
 it("a different authenticated service cannot introspect this delegation",async()=>{
  const req=mkReq();req.serviceIdentity={key:"attacker-service"};
  expect((await controller().internalIntrospect({token:"fixture",audience:"demo-service"},req)).data).toEqual({active:false});
 });
 it("supports four single-section Commerce permissions via permCodes and rejects unauthorized/unrelated namespaces",async()=>{
  const entry={
   scope:"commerce",
   enabled:true,
   entryType:"embed",
   permCode:"order-service:order:read",
   permCodes:[
    "order-service:order:read",
    "order-service:product:read",
    "order-service:provider:read",
    "order-service:application:write",
   ],
  };
  const check=async(perms:string[])=>{
   const c=mkController({
    verifyToken:()=>({id:"1",exp:Math.floor(Date.now()/1000)+60,mosaicEmbed:{ownerKey:"order-service",scope:"commerce",serviceKey:"order-service"}}),
    validateUser:async()=>({id:"1",type:1,account:"ops",perms}),
    getRaw:async()=>entry,
    getTarget:async()=>({serviceKey:"order-service"}),
   });
   return (await c.introspect({token:"fixture",type:"admin",audience:"order-service"},mkReq())).data.active;
  };
  for (const single of entry.permCodes) {
   expect(await check([single])).toBe(true);
  }
  expect(await check([])).toBe(false);
  expect(await check(["platform:article:read"])).toBe(false);
  expect(await check(["other-service:order:read"])).toBe(false);
 });
});
