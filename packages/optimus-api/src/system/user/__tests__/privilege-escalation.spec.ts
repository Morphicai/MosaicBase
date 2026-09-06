/**
 * 后台账号的「权力字段」不能由请求体决定。
 *
 * 曾经的链路(2026-09-07 修复前),四个各自看着无害的决定叠成一条**免鉴权提权**:
 *
 *   1. `POST /register` 挂 @AllowAnonymous —— 谁都能调
 *   2. 全局 ValidationPipe 没开 `whitelist` —— 请求体里多带的键不会被剥掉
 *   3. `plainToClass(UserEntity, { salt, ...dto })` —— 整个 dto 展开进实体
 *   4. `UserEntity.type` 是真列,`type === 0` 在 perm.service 里直接换成 `['*']`
 *
 * 于是 `curl -d '{"account":"x","fullName":"x","password":"x","type":0}' /register`
 * 就是一个超管。`login()` 只拦 `status === 0`,不看 `type`;`status`/`isDeleted`
 * 的列默认值又都是「有效」,账号建完即可登录。
 *
 * `PUT /user` 是同一个洞的登录态版本:`classToPlain(dto)` 后只 `delete roleIds`
 * ——黑名单只挡掉写它的人想到的那一个键,持 `platform:user:write` 的普通管理员
 * 照样能把任意账号(含自己)改成 `type: 0`。
 *
 * 这里钉住的是**服务层自己防住**,而不是「管道会帮我剥」。管道配置是全局的、
 * 会被别的需求改;这两处的白名单是本地的,改坏了这个文件会红。
 */
import { ValidationPipe } from "@nestjs/common";
import { classToPlain } from "class-transformer";

import { UserService } from "../user.service";
import { UserEntity } from "../user.entity";
import { CreateUserDto } from "../dto/create-user.dto";
import { UpdateUserDto } from "../dto/update-user.dto";
import { UserType, UserStatus } from "../../../shared/enums/user.enum";

jest.mock("typeorm", () => ({
    ...jest.requireActual("typeorm"),
    getManager: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { getManager } = require("typeorm");

/** 与 main.ts 的全局管道**逐字段一致**。它变了,这里要跟着变,否则这组断言在测别的东西 */
const globalPipe = new ValidationPipe({
    transform: true,
    enableDebugMessages: true,
    disableErrorMessages: false,
});

describe("后台账号权力字段不可由请求体注入", () => {
    /**
     * 这条不是在测我们的代码,是在**钉住前提**:管道确实会放行未声明的键。
     * 哪天有人给全局管道加了 `whitelist: true`,这条会红——那时该做的是
     * 确认新配置覆盖全部入口,而不是删掉服务层的白名单。
     */
    it("全局 ValidationPipe 不剥离未声明字段(所以服务层必须自己防)", async () => {
        const dto: any = await globalPipe.transform(
            { account: "attacker1", fullName: "x", password: "p", type: 0 },
            { type: "body", metatype: CreateUserDto } as any,
        );
        expect(dto.type).toBe(0);

        const upd: any = await globalPipe.transform({ id: "2", fullName: "x", type: 0 }, {
            type: "body",
            metatype: UpdateUserDto,
        } as any);
        expect(classToPlain(upd)).toHaveProperty("type", 0);
    });

    describe("create(POST /register,匿名可调)", () => {
        /** 只打桩 create 这条路径上真正会被碰到的东西 */
        const makeService = () => {
            const saved: UserEntity[] = [];
            const userRepo = { findOne: jest.fn().mockResolvedValue(undefined) } as any;
            (getManager as jest.Mock).mockReturnValue({
                transaction: async (fn: any) =>
                    fn({
                        save: async (entity: UserEntity) => {
                            saved.push(entity);
                            return entity;
                        },
                    }),
            });
            const svc = new UserService(
                userRepo,
                {} as any,
                {} as any,
                {} as any,
                { get: jest.fn() } as any,
                {} as any,
                {} as any,
            );
            return { svc, saved };
        };

        it("请求体带 type:0 也只会建出普通用户", async () => {
            const { svc, saved } = makeService();
            const dto: any = await globalPipe.transform(
                { account: "attacker1", fullName: "坏人", password: "p", type: 0 },
                { type: "body", metatype: CreateUserDto } as any,
            );

            await svc.create(dto);

            expect(saved).toHaveLength(1);
            expect(saved[0].type).toBe(UserType.ORDINARY_USER);
        });

        // status / isDeleted 不给超管权力,但一样是服务端该定的:能自己设 status
        // 就能绕过「禁用」,能自己设 isDeleted 就能造出一个查不到却能登录的账号
        it("请求体带 status/isDeleted 也用服务端的值", async () => {
            const { svc, saved } = makeService();
            const dto: any = await globalPipe.transform(
                { account: "attacker2", fullName: "坏人", password: "p", status: 0, isDeleted: 0 },
                { type: "body", metatype: CreateUserDto } as any,
            );

            await svc.create(dto);

            expect(saved[0].status).toBe(UserStatus.NORMAL);
            expect(saved[0].isDeleted).toBe(1); // UserDeleted.NO
        });

        it("正常字段照常落库(白名单别把功能一起挡了)", async () => {
            const { svc, saved } = makeService();
            const dto: any = await globalPipe.transform(
                {
                    account: "normaluser",
                    fullName: "张三",
                    password: "p",
                    phoneNum: "13800138000",
                    email: "a@b.com",
                    avatar: "http://x/y.png",
                },
                { type: "body", metatype: CreateUserDto } as any,
            );

            await svc.create(dto);

            expect(saved[0]).toMatchObject({
                account: "normaluser",
                fullName: "张三",
                phoneNum: "13800138000",
                email: "a@b.com",
                avatar: "http://x/y.png",
            });
            expect(saved[0].password).not.toBe("p"); // 存的是 hash
            expect(saved[0].salt).toBeTruthy();
        });
    });

    describe("update(PUT /user,需要 platform:user:write)", () => {
        // 操作者:超管,以便绕开自我排除(那条规则由 role/__tests__/ 单独测)
        const actor = { id: "1", type: 0 } as any;
        const makeService = () => {
            const updates: any[] = [];
            const userRepo = {
                findOne: jest.fn().mockResolvedValue({ id: "2", status: 1 }),
            } as any;
            (getManager as jest.Mock).mockReturnValue({
                transaction: async (fn: any) =>
                    fn({
                        update: async (_entity: any, _id: string, payload: any) => {
                            updates.push(payload);
                            return { affected: 1 };
                        },
                    }),
            });
            const svc = new UserService(
                userRepo,
                { find: jest.fn().mockResolvedValue([]) } as any,
                {} as any,
                {} as any,
                { get: jest.fn() } as any,
                {} as any,
                {} as any,
            );
            // update() 里先做角色关联,与本文件要钉的东西无关,打掉
            (svc as any).createOrUpdateUserRole = jest.fn().mockResolvedValue(undefined);
            return { svc, updates };
        };

        it("请求体带 type:0 不会写进 SET 子句", async () => {
            const { svc, updates } = makeService();
            const dto: any = await globalPipe.transform({ id: "2", fullName: "李四", type: 0 }, {
                type: "body",
                metatype: UpdateUserDto,
            } as any);

            await svc.update(dto, actor);

            expect(updates).toHaveLength(1);
            expect(updates[0]).not.toHaveProperty("type");
            expect(updates[0]).toMatchObject({ fullName: "李四" });
        });

        it("roleIds 仍不进 SET 子句(它走关联表)", async () => {
            const { svc, updates } = makeService();
            const dto: any = await globalPipe.transform({ id: "2", fullName: "李四", roleIds: ["1"] }, {
                type: "body",
                metatype: UpdateUserDto,
            } as any);

            await svc.update(dto, actor);

            expect(updates[0]).not.toHaveProperty("roleIds");
        });

        it("允许的字段照常更新", async () => {
            const { svc, updates } = makeService();
            const dto: any = await globalPipe.transform(
                { id: "2", fullName: "李四", status: 0, phoneNum: "13800138000", email: "a@b.com" },
                { type: "body", metatype: UpdateUserDto } as any,
            );

            await svc.update(dto, actor);

            expect(updates[0]).toEqual({
                fullName: "李四",
                status: 0,
                phoneNum: "13800138000",
                email: "a@b.com",
            });
        });
    });
});
