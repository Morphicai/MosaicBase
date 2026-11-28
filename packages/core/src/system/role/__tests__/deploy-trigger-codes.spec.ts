import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { RoleService } from "../role.service";
import { RoleEntity } from "../entities/role.entity";
import { RoleMenuEntity } from "../entities/role-menu.entity";
import { RoleLeaderEntity } from "../entities/role-leader.entity";
import { UserRoleEntity } from "../../user/user-role.entity";
import { UserType } from "../../../shared/enums/user.enum";
import { DeployableAppEntity } from "../../deploy/entities/deployable-app.entity";
import { DeployIntegrationEntity } from "../../deploy/entities/deploy-integration.entity";
import { DeploymentEntity } from "../../deploy/entities/deployment.entity";

/**
 * permission-codes 例外:部署触发码 deploy:{env}:{app} 按存在性校验。
 * env/app 任一不存在,整份授予不生效;只校验本次新增,存量坏码可清理。
 */

const superAdmin = { id: "9", type: UserType.SUPER_ADMIN } as never;

describe("部署触发码授予校验(permission-codes 例外)", () => {
    let connection: Connection;
    let service: RoleService;
    let roleId: string;

    beforeEach(async () => {
        // default 名:getManager()(updatePerms 事务与存在性校验)查默认连接。
        connection = await createConnection({
            name: "default",
            type: "better-sqlite3",
            database: ":memory:",
            entities: [RoleEntity, RoleMenuEntity, RoleLeaderEntity, UserRoleEntity, DeployableAppEntity, DeployIntegrationEntity, DeploymentEntity],
            synchronize: true,
        });
        service = new RoleService(
            connection.getRepository(RoleEntity) as never,
            connection.getRepository(RoleLeaderEntity) as never,
            connection.getRepository(RoleMenuEntity) as never,
            connection.getRepository(UserRoleEntity) as never,
            { list: async () => [] } as never,
            {} as never,
        );
        const role = await connection.getRepository(RoleEntity).save(
            connection.getRepository(RoleEntity).create({ name: "ops" }),
        );
        roleId = String((role as { id: string }).id);
    });

    afterEach(async () => { await connection?.close(); });

    async function seedApp(manifestDomains: Record<string, string[]> = { prod: ["points.example.com"] }) {
        const repo = connection.getRepository(DeployableAppEntity);
        return repo.save(repo.create({
            name: "member-points", codeSourceId: "1", repoRef: "r",
            manifestJson: JSON.stringify({ domains: manifestDomains }),
            manifestDigest: "d",
        }));
    }

    it("env 与 app 均已登记:可落库", async () => {
        await seedApp();
        const result = await service.updatePerms(roleId, ["deploy:prod:member-points"], superAdmin);
        expect(result.code).toBe(200);
        const saved = await connection.getRepository(RoleMenuEntity).find({ where: { roleId } });
        expect(saved.map((r) => r.permissionCode)).toEqual(["deploy:prod:member-points"]);
    });

    it("应用不存在:整份授予不生效", async () => {
        const result = await service.updatePerms(roleId, ["deploy:prod:ghost-app"], superAdmin);
        expect(result.code).not.toBe(200);
        expect(result.msg).toContain("应用不存在");
        expect(await connection.getRepository(RoleMenuEntity).count({ where: { roleId } })).toBe(0);
    });

    it("env 未登记(manifest 无该环境且无集成/部署行):整份授予不生效", async () => {
        await seedApp({ prod: ["points.example.com"] });
        const result = await service.updatePerms(roleId, ["deploy:staging:member-points"], superAdmin);
        expect(result.code).not.toBe(200);
        expect(result.msg).toContain("环境未登记");
    });

    it("env 由集成行证明存在:可落库", async () => {
        const app = await seedApp({ prod: ["points.example.com"] });
        const integrationRepo = connection.getRepository(DeployIntegrationEntity);
        await integrationRepo.save(integrationRepo.create({ appId: app.appId, envName: "staging" }));
        const result = await service.updatePerms(roleId, ["deploy:staging:member-points"], superAdmin);
        expect(result.code).toBe(200);
    });

    it("通配形态被拒(角色只能持具体码)", async () => {
        await seedApp();
        const result = await service.updatePerms(roleId, ["deploy:prod:*"], superAdmin);
        expect(result.code).not.toBe(200);
    });

    it("只校验本次新增:存量坏码原样保留可清理", async () => {
        await seedApp();
        const menuRepo = connection.getRepository(RoleMenuEntity);
        await menuRepo.save(menuRepo.create({ roleId, permissionCode: "deploy:prod:ghost-app" }));
        // 提交包含存量坏码 + 一个新增合法码:新增过检,存量放行
        const result = await service.updatePerms(roleId, ["deploy:prod:ghost-app", "deploy:prod:member-points"], superAdmin);
        expect(result.code).toBe(200);
        // 清理存量坏码也可以完成
        const cleanup = await service.updatePerms(roleId, ["deploy:prod:member-points"], superAdmin);
        expect(cleanup.code).toBe(200);
    });
});
