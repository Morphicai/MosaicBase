/**
 * 「谁可以把权限授予谁」的判定。
 *
 * 守卫回答的是「你能不能进这个门」(端点 → 所需码);这里回答的是
 * 「这次写入的内容允不允许」——依赖请求体与操作者身份,守卫看不到,
 * 所以判定在 service 层,**不在可达性基线的射程内**(基线只看端点集合,
 * 看不见同一端点对不同主体给出不同结果)。因此每条规则都必须有自己的断言。
 *
 * 要拦的不是「授予了我没有的权限」——那正是权限管理员的日常,拦掉它等于
 * 逼权限管理员先拥有全站权限,反而造出超管等价体。要拦的是**回流**:
 * 授出去的权力能不能绕回自己身上。六条路径:
 *
 *   R1 给自己所属角色加码              ← 本文件(自我排除)
 *   R2 把自己加入高权角色              ← 用户/角色成员端点,另测
 *   R3 建高权角色 + 自动自绑           ← 已删自绑,且建角色不再收 menuCodes
 *   R4 改自己的 type                   ← 已修(privilege-escalation.spec.ts)
 *   R5 给同事配「配权限」能力再请他改我 ← 本文件(不可传递)
 *   R6 直接授予 `*`                    ← 本文件(不可传递)
 */
import { ForbiddenException } from "@nestjs/common";

import { RoleService } from "../role.service";
import { UserType } from "../../../shared/enums/user.enum";

jest.mock("typeorm", () => ({
    ...jest.requireActual("typeorm"),
    getManager: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { getManager } = require("typeorm");

const superAdmin = { id: "1", type: UserType.SUPER_ADMIN } as any;
const normal = (id = "9") => ({ id, type: UserType.ORDINARY_USER } as any);

/**
 * @param opts.memberOf  该用户所属的角色 id 集合（决定自我排除是否触发）
 * @param opts.services  服务目录里已登记的服务 key（决定命名空间归属）
 */
const makeService = (opts: { memberOf?: string[]; services?: string[]; before?: string[] } = {}) => {
    const memberOf = new Set(opts.memberOf ?? []);
    const written: Array<{ permissionCode: string; roleId: string }> = [];
    let deleted = false;

    const roleRepo = { findOne: jest.fn().mockResolvedValue({ id: "2", name: "运营" }) } as any;
    const roleMenuRepo = {
        find: jest.fn().mockResolvedValue((opts.before ?? []).map((permissionCode) => ({ permissionCode }))),
    } as any;
    const userRoleRepo = {
        findOne: jest.fn(async ({ where }: any) => (memberOf.has(where.roleId) ? { id: "x" } : undefined)),
    } as any;
    const serviceRegistry = {
        list: jest.fn().mockResolvedValue((opts.services ?? ["marketing-service"]).map((key) => ({ key }))),
    } as any;

    (getManager as jest.Mock).mockReturnValue({
        transaction: async (fn: any) =>
            fn({
                delete: async () => {
                    deleted = true;
                },
                save: async (_e: any, rows: any[]) => {
                    written.push(...rows);
                },
            }),
    });

    const svc = new RoleService(roleRepo, {} as any, roleMenuRepo, userRoleRepo, serviceRegistry, {} as any);
    return { svc, written, wasDeleted: () => deleted };
};

/** 断言：抛 403，且**一行都没写进去**（部分生效等于一个没人做过的授权决定） */
const expectDeniedAndUntouched = async (p: Promise<unknown>, written: unknown[], wasDeleted: () => boolean) => {
    await expect(p).rejects.toBeInstanceOf(ForbiddenException);
    expect(written).toHaveLength(0);
    expect(wasDeleted()).toBe(false);
};

describe("自我排除：不能让权限回流到自己", () => {
    it("非超管改自己所属角色的权限 → 403", async () => {
        const { svc, written, wasDeleted } = makeService({ memberOf: ["2"] });
        await expectDeniedAndUntouched(
            svc.updatePerms("2", ["platform:order:read"], normal()),
            written,
            wasDeleted,
        );
    });

    it("非超管改自己不属于的角色 → 成功", async () => {
        const { svc, written } = makeService({ memberOf: ["7"] });
        const res: any = await svc.updatePerms("2", ["platform:order:read"], normal());
        expect(res.code).toBe(200);
        expect(written.map((w) => w.permissionCode)).toEqual(["platform:order:read"]);
    });

    it("超管改自己所属角色 → 成功（对超管谈提权没有意义）", async () => {
        const { svc, written } = makeService({ memberOf: ["2"] });
        const res: any = await svc.updatePerms("2", ["platform:order:read"], superAdmin);
        expect(res.code).toBe(200);
        expect(written).toHaveLength(1);
    });
});

describe("不可传递：提权类码非超管发不出去", () => {
    // 这四个是 R5/R6 的入口。platform:permission:* 最容易漏——
    // 它不等于清单里的任何字符串，只有走 matches 才拦得住
    it.each(["*", "platform:*", "platform:permission:*", "platform:role:write"])(
        "非超管授予 %s → 403，且整份不生效",
        async (code) => {
            const { svc, written, wasDeleted } = makeService();
            await expectDeniedAndUntouched(svc.updatePerms("2", [code], normal()), written, wasDeleted);
        },
    );

    it("资源级通配不是提权，但角色授权端点不允许持久化", async () => {
        const { svc, written } = makeService();
        const res: any = await svc.updatePerms("2", ["platform:order:*"], normal());
        expect(res.code).not.toBe(200);
        expect(res.msg).toContain("具体三段码");
        expect(written).toHaveLength(0);
    });

    it("超管也不能把角色通配写入授权表", async () => {
        const { svc, written } = makeService();
        const res: any = await svc.updatePerms("2", ["*"], superAdmin);
        expect(res.code).not.toBe(200);
        expect(res.msg).toContain("具体三段码");
        expect(written).toHaveLength(0);
    });

    // 「不得**授予**」说的是新增。这三条一起定义了既有码的处置方式——
    // 少了它们，某角色一旦持有 platform:role:*，非超管连改它一个不相干的资源
    // 都做不到（打开授权界面、不改、直接保存就会 403）
    describe("既有的提权类码：能留、能删，不能加回来", () => {
        it("原样保留 → 成功", async () => {
            const { svc, written } = makeService({ before: ["platform:role:*", "platform:order:read"] });
            const res: any = await svc.updatePerms(
                "2",
                ["platform:role:*", "platform:order:read", "platform:content:read"],
                normal(),
            );
            expect(res.code).toBe(200);
            expect(written.map((w) => w.permissionCode)).toContain("platform:role:*");
        });

        it("删掉它 → 成功（清理存量的唯一办法就是保存一次去掉它）", async () => {
            const { svc, written } = makeService({ before: ["platform:role:*"] });
            const res: any = await svc.updatePerms("2", ["platform:order:read"], normal());
            expect(res.code).toBe(200);
            expect(written.map((w) => w.permissionCode)).toEqual(["platform:order:read"]);
        });

        it("删掉之后再加回来 → 403", async () => {
            const { svc, written, wasDeleted } = makeService({ before: ["platform:order:read"] });
            await expectDeniedAndUntouched(
                svc.updatePerms("2", ["platform:order:read", "platform:role:*"], normal()),
                written,
                wasDeleted,
            );
        });
    });

    // 部分生效比全部拒绝更危险：留下的那 9 条没有任何人做过决定
    it("9 个正常码混 1 个 platform:*，另外 9 个也不生效", async () => {
        const { svc, written, wasDeleted } = makeService();
        const codes = [...Array.from({ length: 9 }, (_, i) => `platform:res${i}:read`), "platform:*"];
        await expectDeniedAndUntouched(svc.updatePerms("2", codes, normal()), written, wasDeleted);
    });
});

describe("落库前校验", () => {
    it("扁平码被拒", async () => {
        const { svc } = makeService();
        const res: any = await svc.updatePerms("2", ["ContentManagement"], normal());
        expect(res.code).not.toBe(200);
        expect(res.msg).toContain("ContentManagement");
    });

    it("未登记的命名空间被拒", async () => {
        const { svc } = makeService({ services: ["marketing-service"] });
        const res: any = await svc.updatePerms("2", ["unknown-service:foo:read"], normal());
        expect(res.code).not.toBe(200);
        expect(res.msg).toContain("命名空间");
    });

    // 存量里的坏码是惰性的（要求侧必须是具体码，形态非法的授予永远匹配不中），
    // 但对它报错会让这个角色**再也保存不了**，而清理它正需要保存一次
    it("存量里的坏码不阻塞保存", async () => {
        const { svc, written } = makeService({ before: ["LegacyFlatCode", "platform:content:read"] });
        const res: any = await svc.updatePerms(
            "2",
            ["LegacyFlatCode", "platform:content:read", "platform:order:read"],
            normal(),
        );
        expect(res.code).toBe(200);
        expect(written).toHaveLength(3);
    });

    it("已登记子服务的码可以授予", async () => {
        const { svc, written } = makeService({ services: ["marketing-service"] });
        const res: any = await svc.updatePerms("2", ["marketing-service:marketing:read"], normal());
        expect(res.code).toBe(200);
        expect(written).toHaveLength(1);
    });
});

describe("职责分离：配权限不要求持有被配的权限", () => {
    // 这条是整个设计的目的。若哪天有人加了「只能授予自己已有的码」，这条会红——
    // 那时该做的是删掉那条规则，而不是改这个断言
    it("一个不持有任何订单权限的人，能把订单权限配给别的角色", async () => {
        const { svc, written } = makeService({ memberOf: ["7"] });
        const permAdmin = normal("42"); // 只有 platform:permission:write，守卫已放行
        const res: any = await svc.updatePerms("2", ["platform:order:read", "platform:order:write"], permAdmin);
        expect(res.code).toBe(200);
        expect(written.map((w) => w.permissionCode)).toEqual(["platform:order:read", "platform:order:write"]);
    });
});

describe("审计：返回改前改后", () => {
    it("能读出从 [a,b] 变成 [a,c]", async () => {
        const { svc } = makeService({ before: ["platform:content:read", "platform:file:read"] });
        const res: any = await svc.updatePerms("2", ["platform:content:read", "platform:order:read"], normal());
        expect(res.data.before).toEqual(["platform:content:read", "platform:file:read"]);
        expect(res.data.after).toEqual(["platform:content:read", "platform:order:read"]);
    });
});
