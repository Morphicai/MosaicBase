import { databaseTransaction } from "../../shared/database/transaction";
import { Injectable, ForbiddenException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, getManager, Transaction, EntityManager, TransactionManager, getConnection } from "typeorm";
import { plainToClass } from "class-transformer";
import { validate, isNonDelegatable } from "@mosaic-base/permission";
import { PLATFORM_CATALOG } from "@mosaic-base/platform-permissions";

import { AppHttpCode } from "../../shared/enums/code.enum";
import { UserType } from "../../shared/enums/user.enum";
import { ResultData } from "../../shared/utils/result";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { ServiceManifestService } from "../service-ops/manifest/service-manifest.service";

import { UserRoleEntity } from "../user/user-role.entity";
import { UserEntity } from "../user/user.entity";
import { DeployableAppEntity } from "../deploy/entities/deployable-app.entity";
import { DeployIntegrationEntity } from "../deploy/entities/deploy-integration.entity";
import { DeploymentEntity } from "../deploy/entities/deployment.entity";
import { RoleLeaderEntity } from "./entities/role-leader.entity";
import { RoleEntity } from "./entities/role.entity";
import { RoleMenuEntity } from "./entities/role-menu.entity";

import { CreateRoleDto } from "./dto/create-role.dto";
import { CreateRoleLeadersDto } from "./dto/create-role-leaders.dto";
import { RemoveRoleLeadersDto } from "./dto/remove-role-leaders.dto";
import { UpdateRoleDto } from "./dto/update-role.dto";
import { FindRoleListDto } from "./dto/find-role-list.dto";

@Injectable()
export class RoleService {
    constructor(
        @InjectRepository(RoleEntity)
        private readonly roleRepo: Repository<RoleEntity>,
        @InjectRepository(RoleLeaderEntity)
        private readonly roleLeaderRepo: Repository<RoleLeaderEntity>,
        @InjectRepository(RoleMenuEntity)
        private readonly roleMenuRepo: Repository<RoleMenuEntity>,
        @InjectRepository(UserRoleEntity)
        private readonly userRoleRepo: Repository<UserRoleEntity>,
        private readonly serviceRegistry: ServiceRegistryService,
        private readonly serviceManifest: ServiceManifestService,
    ) {}

    /**
     * 建出来的是**空角色**:权限码不经这里,走 `PUT /role/:id/perms`
     * (`platform:permission:write`)。同一个端点按请求体内容切换所需权限码,
     * 守卫层表达不了,可达性基线也表达不了。
     *
     * 也**不再把创建者绑进新角色**。那段自绑是为了绕开 `findList` 的可见性限制,
     * 而可见性已改为按 `platform:role:read` 判定,自绑失去理由;它本身则是
     * `POST /role {menuCodes:["*"]}` 一步提权的最后一环。
     */
    async create(dto: CreateRoleDto): Promise<ResultData> {
        const role = plainToClass(RoleEntity, dto);
        const res = await databaseTransaction(getManager(), async (transactionalEntityManager) => {
            return await transactionalEntityManager.save<RoleEntity>(plainToClass(RoleEntity, role));
        });
        if (!res) {
            return ResultData.fail(AppHttpCode.SERVICE_ERROR, "角色创建失败，请稍后重试");
        }
        return ResultData.ok(res);
    }

    async update(dto: UpdateRoleDto): Promise<ResultData> {
        const currentRole = await this.roleRepo.findOne({ id: dto.id });
        if (!currentRole) {
            return ResultData.fail(AppHttpCode.ROLE_NOT_FOUND, "当前角色不存在或已被删除");
        }
        const { affected } = await databaseTransaction(getManager(), async (transactionalEntityManager) => {
            const newRole = Object.assign({}, currentRole);
            if (dto.name) {
                newRole.name = dto.name;
            }
            if (dto.remark) {
                newRole.remark = dto.remark;
            }

            const result = await transactionalEntityManager.update<RoleEntity>(
                RoleEntity,
                dto.id,
                plainToClass(RoleEntity, newRole),
            );

            return result;
        });
        if (!affected) return ResultData.fail(AppHttpCode.SERVICE_ERROR, "当前角色更新失败，请稍后尝试");
        return ResultData.ok();
    }

    /**
     * 覆盖式地设置某个角色的权限码。守卫已判过 `platform:permission:write`,
     * 这里判的是**这次写入的内容允不允许**——那要读操作者身份与请求体,守卫看不到。
     *
     * 四道，任一不过则**整份不生效**（部分生效会留下一个没有人做过的授权决定）：
     *
     *   1. 自我排除——非超管不能改自己所属角色的权限（直接回流）
     *   2. 形态————— `validate`，角色授权只能持久化具体动作码；服务身份 grants
     *                 是另一套语义，不经过这个端点
     *   3. 归属————— 命名空间必须是 `platform` 或某个已登记服务的 key
     *   4. 不可传递—— 非超管不得授出命名空间级通配与提权类能力（间接回流）
     *
     * **2~4 只作用于本次新增的码**（`after \ before`），既有的原样放行。三个理由：
     *
     *   - 规则的措辞是「不得**授予**」。原样留着一个早就在那儿的码不是授予，
     *     本变更也写明了「只管新的授予，不回收既有授权」
     *   - 否则「打开授权界面、不改、直接保存」会失败：某角色若已持有
     *     `platform:role:*`，非超管连改它一个不相干的资源都做不到
     *   - 存量里的坏码（形态非法、命名空间已注销）会让那个角色**永远存不了**，
     *     而清理它的唯一办法恰恰是保存一次去掉它
     *
     * 这些判定**不在可达性基线的射程内**：基线只看端点集合，看不见同一端点
     * 对不同主体给出不同结果。所以每条都配了必须看见 403 的反向验证。
     */
    async updatePerms(roleId: string, menuCodes: string[], user: UserEntity): Promise<ResultData> {
        const role = await this.roleRepo.findOne({ id: roleId });
        if (!role) {
            return ResultData.fail(AppHttpCode.ROLE_NOT_FOUND, "当前角色不存在或已被删除");
        }

        const isSuperAdmin = Number(user.type) === UserType.SUPER_ADMIN;

        // 用 ForbiddenException 而不是 ResultData.fail:这两条是**授权判定**,
        // 和守卫拒绝是同一性质,对客户端应该长得一样(HTTP 403)。
        // ResultData.fail 走的是 HTTP 200 + 业务码,那是给校验失败用的。
        if (!isSuperAdmin) {
            const own = await this.userRoleRepo.findOne({ where: { userId: user.id, roleId } });
            if (own) {
                throw new ForbiddenException("不能修改自己所属角色的权限。需要调整请找超级管理员");
            }
        }

        const before = (await this.roleMenuRepo.find({ select: ["permissionCode"], where: { roleId } })).map(
            (v) => v.permissionCode,
        );
        const held = new Set(before);
        const added = menuCodes.filter((c) => !held.has(c));

        const namespaces = await this.grantableNamespaces();
        for (const code of added) {
            // 提权类码先按授权的授权规则拒绝，保持非超管的 403 语义；
            // 资源级通配虽不构成提权，但角色存储也不允许持久化，随后由 validate 拒绝。
            if (!isSuperAdmin && isNonDelegatable(code)) {
                throw new ForbiddenException(
                    `不能授予 ${code}——它覆盖了命名空间级范围或权限管理能力本身，只有超级管理员可以授予`,
                );
            }
            if (!validate(code)) {
                return ResultData.fail(AppHttpCode.PARAM_INVALID, `角色权限码必须是具体三段码：${code}`);
            }
            // 全局通配 `*` 没有命名空间段,跳过归属校验——它是否允许由下面那道判
            const ns = String(code).split(":")[0];
            if (ns !== "*" && !namespaces.has(ns)) {
                return ResultData.fail(AppHttpCode.PARAM_INVALID, `权限码的命名空间未登记：${code}`);
            }
            // 部署触发码例外(permission-codes):deploy:{env}:{app} 的 env/app
            // 是登记数据,核实真实存在;任一不存在,整份授予不生效。
            if (ns === "deploy") {
                const problem = await this.deployTriggerCodeProblem(String(code));
                if (problem) {
                    return ResultData.fail(AppHttpCode.PARAM_INVALID, problem);
                }
            }
        }

        await databaseTransaction(getManager(), async (manager) => {
            await manager.delete(RoleMenuEntity, { roleId });
            if (menuCodes.length) {
                await manager.save(
                    RoleMenuEntity,
                    plainToClass(
                        RoleMenuEntity,
                        menuCodes.map((permissionCode) => ({ permissionCode, roleId })),
                    ),
                );
            }
        });

        // 改前改后都返回:审计要能读出"从 [a,b] 变成 [a,c]",
        // 而不只是"更新了角色 X"
        return ResultData.ok({ roleId, before, after: menuCodes });
    }

    /**
     * 可被授予的命名空间 = `platform` + 服务目录里所有已登记服务的 key。
     *
     * `"platform"` 是**写死的**，不是漏了：平台自己的命名空间叫 `platform`，
     * 而它在服务目录里的 key 是 `optimus-api`——两套命名不重合。这条对应关系
     * 登记在根目录 `permissions.registry.json` 的 `namespaces.platform.owner`，
     * 那份清单才是权威（`pnpm check:perm-codes` 强制它）。这里重复一遍，
     * 是因为它是构建期清单、**运行期这个进程读不到**，也不该读——
     * 登记谁能接入是运行期的事实。见 tasks 5.1。
     *
     * ⚠️ **运行期比 CI 松。** 这里接受服务目录里的每个 key，而
     * `permissions.registry.json` 登记了 platform / partner-service /
     * marketing-service / order-service 四个命名空间。差集（optimus-api / optimus-ui / optimus-next /
     * agent-service / zone-content）在这里会被放过，于是超管能存下
     * `optimus-api:foo:read` 这类**匹配不到任何端点的死码**——是脏数据，
     * 但不构成提权（`isNonDelegatable` 仍拦命名空间级）。要收紧就得让运行期
     * 也能读到那份清单，那是 `subapp-manifest-registration` 的事。
     *
     * **必须用 `list()`（全量），不能换成按 `enabled` 过滤的变体。** 停用是运维状态，
     * 不是授权决定：某个子服务临时停用时，已授予它的码要原样保留，否则管理员
     * 下一次保存任何角色都会被这里拒掉，而报错信息指向的是一个他没改过的码。
     */
    private async grantableNamespaces(): Promise<Set<string>> {
        const services = await this.serviceRegistry.list();
        // "deploy" 是 permission-codes 例外命名空间(登记于 permissions.registry.json,
        // 归属 optimus-api):部署触发码 deploy:{env}:{app} 的归属判定。
        return new Set(["platform", "deploy", ...services.map((s) => s.key)]);
    }

    /**
     * 部署触发码的存在性校验(permission-codes 例外):
     * `deploy:{env}:{app}` 中 app 以部署域登记(DeployableApp)为准,
     * env 以该应用 manifest 的环境声明或已有集成/部署行为准。
     * 返回错误信息 = 校验不通过(整份授予不生效);null = 通过。
     */
    private async deployTriggerCodeProblem(code: string): Promise<string | null> {
        const segments = code.split(":");
        if (segments.length !== 3 || !segments[1] || !segments[2]) {
            return `部署触发码必须是 deploy:{env}:{app} 形态：${code}`;
        }
        const [, env, appName] = segments;
        const app = await getManager().getRepository(DeployableAppEntity).findOne({ where: { name: appName } });
        if (!app) {
            return `部署触发码引用的应用不存在：${code}`;
        }
        let envDeclared = false;
        try {
            const manifest = JSON.parse(app.manifestJson) as { domains?: Record<string, unknown> };
            envDeclared = Object.keys(manifest.domains ?? {}).includes(env);
        } catch {
            envDeclared = false;
        }
        if (!envDeclared) {
            const manager = getManager();
            const [integrations, deployments] = await Promise.all([
                manager.getRepository(DeployIntegrationEntity).count({ where: { appId: app.appId, envName: env } }),
                manager.getRepository(DeploymentEntity).count({ where: { appId: app.appId, envName: env } }),
            ]);
            envDeclared = integrations > 0 || deployments > 0;
        }
        if (!envDeclared) {
            return `部署触发码引用的环境未登记：${code}`;
        }
        return null;
    }

    /**
     * 授权界面(PermissionModal)的数据源——「有哪些资源可以配」。
     *
     * 这是 `subapp-manifest-registration` 9.1：**取代前端从静态菜单树推导**。
     * 旧实现（`optimus-ui/routes.js` 的 `getGrantableCodes`）只能看见当前管理端
     * 菜单 `requires` 里出现过的资源——子应用没有对应管理页的资源（如
     * `partner-service:cache`、`partner-service:external-task`，只有一个
     * `POST` 接口/一个 iframe 内部 tab，没有独立的 optimus-ui 路由）永远不会
     * 出现在授权界面，只能作为「不认识的孤儿码」原样带走，管理员看不出它是什么、
     * 也没法从空白开始把它配给一个新角色。
     *
     * **平台的能从包里 import，子应用的只在库里。** `platform` 命名空间的目录
     * 在 `@mosaic-base/platform-permissions`（api 与 ui 都能 import 的原因见该包
     * 顶部注释）；子应用的声明只在 `service_registry.manifest` 里——
     * 这正是不能只改前端、必须先有这个后端接口的原因。
     *
     * 复用 `ServiceManifestService.listStatus()` 而不是自己再解析一遍 manifest：
     * 那个方法已经把 `manifest` 列摊平成 `{resource, purpose, actions}`，
     * 是服务状态页在用的同一份逻辑，没有理由维护第二份。
     *
     * 停用的服务其资源**仍然出现**——与 `grantableNamespaces` 同一个理由：
     * 停用是运维状态，不是授权决定，已授予的码不该因为服务临时下线就失去
     * 「这是什么」的解释。
     */
    async grantableCatalog(): Promise<
        Array<{ resource: string; purpose: string; actions: string[]; dynamic: boolean }>
    > {
        const platform = Object.entries(PLATFORM_CATALOG).map(([resource, entry]) => ({
            resource: `platform:${resource}`,
            purpose: entry.purpose,
            actions: Object.keys(entry.actions),
            dynamic: false,
        }));

        const manifests = await this.serviceManifest.listStatus();
        const subApps = manifests.flatMap((svc) =>
            svc.resources.map((r) => ({
                resource: r.resource,
                // manifest 的形状校验不强制 purpose 非空（那是 defineCatalog 的规则,
                // 子应用可能真的没写）——授权界面不能因此空着一行解释都没有
                purpose: r.purpose || "(子应用未写用途)",
                actions: r.actions,
                dynamic: true,
            })),
        );

        const deployGroups = new Map<string, string[]>();
        for (const app of await this.roleRepo.manager.getRepository(DeployableAppEntity).find()) {
            const manifest = JSON.parse(app.manifestJson) as { domains?: Record<string, unknown> };
            for (const env of Object.keys(manifest.domains ?? {})) {
                const resource = `deploy:${env}`;
                deployGroups.set(resource, [...(deployGroups.get(resource) ?? []), app.name]);
            }
        }
        const deployments = [...deployGroups].map(([resource, actions]) => ({
            resource, actions: actions.sort(), purpose: resource, dynamic: true,
        }));
        return [...platform, ...subApps, ...deployments].sort((a, b) => a.resource.localeCompare(b.resource));
    }

    async delete(id: string): Promise<ResultData> {
        const existing = await this.roleRepo.findOne({ id });
        if (!existing) {
            return ResultData.fail(AppHttpCode.ROLE_NOT_FOUND, "当前角色不存在或已被删除");
        }
        const existingBindUser = await this.userRoleRepo.findOne({
            where: { roleId: id },
        });
        if (existingBindUser) {
            return ResultData.fail(AppHttpCode.ROLE_NOT_DEL, "当前角色还有绑定的用户，需要解除关联后删除");
        }
        const { affected } = await databaseTransaction(getManager(), async (transactionalEntityManager) => {
            // 删除 role - menu 关系
            await transactionalEntityManager.delete(RoleMenuEntity, {
                roleId: id,
            });
            // 删除 user - role 关系
            // await transactionalEntityManager.delete(UserRoleEntity, { roleId: id })
            const result = await transactionalEntityManager.delete<RoleEntity>(RoleEntity, id);
            return result;
        });
        if (!affected) {
            return ResultData.fail(AppHttpCode.SERVICE_ERROR, "删除失败，请稍后重试");
        }

        return ResultData.ok({});
    }

    public async findRoleIdsByUserId(id: number): Promise<number[]> {
        const roles = await this.userRoleRepo.find({ userId: id });
        return roles.map((role: UserRoleEntity) => Number(role.roleId));
    }

    async findOnePerm(id: string): Promise<ResultData> {
        const roleMenu = await this.roleMenuRepo.find({
            select: ["permissionCode"],
            where: { roleId: id },
        });
        return ResultData.ok(roleMenu.map((v) => v.permissionCode));
    }

    /**
     * 可见范围由权限码决定,不由成员关系决定。
     *
     * 端点是 `GET /role/list`,类级 `@PermResource("platform:role")` + GET 推出
     * `platform:role:read`——守卫已经判完"能不能看",这里不该再按"你属不属于这个角色"
     * 过滤一遍。**能看不等于能改**:改角色本体要 `platform:role:write`,
     * 配权限要 `platform:permission:write`,另有自我排除兜底。
     *
     * 原先非超管只看得见自己所属的角色,于是"建了角色却看不见",于是 `create`
     * 里加了自动自绑,于是持 `platform:role:write` 的人一次 POST 就能造一个
     * 高权角色并把自己装进去。补丁本身是提权路径,所以根因这里必须先改掉。
     */
    async findList(search: FindRoleListDto): Promise<ResultData> {
        const { page, size, name } = search;
        let connection = getConnection()
            .createQueryBuilder("op_sys_role", "sr")
            .leftJoinAndSelect("op_sys_role_leader", "srl", "srl.role_id = sr.id")
            .leftJoinAndMapMany("sr.leaders", "op_sys_user", "su", "su.id = srl.leader_id")
            .orderBy("sr.id", "DESC");

        // 有 RoleId 的情况
        if (name) {
            connection = connection.andWhere("sr.name LIKE :name", { name: `%${name.trim()}%` });
        }

        // 有分页的情况下。page 是 1-based, 按 (page-1) 跳页
        if (size) {
            const offsetPage = Number.isInteger(Number(page)) && Number(page) >= 1 ? Number(page) - 1 : 0;
            connection = connection.skip(Number(size) * offsetPage).take(Math.min(Number(size), 100));
        }

        const [list, total] = await connection.getManyAndCount();

        return ResultData.ok({
            list,
            total,
        });
    }

    /**
     * 查询负责人对应的部门
     * @param dto
     */
    async findRoleByLeader(userId: string): Promise<string[]> {
        const leaders = await this.roleLeaderRepo.find({ where: { leaderId: userId } });
        return leaders?.map((role) => role.roleId);
    }

    /**
     * 根据 Role Id 获取该角色下所有负责人
     * @param dto
     */
    async findAllLeadersByRoleId(roleId: string): Promise<ResultData> {
        const currentRole = await this.roleRepo.findOne({ id: roleId });
        if (!currentRole) {
            return ResultData.fail(AppHttpCode.ROLE_NOT_FOUND, "当前角色不存在或已被删除");
        }
        const leaders = await this.roleLeaderRepo.find({ roleId });
        return ResultData.ok(leaders);
    }

    /**
     * 为角色设置负责人
     * @param dto
     */
    async createRoleLeaders(dto: CreateRoleLeadersDto): Promise<ResultData> {
        const currentRole = await this.roleRepo.findOne({ id: dto.roleId });
        if (!currentRole) {
            return ResultData.fail(AppHttpCode.ROLE_NOT_FOUND, "当前角色不存在或已被删除");
        }

        try {
            const result = await databaseTransaction(getManager(), async (manager) => {
                const leaders = dto.leaders.map((userId) => {
                    const leaderIns = new RoleLeaderEntity();
                    leaderIns.roleId = dto.roleId;
                    leaderIns.leaderId = userId;
                    return manager.insert(RoleLeaderEntity, leaderIns);
                });
                return Promise.all(leaders);
            });

            if (result.length) {
                return ResultData.ok({});
            }
            return ResultData.fail(AppHttpCode.SERVICE_ERROR, "保存失败");
        } catch (error) {
            return ResultData.fail(AppHttpCode.PARAM_INVALID, "设置失败，请检查数据是不重复或其他异常");
        }
    }

    /**
     * 移除角色负责人
     * @param dto
     */
    @Transaction()
    async removeRoleLeaders(
        dto: RemoveRoleLeadersDto,
        @TransactionManager() manager?: EntityManager,
    ): Promise<ResultData> {
        const currentRole = await this.roleRepo.findOne({ id: dto.roleId });
        if (!currentRole) {
            return ResultData.fail(AppHttpCode.ROLE_NOT_FOUND, "当前角色不存在或已被删除");
        }
        const leaders = dto.leaders.map((userId) => {
            return manager.delete(RoleLeaderEntity, { leaderId: userId });
        });
        const result = await Promise.all(leaders);
        if (result.length) {
            return ResultData.ok({});
        }
        return ResultData.fail(AppHttpCode.SERVICE_ERROR, "移除失败");
    }
}
