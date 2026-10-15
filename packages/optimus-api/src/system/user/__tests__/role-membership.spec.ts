/**
 * 「不能把自己加入角色」——回流路径 R2。
 *
 * 角色成员关系有**两条**写入路径，只拦一条等于没拦：
 *
 *   POST /user/role/update  →  createOrCancelUserRole(userIds, roleId, type)
 *   PUT  /user              →  update() 里的 roleIds（覆盖式）
 *
 * 判据只看主体与对象的关系（「这次加进去的人里有没有我」），不看主体持有什么码。
 * 后者会随权限模型演化——今天 `platform:content:*` 覆盖两个动作，
 * 明天加一个 action 它就覆盖三个；前者不会。
 *
 * 移出自己不拦：移出不扩大权力。
 */
import { ForbiddenException } from "@nestjs/common";

import { UserService } from "../user.service";
import { UserType } from "../../../shared/enums/user.enum";

jest.mock("typeorm", () => ({
    ...jest.requireActual("typeorm"),
    getManager: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { getManager } = require("typeorm");

const SELF = "9";
const superAdmin = { id: SELF, type: UserType.SUPER_ADMIN } as any;
const normal = { id: SELF, type: UserType.ORDINARY_USER } as any;

/** @param heldRoleIds 该用户当前已属于的角色（决定 PUT /user 里哪些算「新增」） */
const makeService = (heldRoleIds: number[] = []) => {
    const saved: any[] = [];
    const deletes: any[] = [];

    const userRepo = { findOne: jest.fn().mockResolvedValue({ id: SELF, status: 1 }), find: jest.fn().mockImplementation(async ({ where }) => where.id.value.map(id => ({ id, type: 1 }))) } as any;
    const userRoleRepo = {
        find: jest.fn().mockResolvedValue(heldRoleIds.map((roleId) => ({ roleId }))),
    } as any;

    (getManager as jest.Mock).mockReturnValue({
        transaction: async (fn: any) =>
            fn({
                save: async (_e: any, rows?: any) => {
                    saved.push(...(Array.isArray(rows) ? rows : Array.isArray(_e) ? _e : [_e]));
                    return saved;
                },
                delete: async (_e: any, where: any) => {
                    deletes.push(where);
                    return { affected: 1 };
                },
                update: async () => ({ affected: 1 }),
                create: (_e: any, values: any) => values,
            }),
    });

    const svc = new UserService(
        userRepo,
        userRoleRepo,
        { findByIds: async (ids: string[]) => ids.map(id => ({ id })) } as any,
        {} as any,
        { get: jest.fn() } as any,
        {} as any,
        {} as any,
    );
    return { svc, saved, deletes };
};

describe("POST /user/role/update：角色添加/取消关联用户", () => {
    it("非超管把自己加进角色 → 403，且没有写入", async () => {
        const { svc, saved } = makeService();
        await expect(svc.createOrCancelUserRole([SELF, "10"], "1", "create", normal)).rejects.toBeInstanceOf(
            ForbiddenException,
        );
        expect(saved).toHaveLength(0);
    });

    it("非超管把别人加进角色 → 成功（配权限给别人是本职，不是提权）", async () => {
        const { svc, saved } = makeService();
        const res: any = await svc.createOrCancelUserRole(["10", "11"], "1", "create", normal);
        expect(res.code).toBe(200);
        expect(saved).toHaveLength(2);
    });

    it("非超管把自己移出角色 → 成功（移出不扩大权力）", async () => {
        const { svc, deletes } = makeService();
        const res: any = await svc.createOrCancelUserRole([SELF], "1", "cancel", normal);
        expect(res.code).toBe(200);
        expect(deletes).toHaveLength(1);
    });

    it("超管把自己加进角色 → 成功", async () => {
        const { svc, saved } = makeService();
        const res: any = await svc.createOrCancelUserRole([SELF], "1", "create", superAdmin);
        expect(res.code).toBe(200);
        expect(saved).toHaveLength(1);
    });
});

describe("PUT /user：roleIds 是覆盖式的，「新增」= 传进来的里面有当前还没有的", () => {
    it("非超管给自己加一个新角色 → 403", async () => {
        const { svc } = makeService([2]);
        await expect(
            svc.update({ id: SELF, roleIds: ["2", "1"] } as any, normal),
        ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it("非超管改自己但角色不变 → 成功（改个昵称不该被拦）", async () => {
        const { svc } = makeService([2]);
        const res: any = await svc.update({ id: SELF, fullName: "张三", roleIds: ["2"] } as any, normal);
        expect(res.code).toBe(200);
    });

    it("非超管改自己且减少角色 → 成功", async () => {
        const { svc } = makeService([2, 3]);
        const res: any = await svc.update({ id: SELF, roleIds: ["2"] } as any, normal);
        expect(res.code).toBe(200);
    });

    it("非超管给别人加角色 → 成功", async () => {
        const { svc } = makeService([]);
        const res: any = await svc.update({ id: "10", roleIds: ["1"] } as any, normal);
        expect(res.code).toBe(200);
    });

    it("超管给自己加角色 → 成功", async () => {
        const { svc } = makeService([2]);
        const res: any = await svc.update({ id: SELF, roleIds: ["2", "1"] } as any, superAdmin);
        expect(res.code).toBe(200);
    });

    it("不带 roleIds 时不触发这条判定", async () => {
        const { svc, deletes } = makeService([2]);
        const res: any = await svc.update({ id: SELF, fullName: "张三" } as any, normal);
        expect(res.code).toBe(200);
        expect(deletes).toHaveLength(0);
    });
});
