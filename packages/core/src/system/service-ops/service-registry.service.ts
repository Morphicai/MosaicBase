import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, Repository } from "typeorm";
import { createHash } from "node:crypto";
import { isPublicTextReference, type TextReference } from "@mosaic-base/site-contract";
import { validate as validatePermissionCode } from "@mosaic-base/permission";
import {
    parseRoutePattern,
    isGatewayScope,
    INTERNAL_APP_ROOT,
    isInternalAppPath,
    isPrimaryRendererAssetRootedPattern,
    isReservedRootedPattern,
    matchRoutePattern,
    findBestRouteMatch,
    ROUTE_PATTERN_MAX_LENGTH,
} from "@mosaic-base/common";
import { COMMERCE_CHECKOUT_RESERVATION_PREFIX, COMMERCE_SHOP_RESERVATION_PREFIX } from "@mosaic-base/common/dist/utils/commerce-reservation";
import { ServiceRegistryEntity } from "./service-registry.entity";
import { ServiceEventService } from "./service-event.service";
import {
    DEFAULT_GRANTS_BY_TRUST_LEVEL,
    DEFAULT_TRUST_LEVEL,
    GRANT_CODES,
    ServiceTrustLevel,
    defaultGrantsFor,
    isServiceTrustLevel,
} from "./service-trust.constants";
import { builtinCoreServices, isBuiltinCoreServiceKey, toBuiltinCoreServiceRow } from "./builtin-services.config";
import { applicationDeclarationWithProof, applicationRuntimeEvidence } from "../deploy/orchestration/application-runtime-evidence";
import { builtinSubapps } from "./builtin-subapps.config";
import { assertServiceBaseline, changesServiceConfiguration, ServiceConfigurationBaseline } from "./service-configuration";
import { isCommerceInstancePage, isCommerceInstanceWrite, findDeclarationAtOrigin, rootOrigin, serviceRegistrationTransaction } from "./service-registration";

/** 目录条目——服务的自我声明。存储为 op_sys_service_registry 专表一行 */
export interface ServiceEntry {
    name: string;
    baseUrl: string;
    healthPath?: string;
    metricsPath?: string;
    enabled?: boolean;
    /** 入口形态:none=无入口;embed=iframe 嵌入管理基座;zone=C 端路径分区(Multi-Zones) */
    entryType?: "none" | "embed" | "zone";
    embedUrl?: string;
    adminEsmApp?: ServiceRegistryEntity["adminEsmApp"];
    menuTitle?: string;
    menuTitleReference?: TextReference | null;
    menuIcon?: string;
    /** Gateway 业务域 scope，由平台分配，不由 manifest 自声明。 */
    scope?: string;
    /** 访问权限码。空=仅 ServiceOps 可见,缺省从紧 */
    permCode?: string | null;
    /** 应用顶层入口的多个内部模块权限，任一命中即可显示应用入口 */
    permCodes?: string[] | null;
    /** Agent 工具声明端点(相对路径) */
    toolsPath?: string;
    /** zone 专用:该 zone 负责的页面命名空间 pattern(静态段/:param/结尾 *,全域唯一),主 zone 据此分发 */
    pathPattern?: string;
    /** zone 专用主域可见性: primary=参与主域分发与导航; mapped-only=仅允许通过已批准映射域挂载 */
    portalVisibility?: "primary" | "mapped-only";
    /** Plane → target service/basePath；未配某个 Plane 时默认使用当前 service。 */
    gatewayTargets?: Record<string, { serviceKey: string; basePath?: string }>;
    /** 只读治理信息；写入时由平台递增，不接受请求体覆盖。 */
    gatewayConfigVersion?: number;
    gatewayConfigRevision?: string;
    /** 代码提供方可信程度。缺省 first-party;三方服务必须显式声明 */
    trustLevel?: ServiceTrustLevel;
    /** 该服务被授予的平台能力。缺省按 trustLevel 取默认集,三方默认为空 */
    grants?: string[];
    /** 归到哪条记录之下(另一条记录的 key)。空=顶层。只支持两层,父必须是顶层记录 */
    parentKey?: string;
}

export function pageOnlyTarget(row: {
    key: string;
    entryType?: string | null;
    pathPattern?: string | null;
    scope?: string | null;
    gatewayTargets?: ServiceEntry["gatewayTargets"] | null;
    healthPath?: string | null;
    metricsPath?: string | null;
    toolsPath?: string | null;
    declarationOwnerId?: number | null;
    manifestVersion?: number | null;
}): string | undefined {
    const targets = row.gatewayTargets;
    const target = targets?.page?.serviceKey;
    if (!target || target === row.key || !targets || Object.keys(targets).length !== 1) return;
    if (row.entryType !== "zone" || !row.pathPattern || (row.scope && !isCommerceInstancePage(row)) || row.metricsPath || row.toolsPath) return;
    if (row.healthPath && row.healthPath !== "/health") return;
    if (row.declarationOwnerId == null && row.manifestVersion !== 2) return target;
}

/** embed 菜单节点。父节点可以没有 embedUrl(纯分组,点击只展开) */
export interface EmbedMenuNode {
    key: string;
    scope?: string;
    trustLevel?: ServiceTrustLevel;
    menuTitle: string;
    menuTitleReference?: TextReference;
    menuIcon?: string;
    permCode?: string;
    permCodes?: string[];
    /** 纯分组节点没有这个字段 */
    embedUrl?: string;
    renderMode?: "esmapp";
    children?: EmbedMenuNode[];
}

const KEY_RE = /^[a-z][a-z0-9-]{0,49}$/;
const GATEWAY_PLANES = new Set(["page", "publicApi", "admin", "internal"]);
const LOCAL_PATH_RE = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$/;

/** 实体 → 对外条目形状(null 列还原为 undefined,消费方判断逻辑不用感知 DB 表示) */
function toEntry(row: ServiceRegistryEntity): { key: string; sortOrder: number } & ServiceEntry {
    return {
        key: row.key,
        sortOrder: row.sortOrder,
        name: row.name,
        baseUrl: row.baseUrl,
        healthPath: row.healthPath ?? undefined,
        metricsPath: row.metricsPath ?? undefined,
        toolsPath: row.toolsPath ?? undefined,
        enabled: row.enabled,
        entryType: row.entryType,
        // scope 入口只能返回 Gateway 地址；数据库里的旧直连 embedUrl 只作为迁移历史，
        // 不得再被浏览器拿去绕过 Gateway。
        embedUrl:
            row.scope && row.entryType === "embed"
                ? `${gatewayOrigin()}/admin/${row.scope}/`
                : row.embedUrl ?? undefined,
        adminEsmApp: row.adminEsmApp ?? undefined,
        menuTitle: row.menuTitle ?? undefined,
        ...(row.menuTitleReference && { menuTitleReference: row.menuTitleReference }),
        menuIcon: row.menuIcon ?? undefined,
        scope: row.scope ?? undefined,
        permCode: row.permCode ?? undefined,
        permCodes: Array.isArray(row.permCodes) ? row.permCodes : row.permCode ? [row.permCode] : undefined,
        pathPattern: row.pathPattern ?? undefined,
        ...(row.entryType === "zone"
            ? { portalVisibility: row.portalVisibility === "mapped-only" ? "mapped-only" as const : "primary" as const }
            : {}),
        gatewayTargets: row.gatewayTargets ?? undefined,
        gatewayConfigVersion: row.gatewayConfigVersion ?? 1,
        gatewayConfigRevision: row.gatewayConfigRevision ?? undefined,
        trustLevel: row.trustLevel ?? DEFAULT_TRUST_LEVEL,
        // 空数组和"没配"要区分开:三方服务的空 grants 是有意义的状态(什么都不许),
        // 还原成 undefined 会让消费方误以为该取默认集
        grants: Array.isArray(row.grants) ? row.grants : [],
        parentKey: row.parentKey ?? undefined,
    };
}

/**
 * 实体 → 治理视角条目形状,在 toEntry() 基础上追加 Observed_Install_State
 * 五个新列(Requirement 5.4)。只有 `list()`(ServiceOps 门后的治理接口)
 * 使用——探测/菜单/Agent 工具/zone 路由四个消费者用的是 toEntry(),
 * Observed_Install_State 是平台内部治理状态,不该混进那四个对外形状。
 */
function toGovernanceEntry(row: ServiceRegistryEntity): { key: string; sortOrder: number } & ServiceEntry & {
        id: number;
        configurationRevision: number;
        builtin: boolean;
        declarationManaged: boolean;
        declarationOwnerId: number | null;
        pageTargetServiceKey?: string;
        pageEntryName?: string;
        portalAsset?: true;
        commerceBindingStarted?: true;
        gatewayRollbackAvailable: boolean;
        installStatus: ServiceRegistryEntity["installStatus"];
        installFingerprint: string | null;
        installedAt: Date | null;
        installFailedAt: Date | null;
        installError: string | null;
    } {
    return {
        ...toEntry(row),
        id: row.id,
        configurationRevision: row.configurationRevision,
        builtin: isBuiltinCoreServiceKey(row.key),
        declarationManaged: row.manifestVersion === 2 || row.declarationOwnerId != null,
        declarationOwnerId: row.declarationOwnerId ?? null,
        pageTargetServiceKey: pageOnlyTarget(row),
        pageEntryName: row.pageEntryName ?? undefined,
        ...(row.portalAsset && { portalAsset: true as const }),
        ...(row.commerceBindingStarted && { commerceBindingStarted: true as const }),
        gatewayRollbackAvailable: row.gatewayConfigPrevious != null,
        installStatus: row.installStatus,
        installFingerprint: row.installFingerprint ?? null,
        installedAt: row.installedAt ?? null,
        installFailedAt: row.installFailedAt ?? null,
        installError: row.installError ?? null,
    };
}

/**
 * 服务目录:唯一事实源,探测/菜单/Agent 工具/zone 路由四个消费者读同一份数据。
 * 存储在专表 op_sys_service_registry(见 entity 注释:与通用字典物理隔离,防误删)。
 * 校验在这里而不靠 form schema——URL 协议、字段联动这类规则 form 协议表达不了,
 * 而且这个接入面必须自己站得住,不能依赖"数据恰好是从受校验的入口进来的"。
 */
@Injectable()
export class ServiceRegistryService implements OnApplicationBootstrap {
    private readonly logger = new Logger(ServiceRegistryService.name);

    constructor(
        @InjectRepository(ServiceRegistryEntity)
        private readonly repo: Repository<ServiceRegistryEntity>,
        private readonly events: ServiceEventService,
    ) {}

    /**
     * `database-migration-mechanism` 变更止血层（Decision 7）：
     * `ensureBuiltinSubappsRegistered()` 内部的 `findOne()` 依赖
     * `op_sys_service_registry` 表已经存在。迁移机制落地前（或任何未来因
     * 疏漏未执行迁移的场景），全新空库下这张表不存在，`findOne()` 会直接
     * 抛出未捕获的数据库异常——此前这里没有 try/catch，异常会一路冒泡到
     * NestJS 的应用启动流程，导致整个应用（包括 HTTP 服务监听）都起不来，
     * 不是"某个接口报错"，是完全无法启动。
     *
     * 加这层 try/catch 不是"假装问题不存在"：正常情况下（迁移已执行）这里
     * 永远不会抛错，`ensureBuiltinSubappsRegistered()` 的幂等语义完全不变。
     * 这是最后一道防线，把"应用完全无法启动"这种最差的失败模式，降级成
     * "应用能启动但内置服务菜单暂时不出现，日志里有明确报错"——更容易
     * 排查、影响面更小，且不影响后续 60 秒节拍的 manifest 拉取重试。
     */
    async onApplicationBootstrap(): Promise<void> {
        try {
            await this.ensureBuiltinSubappsRegistered();
        } catch (error) {
            this.logger.error(
                "ensureBuiltinSubappsRegistered() 失败，很可能是数据库迁移尚未执行" +
                    "（op_sys_service_registry 表不存在）。应用将继续启动，但内置服务" +
                    "菜单在迁移执行前不会出现。请执行 `pnpm migration:run` 后重启服务。",
                error instanceof Error ? error.stack : error,
            );
        }
    }

    /**
     * 幂等:可安全重复调用。已存在/不存在两个分支必须由同一次遍历覆盖,
     * 不能只在"发现不存在"时才有判断逻辑存在(Requirement 7.1, 7.2)。
     *
     * - 已存在:跳过,不覆盖 manifest 与 install 相关的观测字段
     * - 不存在:插入初始记录，`entryType`/`menuTitle`/`menuIcon`/`permCode`/
     *   `permCodes`/`scope`/`gatewayTargets` 直接取 `builtinSubapps()` 声明的
     *   初始值（不再是空占位）——**这些值必须与该服务自己 manifest 里的自
     *   声明字段一致**（写代码时由内置服务与平台一起约定好，见
     *   `builtin-subapps.config.ts` 头注释），所以不存在"平台裁决字段被
     *   子应用自报值绕过"的风险：`scope`/`gatewayTargets` 本来就只能由这里
     *   或管理员手填两条路径写入，manifest 协议从来不读它们；`entryType`
     *   即使预填为 `"embed"`，首次 manifest 拉取时 `REVIEW_FIELDS` 的裁决
     *   diff 也会发现"当前值"与"声明值"一致（因为两者本就抄自同一份来源），
     *   不会产生待审批变更，不会绕过对**动态接入**（第三方/后续新增）服务
     *   仍然生效的审批流程——那些服务不在 `builtinSubapps()` 里，依然从
     *   `entryType:"none"` 起步。
     *
     *   这样修复了此前的一个真实缺口：内置服务在全新环境走完 setup 后，
     *   `scope`/`gatewayTargets` 永远不会被自动填充（manifest 协议不填这两个
     *   平台裁决字段），管理员必须手动登记一次才能让内置服务出现在
     *   `/api/system/services/entries`（动态菜单）里——这与"内置"的语义
     *   不符，详见 TASKS.md 2026-09-21 记录。
     *
     * `ServiceRegistryService`/`ServiceManifestService` 两个 provider 各自的
     * `OnApplicationBootstrap` 钩子被 Nest 用 `Promise.all()` 并发调用(不是
     * 依次调用),`ServiceManifestService.onApplicationBootstrap()` 又会显式
     * 再 `await` 一次这个方法(决策 7,为了不依赖触发顺序)——这意味着同一批
     * `builtinSubapps()` 存在被两次几乎同时调用的窗口,`findOne()` 判断存在性
     * 之后、`save()` 落库之前的间隙不是原子的,两次调用都可能读到"不存在"。
     * 不加行级锁:`key` 列本身有唯一索引兜底,插入撞上唯一约束时按"对方已经
     * 完成了这次登记"处理,直接吞掉,不当成真正的失败——这与决策 3 里
     * "60 秒节拍内同一服务被并发触发两次"的错误处理策略是同一类取舍。
     */
    async ensureBuiltinSubappsRegistered(): Promise<void> {
        for (const cfg of builtinSubapps()) {
            const existing = await this.repo.findOne({ where: { key: cfg.key } });
            if (existing) continue; // 跳过分支:不覆盖已有观测状态
            try {
                await this.repo.save(
                    this.repo.create({
                        key: cfg.key,
                        name: cfg.key, // 占位,同 Discovery_Anchor,首次 manifest 拉取后覆盖
                        baseUrl: cfg.baseUrl,
                        enabled: true,
                        entryType: "embed",
                        scope: cfg.scope,
                        menuTitle: cfg.menuTitle,
                        menuIcon: cfg.menuIcon,
                        permCode: cfg.permCode,
                        permCodes: cfg.permCodes,
                        gatewayTargets: cfg.gatewayTargets,
                        trustLevel: "first-party",
                        grants: DEFAULT_GRANTS_BY_TRUST_LEVEL["first-party"],
                    }),
                );
            } catch {
                continue; // 唯一索引冲突 = 并发的另一次调用已经插入过,视为已登记
            }
            await this.emitSafe(
                "service.registered",
                cfg.key,
                { name: cfg.key, baseUrl: cfg.baseUrl } as ServiceEntry,
                "system:bootstrap",
            );
        }
    }

    /**
     * 完整目录(治理视角,ServiceOps 门后使用)。透出 Observed_Install_State
     * 五个新列(Requirement 5.4)——`list()` 的消费方只有 ServiceOps 门后的
     * 治理接口,本身就应该看到全部治理相关字段,不需要额外开一个方法。
     */
    async list(): Promise<Array<ReturnType<typeof toGovernanceEntry>>> {
        return (await this.rows()).map(toGovernanceEntry);
    }

    /** 按服务 key 查询目录。认证等平台内核场景只需要这一行,避免每次拉取完整目录。 */
    async getByKey(key: string): Promise<({ key: string; sortOrder: number } & ServiceEntry) | null> {
        const row = await this.repo.findOne({ where: { key } });
        return row ? toEntry(row) : null;
    }

    /** 只返回 scope 是否存在。Gateway 用它区分「平台页面未命中」和「已登记 scope 被停用」。 */
    async hasGatewayScope(scope: string, plane?: "page" | "publicApi" | "admin" | "internal"): Promise<boolean> {
        const owner = await this.repo.findOne({ where: { scope } });
        if (!owner) return false;
        if (plane === "page") {
            if (owner.entryType === "zone" && owner.portalVisibility === "mapped-only") return false;
            const targetKey = owner.gatewayTargets?.page?.serviceKey;
            if (targetKey && targetKey !== owner.key) {
                const target = await this.repo.findOne({ where: { key: targetKey } });
                if (target?.entryType === "zone" && target.portalVisibility === "mapped-only") return false;
            }
        }
        return true;
    }

    /** Gateway 使用的 scope 解析。返回 null 表示不是 Gateway 路由或没有可用 target。 */
    async resolveGatewayTarget(
        scope: string,
        plane: "page" | "publicApi" | "admin" | "internal",
        manager?: EntityManager,
    ): Promise<{
        scope: string;
        plane: string;
        serviceKey: string;
        baseUrl: string;
        basePath: string;
        entryType: "none" | "embed" | "zone";
    } | null> {
        const repository = manager?.getRepository(ServiceRegistryEntity) ?? this.repo;
        const owner = await repository.findOne({ where: { scope } });
        if (!owner || owner.enabled === false || !owner.scope || isCommerceInstancePage(owner)) return null;
        const configured = owner.gatewayTargets?.[plane];
        if (!configured && (owner.declarationOwnerId != null || owner.manifestVersion === 2)) return null;
        const target = configured?.serviceKey
            ? await repository.findOne({ where: { key: configured.serviceKey } })
            : owner;
        if (!target || target.enabled === false) return null;
        if (plane === "page" && (
            (owner.entryType === "zone" && owner.portalVisibility === "mapped-only") ||
            (target.entryType === "zone" && target.portalVisibility === "mapped-only")
        )) {
            return null;
        }
        return {
            scope,
            plane,
            serviceKey: target.key,
            baseUrl: target.baseUrl,
            basePath: normalizeLocalPath(configured?.basePath || ""),
            entryType: target.entryType,
        };
    }

    async approvedAdminEsmApp(entry: ServiceRegistryEntity, target: { serviceKey: string; baseUrl: string }) {
        if (entry.adminEsmApp?.codeTrust !== "first-party" || !entry.enabled || entry.entryType !== "embed" || entry.baseUrl !== target.baseUrl) return null;
        const service = await this.getRawByKey(target.serviceKey);
        if (!service || service.id !== entry.declarationOwnerId || service.baseUrl !== entry.baseUrl) return null;
        const source = await applicationDeclarationWithProof(this.repo.manager, service.id);
        if (!source || source.deploymentAttempt !== entry.adminEsmApp.deploymentId ||
            source.activeDeploymentAttempt !== source.deploymentAttempt ||
            source.activeDeclaration?.appKey !== entry.adminEsmApp.appId) return null;
        const evidence = await applicationRuntimeEvidence(this.repo.manager, service, source, false, true, true);
        return evidence.verified ? entry.adminEsmApp : null;
    }

    /**
     * 返回原始实体(区别于 getByKey() 的 toEntry() 转换后形状),供
     * reconciler.reconcileOne() 读取 installStatus/installFingerprint 等
     * 新列——这些字段是平台内部治理状态,toEntry() 不透出(与决策一致)。
     */
    async getRawByKey(key: string, manager?: EntityManager): Promise<ServiceRegistryEntity | null> {
        return (manager?.getRepository(ServiceRegistryEntity) ?? this.repo).findOne({ where: { key } });
    }

    /**
     * Discovery_Anchor 最小接入:只要求 key+baseUrl(Requirement 5.1)。
     * 内部构造最小 ServiceEntry 调用现有 upsert()——复用不是绕开:upsert()
     * 内部的 KEY_RE 校验、内置 key 拦截(决策 5)、审计事件对
     * Discovery_Anchor 同样适用,只是免除了"必须先填 name"这一层。
     *
     * name: key 是刻意的占位选择:name 不在 SELF_DECLARED_FIELDS,不参与
     * fingerprint(),用 key 占位到第一次 manifest 拉取覆盖之间不影响任何
     * 判等逻辑(决策 6)。
     */
    async registerDiscoveryAnchor(key: string, baseUrl: string, by: string): Promise<ServiceRegistryEntity> {
        await this.upsertManual(
            key,
            {
                name: key,
                baseUrl,
                trustLevel: "third-party",
                grants: [],
                enabled: true,
            },
            by,
            { expectedRevision: 0 },
        );
        return (await this.repo.findOne({ where: { key } }))!;
    }

    /**
     * embed 入口条目,按 parentKey 聚合成树(登录即可读,前端据 permCode 过滤菜单;
     * 真正的门在子应用后端)。
     *
     * 返回的是**树**,不是平铺数组——按 key 找某一条时要递归,别只扫第一层。
     * `findEmbedNode()` 就是干这个的。
     *
     * 三条规则值得记住:
     * 1. 父节点可以不是 embed 条目(纯分组,点击只展开)。只要有可见子节点就会出现
     * 2. 父节点 disabled 时,子节点**提升到顶层**而不是一起消失。让一条 enabled 的
     *    记录静默不可达是更糟的失败——会以为服务坏了;要隐藏子项就各自 disable。
     *    同一条规则顺带兜住"parentKey 指向不存在的记录"(直接改库能造出这种数据)
     * 3. 顺序沿用 rows() 的 sortOrder/id,子节点在父节点内保持同样的相对顺序
     */
    async listEmbedEntries(): Promise<EmbedMenuNode[]> {
        const all = (await this.rows()).map(toEntry).filter((e) => e.enabled !== false);
        const visibleKeys = new Set(all.map((e) => e.key));
        const embeddable = all.filter((e) => e.entryType === "embed" && e.embedUrl);

        const toNode = (e: (typeof all)[number]): EmbedMenuNode => ({
            key: e.key,
            scope: e.scope,
            trustLevel: e.trustLevel,
            menuTitle: e.menuTitle || e.name,
            ...(e.menuTitleReference && { menuTitleReference: e.menuTitleReference }),
            menuIcon: e.menuIcon,
            permCode: e.permCode,
            permCodes: e.permCodes,
            embedUrl: e.embedUrl,
            ...(e.adminEsmApp && { renderMode: "esmapp" as const }),
        });

        // 谁被当作父引用了(且父自身可见)——纯分组节点靠这个被带进结果
        const parentKeys = new Set(
            embeddable.map((e) => e.parentKey).filter((k): k is string => !!k && visibleKeys.has(k)),
        );

        // 有父且父可见 = 归组;父不可见/不存在的一律按顶层处理(规则 2)
        const isGrouped = (e: (typeof all)[number]) => !!e.parentKey && visibleKeys.has(e.parentKey);

        const nodes = new Map<string, EmbedMenuNode>();
        const roots: EmbedMenuNode[] = [];
        for (const e of all) {
            const isEmbeddable = e.entryType === "embed" && !!e.embedUrl;
            if (!isEmbeddable && !parentKeys.has(e.key)) continue;
            if (isGrouped(e)) continue;
            const node = toNode(e);
            nodes.set(e.key, node);
            roots.push(node);
        }

        for (const e of embeddable) {
            if (!isGrouped(e)) continue;
            const parent = nodes.get(e.parentKey!);
            if (parent) (parent.children ??= []).push(toNode(e));
        }
        return roots;
    }

    /** 在 listEmbedEntries() 的树里按 key 找一条(含子节点)。 */
    static findEmbedNode(tree: EmbedMenuNode[], key: string): EmbedMenuNode | undefined {
        for (const node of tree) {
            if (node.key === key) return node;
            const hit = node.children && ServiceRegistryService.findEmbedNode(node.children, key);
            if (hit) return hit;
        }
        return undefined;
    }

    /** 工具提供方(AgentConsole 门,最小披露:只给工具发现需要的三个字段) */
    async listToolProviders(): Promise<Array<{ key: string; baseUrl: string; toolsPath: string }>> {
        return (await this.rows())
            .map(toEntry)
            .filter((e) => e.enabled !== false && e.toolsPath)
            .map(({ key, baseUrl, toolsPath }) => ({ key, baseUrl, toolsPath: toolsPath! }));
    }

    /** zone 路由表(主 zone 的分发与全局导航按 TTL 拉取;匿名接口消费,只出这四个字段,不出 target 地址) */
    async listZoneRoutes(): Promise<Array<{ key: string; pathPattern: string; explicitAssets?: true; portalAsset?: true; menuTitle: string | null; menuTitleReference?: TextReference; sortOrder: number | null }>> {
        return this.zoneRoutes(await this.rows());
    }

    private disabledZoneOwners(rows: ServiceRegistryEntity[]) {
        return new Set(rows.filter(row => !row.enabled).map(row => row.id));
    }

    private zoneRoutes(rows: ServiceRegistryEntity[], includeMapped = false) {
        const disabledOwners = this.disabledZoneOwners(rows);
        return rows
            .filter((row) => row.enabled !== false && !disabledOwners.has(row.declarationOwnerId ?? 0) && row.entryType === "zone" && row.pathPattern && (includeMapped || row.portalVisibility !== "mapped-only"))
            .map((row) => ({
                key: row.key,
                pathPattern: row.pathPattern!,
                ...(row.pageEntryName || row.portalAsset ? { explicitAssets: true as const } : {}),
                ...(row.portalAsset && { portalAsset: true as const }),
                menuTitle: row.menuTitle || (row.menuTitleReference ? row.name : null),
                ...(row.menuTitleReference && { menuTitleReference: row.menuTitleReference }),
                sortOrder: row.sortOrder ?? null,
            }));
    }

    async matchZonePage(pathname: string) {
        if (isInternalAppPath(pathname)) return null;
        const rows = await this.rows();
        const disabledOwners = this.disabledZoneOwners(rows);
        const entries = rows.filter(row => row.entryType === "zone" && row.pathPattern && row.portalVisibility !== "mapped-only")
            .map(row => ({ key: row.key, pathPattern: row.pathPattern!, enabled: row.enabled && !disabledOwners.has(row.declarationOwnerId ?? 0),
            ...(row.pageEntryName || row.portalAsset ? { explicitAssets: true as const } : {}),
        }));
        const active = entries.filter(entry => entry.enabled);
        const match = findBestRouteMatch(pathname, active);
        if (!match) return findBestRouteMatch(pathname, entries) ? "disabled" as const : null;
        const entry = await this.portalZone(match.key);
        return entry && this.resolvePortalZone(entry, pathname, match.viaAsset) || "disabled" as const;
    }

    /** One read per navigation, irrespective of the number of declared entries and upstream owners. */
    async portalDirectory(manager?: EntityManager) {
        const rows = await this.rows(manager);
        const byKey = new Map(rows.map(row => [row.key, row]));
        const byId = new Map(rows.map(row => [row.id, row]));
        const zones = new Map<string, ReturnType<ServiceRegistryService["zoneContract"]>>();
        for (const row of rows) {
            if (row.entryType !== "zone" || !row.enabled) continue;
            const target = byKey.get(row.gatewayTargets?.page?.serviceKey || row.key);
            const owner = row.declarationOwnerId ? byId.get(row.declarationOwnerId) : undefined;
            zones.set(row.key, this.zoneContract(row, target, owner));
        }
        // Logical targets are never used to dispatch requests on the primary host.
        const namedEntries = new Map(rows.flatMap(row => row.pageEntryName ? [[row.pageEntryName, row.key] as const] : []));
        const disabledOwners = this.disabledZoneOwners(rows);
        const disabledPrimaryEntries = rows.flatMap(row =>
            (row.enabled === false || disabledOwners.has(row.declarationOwnerId ?? 0)) && row.entryType === "zone" && row.pathPattern && row.portalVisibility !== "mapped-only"
                ? [{ key: row.key, pathPattern: row.pathPattern,
                    ...(row.pageEntryName || row.portalAsset ? { explicitAssets: true as const } : {}) }] : []);
        const pageScopes = new Set(rows.flatMap(row => {
            if (!row.scope || row.entryType === "zone" && row.portalVisibility === "mapped-only") return [];
            const page = row.gatewayTargets?.page;
            if (page && byKey.get(page.serviceKey)?.portalVisibility === "mapped-only") return [];
            return [row.scope];
        }));
        return { entries: this.zoneRoutes(rows), logicalEntries: this.zoneRoutes(rows, true), zones, byId,
            namedEntries, disabledPrimaryEntries, pageScopes };
    }

    async namedPageKey(pageEntryName: string, manager?: EntityManager): Promise<string | undefined> {
        const entry = await (manager?.getRepository(ServiceRegistryEntity) ?? this.repo)
            .findOne({ where: { pageEntryName, entryType: "zone" }, select: ["key"] });
        return entry?.key;
    }

    /** Read the approved contract and upstream together. Management and dispatch use the same view. */
    async portalZone(key: string, manager?: EntityManager, includeDisabled = false) {
        const row = await this.getRawByKey(key, manager);
        if (!row || !includeDisabled && !row.enabled || row.entryType !== "zone" || !row.pathPattern) return null;
        const keyOfTarget = row.gatewayTargets?.page?.serviceKey;
        const target = keyOfTarget && keyOfTarget !== row.key ? await this.getRawByKey(keyOfTarget, manager) : row;
        const owner = row.declarationOwnerId && row.declarationOwnerId !== target?.id
            ? await (manager?.getRepository(ServiceRegistryEntity) ?? this.repo).findOne(row.declarationOwnerId) : undefined;
        return this.zoneContract(row, target, owner);
    }

    private zoneContract(row: ServiceRegistryEntity, target?: ServiceRegistryEntity | null, owner?: ServiceRegistryEntity) {
        const pattern = row.pathPattern && parseRoutePattern(row.pathPattern);
        if (!pattern || !target?.enabled || (row.declarationOwnerId && row.declarationOwnerId !== target.id && !owner?.enabled)) return null;
        const basePath = row.gatewayTargets?.page?.basePath ?? "";
        const contract = createHash("sha256").update(JSON.stringify([
            row.id, row.declarationOwnerId, row.pathPattern, row.scope, basePath,
            target.id, target.key, target.trustLevel,
            ...(row.portalAsset ? ["asset"] : []),
        ])).digest("hex");
        return { row, target, basePath, pattern, contract };
    }

    resolvePortalZone(entry: NonNullable<Awaited<ReturnType<ServiceRegistryService["portalZone"]>>>, pathname: string, companion = false) {
        const legacyCompanion = !entry.row.portalAsset && !entry.row.pageEntryName && entry.pattern.assetCompanion;
        const pattern = companion && legacyCompanion
            ? parseRoutePattern(legacyCompanion)
            : companion ? null : entry.pattern;
        if (!pattern || !matchRoutePattern(pattern, pathname)) return null;
        const head: string[] = [];
        for (const segment of entry.pattern.segments) {
            if (segment.kind !== "static") break;
            head.push(segment.value!);
        }
        const mountRoot = head.length ? "/" + head.join("/") : "";
        const rest = mountRoot && pathname.startsWith(mountRoot + "/") ? pathname.slice(mountRoot.length)
            : pathname === mountRoot ? "/" : pathname;
        return {
            key: entry.row.key,
            scope: entry.row.scope,
            contract: entry.contract,
            viaAsset: companion,
            entryType: entry.row.entryType,
            serviceKey: entry.target.key,
            baseUrl: entry.target.baseUrl,
            basePath: companion ? "" : entry.basePath,
            mountRoot: companion ? "" : mountRoot,
            rest: companion ? pathname : rest,
        };
    }

    async upsertManual(key: string, entry: ServiceEntry, by: string, baseline: ServiceConfigurationBaseline) {
        if (Object.hasOwn(entry, "adminEsmApp")) throw new BadRequestException("APPLICATION_ESMAPP_APPROVAL_REQUIRED");
        const { result, action } = await serviceRegistrationTransaction(this.repo.manager, async manager => {
            const current = await this.getRawByKey(key, manager);
            assertServiceBaseline(current, baseline);
            if (current?.manifestVersion === 2 || current?.declarationOwnerId != null)
                throw new ConflictException("APPLICATION_DECLARATION_MANAGED");
            const origin = rootOrigin(entry.baseUrl);
            const declaration = origin && await findDeclarationAtOrigin(manager, origin);
            if (declaration) {
                const owner = await manager.getRepository(ServiceRegistryEntity).findOne(declaration.serviceId);
                const page = { ...current, ...entry };
                if (owner?.key !== "order-service" || owner.trustLevel !== "first-party" || !declaration.activeFingerprint ||
                    !isCommerceInstanceWrite(key, current, page))
                    throw new ConflictException("APPLICATION_ORIGIN_ALREADY_REGISTERED");
            }
            const result = await this.upsert(key, entry, by, baseline, manager);
            const action = !current ? "service.registered" : result.configurationRevision !== current.configurationRevision ? "service.updated" : null;
            return { result, action };
        });
        if (action) await this.emitSafe(action, key, entry, by);
        return result;
    }

    async updateMenuTitle(key: string, reference: unknown, by: string, baseline: ServiceConfigurationBaseline) {
        const row = await this.repo.findOne({ where: { key } });
        if (!row) throw new NotFoundException("Service not found");
        assertServiceBaseline(row, baseline);
        if (isBuiltinCoreServiceKey(key) || row.entryType === "none")
            throw new BadRequestException("SERVICE_MENU_TITLE_UNAVAILABLE");
        if (reference !== null && !isPublicTextReference(reference, 100))
            throw new BadRequestException("INVALID_MENU_TITLE_REFERENCE");
        const menuTitleReference = reference as TextReference | null;
        if (!changesServiceConfiguration(row, { menuTitleReference }))
            return { key, configurationRevision: row.configurationRevision };
        const configurationRevision = row.configurationRevision + 1;
        const write = await this.repo.update({ id: row.id, key, configurationRevision: baseline.expectedRevision }, {
            menuTitleReference, configurationRevision,
        });
        if (write.affected !== 1) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
        await this.emitSafe("service.menu-title.updated", key, { configurationRevision }, by);
        return { key, configurationRevision };
    }

    async upsert(key: string, entry: ServiceEntry, by: string, baseline: ServiceConfigurationBaseline, manager?: EntityManager,
        pageApproval?: { name: string; internalRoot?: string } | { asset: true; internalRoot?: string },
    ): Promise<{ key: string; id: number; configurationRevision: number }> {
        const repo = manager?.getRepository(ServiceRegistryEntity) ?? this.repo;
        if (isBuiltinCoreServiceKey(key)) {
            throw new BadRequestException(`${key} 是平台内置核心服务，由配置声明管理，不支持通过接口修改/删除`);
        }
        if (!KEY_RE.test(key)) throw new BadRequestException("key 需为小写 slug(≤50字)");
        if (Object.prototype.hasOwnProperty.call(entry, "apiPathPrefixes")) {
            throw new BadRequestException("apiPathPrefixes 已废弃，请使用 scope + Gateway Plane target");
        }
        const namedApproval = pageApproval && "name" in pageApproval ? pageApproval : undefined;
        const portalAsset = pageApproval && "asset" in pageApproval;
        if (Object.hasOwn(entry, "pageEntryName") || Object.hasOwn(entry, "portalAsset") ||
            pageApproval && (!manager || entry.entryType !== "zone") ||
            namedApproval && !KEY_RE.test(namedApproval.name) ||
            pageApproval?.internalRoot && (entry.portalVisibility !== "mapped-only" ||
                !entry.pathPattern?.startsWith(pageApproval.internalRoot + "/") && entry.pathPattern !== pageApproval.internalRoot)) {
            throw new BadRequestException("APPLICATION_PAGE_APPROVAL_REQUIRED");
        }
        this.validate(entry);
        const existing = await repo.findOne({ where: { key } });
        assertServiceBaseline(existing, baseline);
        if (!manager && (existing?.manifestVersion === 2 || existing?.declarationOwnerId != null))
            throw new ConflictException("APPLICATION_DECLARATION_MANAGED");
        // entryType 省略时回退到 existing（见下方"六个字段"注释的完整说明）——
        // zone 前缀冲突检查必须用这个解析后的值，不能只看 entry.entryType：
        // 否则一次省略 entryType 的部分更新（现有行已经是 zone）会跳过这条
        // 冲突检查，DB 唯一索引仍会兜底拒绝，但报错会变成不友好的约束异常
        // 而不是这里明确的业务错误信息。
        const resolvedEntryType = entry.entryType !== undefined ? entry.entryType : existing?.entryType ?? "none";
        const resolvedPathPattern = entry.pathPattern !== undefined ? entry.pathPattern : existing?.pathPattern ?? null;
        const resolvedPortalVisibility: "primary" | "mapped-only" =
            resolvedEntryType === "zone"
                ? entry.portalVisibility ?? existing?.portalVisibility ?? "primary"
                : "primary";
        const pageEntryName = resolvedEntryType === "zone" ? namedApproval?.name ?? existing?.pageEntryName ?? null : null;
        if (pageEntryName) {
            const owner = await repo.findOne({ where: { pageEntryName } });
            if (owner && owner.key !== key) throw new ConflictException("APPLICATION_PAGE_NAME_IN_USE");
        }
        // pattern 全域唯一:两个 zone 抢同一命名空间,路由只会命中一个,另一个静默失效。
        // 应用层先查是为了报出占用者;DB 唯一索引兜底并发窗口。同形状(参数仅按位置计)
        // 也是同一请求集合,同样拒绝——/a/:x 与 /a/:y 不能各挂一个 target。
        if (resolvedEntryType === "zone" && resolvedPathPattern) {
            const reservedRoot = isReservedRootedPattern(resolvedPathPattern);
            if (reservedRoot && (reservedRoot !== INTERNAL_APP_ROOT || !pageApproval?.internalRoot)) {
                throw new BadRequestException(`pathPattern ${resolvedPathPattern} 以壳保留路由 ${reservedRoot} 为根,注册被拒绝`);
            }
            if (resolvedPortalVisibility !== "mapped-only") {
                const rendererAssetRoot = isPrimaryRendererAssetRootedPattern(resolvedPathPattern);
                if (rendererAssetRoot) {
                    throw new BadRequestException(
                        `pathPattern ${resolvedPathPattern} 以主域渲染器保留资源 ${rendererAssetRoot} 为根，主域注册被拒绝；映射域显式资源请使用 portalVisibility: "mapped-only"`,
                    );
                }
            }
            const clash = await repo.findOne({ where: { pathPattern: resolvedPathPattern } });
            if (clash && clash.key !== key) {
                throw new BadRequestException(`pathPattern ${resolvedPathPattern} 已被 ${clash.key} 占用`);
            }
            const parsed = parseRoutePattern(resolvedPathPattern);
            if (parsed) {
                for (const row of await repo.find()) {
                    if (row.key === key || row.entryType !== "zone" || !row.pathPattern) continue;
                    const other = parseRoutePattern(row.pathPattern);
                    if (other && other.shape === parsed.shape && other.raw !== parsed.raw) {
                        throw new BadRequestException(`pathPattern ${resolvedPathPattern} 与 ${row.key} 的 ${row.pathPattern} 同形(参数仅按位置计),只会有一个生效`);
                    }
                }
            }
        }
        // 空串/纯空白按"顶层"处理。后台表单用空串表达"不归组",而 `?? null` 只挡
        // null/undefined——不归一的话会往 parent_key 里存一个空字符串:非 NULL,
        // 却又指不到任何记录,查询和排障时都得多绕一圈
        const parentKey = entry.parentKey?.trim() || null;
        await this.assertGroupingValid(key, parentKey ?? undefined);
        const trustLevel = entry.trustLevel ?? existing?.trustLevel ?? DEFAULT_TRUST_LEVEL;
        const scope = entry.scope !== undefined ? entry.scope?.trim() || null : existing?.scope ?? null;
        if (scope) {
            const scopeOwner = await repo.findOne({ where: { scope } });
            if (scopeOwner && scopeOwner.key !== key) {
                throw new BadRequestException(`scope ${scope} 已被 ${scopeOwner.key} 占用`);
            }
        }
        const gatewayTargets =
            entry.gatewayTargets !== undefined ? entry.gatewayTargets : existing?.gatewayTargets ?? null;
        await this.assertGatewayTargets(gatewayTargets, key);
        const gatewayConfigChanged =
            !existing ||
            existing.scope !== scope ||
            JSON.stringify(existing.gatewayTargets ?? null) !== JSON.stringify(gatewayTargets ?? null);
        const gatewayConfigVersion = existing
            ? (existing.gatewayConfigVersion || 1) + (gatewayConfigChanged ? 1 : 0)
            : 1;
        const gatewayConfigRevision = gatewayConfigChanged
            ? gatewayConfigFingerprint(scope, gatewayTargets, gatewayConfigVersion)
            : existing?.gatewayConfigRevision ?? gatewayConfigFingerprint(scope, gatewayTargets, gatewayConfigVersion);
        // Omitted entry metadata preserves the stored value; explicit null clears permissions.
        const entryType = resolvedEntryType;
        const suppliedPermCode = entry.permCode?.trim() || null;
        const permCodes =
            entry.permCodes !== undefined
                ? entry.permCodes
                : entry.permCode !== undefined
                ? suppliedPermCode
                    ? [suppliedPermCode]
                    : null
                : existing?.permCodes ?? null;
        const permCode =
            entry.permCode !== undefined
                ? suppliedPermCode
                : entry.permCodes !== undefined
                ? permCodes?.[0] ?? null
                : existing?.permCode ?? null;
        const embedUrl = entry.embedUrl !== undefined ? entry.embedUrl : existing?.embedUrl ?? null;
        const menuTitle = entry.menuTitle !== undefined ? entry.menuTitle : existing?.menuTitle ?? null;
        const menuTitleReference = entry.menuTitleReference !== undefined ? entry.menuTitleReference : existing?.menuTitleReference ?? null;
        if (menuTitleReference !== null && !isPublicTextReference(menuTitleReference, 100))
            throw new BadRequestException("INVALID_MENU_TITLE_REFERENCE");
        const menuIcon = entry.menuIcon !== undefined ? entry.menuIcon : existing?.menuIcon ?? null;
        const fields = {
            name: entry.name,
            scope,
            baseUrl: entry.baseUrl,
            healthPath: entry.healthPath ?? null,
            metricsPath: entry.metricsPath ?? null,
            toolsPath: entry.toolsPath ?? null,
            enabled: entry.enabled !== false,
            entryType,
            embedUrl,
            adminEsmApp: entryType === "embed" ? entry.adminEsmApp ?? null : null,
            menuTitle,
            menuTitleReference,
            menuIcon,
            permCode,
            permCodes,
            // 非 zone 条目 pattern 强制置空,否则残留值会一直占着唯一索引
            pathPattern: entryType === "zone" ? resolvedPathPattern! : null,
            portalVisibility: resolvedPortalVisibility,
            pageEntryName,
            portalAsset: Boolean(portalAsset),
            ...(entry.enabled !== false && existing?.commerceBindingStarted && { commerceBindingStarted: false }),
            gatewayTargets,
            gatewayConfigVersion,
            gatewayConfigRevision,
            gatewayConfigPrevious:
                existing && gatewayConfigChanged
                    ? {
                          scope: existing.scope ?? null,
                          gatewayTargets: existing.gatewayTargets ?? null,
                          version: existing.gatewayConfigVersion || 1,
                      }
                    : existing?.gatewayConfigPrevious ?? null,
            trustLevel,
            // 只有全新登记才落默认授权集。更新时不传 grants = 保持原样,
            // 否则改个 name 就会把管理员精心收窄过的授权悄悄重置回默认值
            grants: entry.grants ?? existing?.grants ?? defaultGrantsFor(trustLevel),
            parentKey,
        };
        if (existing && !changesServiceConfiguration(existing, fields)) return { key, id: existing.id, configurationRevision: existing.configurationRevision };
        const configurationRevision = existing ? existing.configurationRevision + 1 : 1;
        let id: number;
        if (existing) {
            let result;
            try {
                result = await repo.update({ id: existing.id, key, configurationRevision: baseline.expectedRevision }, { ...fields, configurationRevision });
            } catch (error) {
                if (["SQLITE_CONSTRAINT_UNIQUE", "ER_DUP_ENTRY", "23505"].includes(error?.driverError?.code || error?.code))
                    throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
                throw error;
            }
            if (result.affected !== 1) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
            id = existing.id;
        } else {
            try {
                const result = await repo.insert({ key, ...fields, configurationRevision });
                id = Number(result.identifiers[0].id);
            } catch (error) {
                if (["SQLITE_CONSTRAINT_UNIQUE", "ER_DUP_ENTRY", "23505"].includes(error?.driverError?.code || error?.code)) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
                throw error;
            }
        }
        // 审计走事件 outbox,发失败不影响登记本身
        if (!manager) await this.emitSafe(existing ? "service.updated" : "service.registered", key, entry, by);
        return { key, id, configurationRevision };
    }

    /** 只允许回到上一份平台配置；回滚本身也产生新版本，避免覆盖审计事实。 */
    async rollbackGatewayConfig(
        key: string,
        by: string,
        baseline: ServiceConfigurationBaseline,
    ): Promise<{ key: string; rolledBack: boolean; version: number }> {
        if (isBuiltinCoreServiceKey(key)) throw new BadRequestException("Builtin services are managed by deployment configuration");
        const existing = await this.repo.findOne({ where: { key } });
        if (!existing) throw new NotFoundException(`服务不存在: ${key}`);
        assertServiceBaseline(existing, baseline);
        const previous = existing.gatewayConfigPrevious;
        if (existing.manifestVersion === 2 || existing.declarationOwnerId != null)
            throw new ConflictException("APPLICATION_DECLARATION_MANAGED");
        if (!previous) return { key, rolledBack: false, version: existing.gatewayConfigVersion || 1 };
        if (previous.scope) {
            const owner = await this.repo.findOne({ where: { scope: previous.scope } });
            if (owner && owner.key !== key)
                throw new BadRequestException(`回滚 scope ${previous.scope} 已被 ${owner.key} 占用`);
        }
        await this.assertGatewayTargets(
            previous.gatewayTargets as Record<string, { serviceKey: string; basePath?: string }> | null,
            key,
        );
        const version = (existing.gatewayConfigVersion || 1) + 1;
        const current = {
            scope: existing.scope ?? null,
            gatewayTargets: existing.gatewayTargets ?? null,
            version: existing.gatewayConfigVersion || 1,
        };
        const result = await this.repo.update(
            { key, id: existing.id, configurationRevision: baseline.expectedRevision }, {
                scope: previous.scope ?? null,
                gatewayTargets: previous.gatewayTargets ?? null,
                gatewayConfigVersion: version,
                gatewayConfigRevision: gatewayConfigFingerprint(
                    previous.scope ?? null,
                    previous.gatewayTargets as any,
                    version,
                ),
                gatewayConfigPrevious: current,
                configurationRevision: existing.configurationRevision + 1,
            },
        );
        if (result.affected !== 1) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
        await this.emitSafe("service.gateway.rollback", key, { version, previous }, by);
        return { key, rolledBack: true, version };
    }

    async beginCommerceBindings(rows: readonly ServiceRegistryEntity[]): Promise<void> {
        if (!rows.length) return;
        await serviceRegistrationTransaction(this.repo.manager, async manager => {
            const repository = manager.getRepository(ServiceRegistryEntity);
            for (const row of [...rows].sort((a, b) => a.id - b.id)) {
                const result = await repository.update({
                    id: row.id, key: row.key, configurationRevision: row.configurationRevision, enabled: false,
                }, { commerceBindingStarted: true });
                if (result.affected !== 1) throw new ConflictException("COMMERCE_RESERVATION_CHANGED");
            }
        });
    }

    async remove(key: string, by: string, baseline: ServiceConfigurationBaseline): Promise<void> {
        if (isBuiltinCoreServiceKey(key)) {
            throw new BadRequestException(`${key} 是平台内置核心服务，由配置声明管理，不支持通过接口修改/删除`);
        }
        const existing = await this.repo.findOne({ where: { key } });
        if (!existing) throw new NotFoundException(`服务不存在: ${key}`);
        assertServiceBaseline(existing, baseline);
        if (existing.manifestVersion === 2 || existing.declarationOwnerId != null)
            throw new ConflictException("APPLICATION_DECLARATION_MANAGED");
        // 不做级联删除:那会在删一条父记录时静默带走几条子记录,误伤起来不可撤销。
        // 报出子节点的 key,让操作者自己决定是先解组还是先删子
        const children = await this.repo.find({ where: { parentKey: key } });
        if (children.length) {
            throw new BadRequestException(
                `该服务下还有子菜单(${children.map((c) => c.key).join(", ")}),请先移除它们的 parentKey 或先删除它们`,
            );
        }
        const reservation = existing.enabled === false &&
            (key.startsWith(COMMERCE_SHOP_RESERVATION_PREFIX) || key.startsWith(COMMERCE_CHECKOUT_RESERVATION_PREFIX));
        if (reservation && existing.commerceBindingStarted) throw new ConflictException("COMMERCE_BINDING_STARTED");
        const result = await this.repo.delete({
            key, id: existing.id, configurationRevision: baseline.expectedRevision,
            ...(reservation && { commerceBindingStarted: false }),
        });
        if (result.affected !== 1) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
        await this.emitSafe("service.removed", key, toEntry(existing), by);
    }

    /**
     * 父子关系校验。**只支持两层**,所以规则可以很简单:父必须是顶层记录。
     *
     * 这条规则同时把三种坏数据一起挡掉,不需要真去遍历链路找环:
     * - 自己指向自己
     * - A 的父是 B、B 的父是 A(因为 B 有 parentKey,就当不了父)
     * - 三层嵌套(同上)
     * 另外,自己已经有子节点时不能再认父——否则就成了三层
     */
    private async assertGroupingValid(key: string, parentKey: string | undefined): Promise<void> {
        if (!parentKey) return;
        if (!KEY_RE.test(parentKey)) throw new BadRequestException("parentKey 需为小写 slug(≤50字)");
        if (parentKey === key) throw new BadRequestException("parentKey 不能指向自己");

        const parent = await this.repo.findOne({ where: { key: parentKey } });
        if (!parent) throw new BadRequestException(`parentKey 指向的服务不存在: ${parentKey}`);
        if (parent.parentKey) {
            throw new BadRequestException(
                `${parentKey} 自己已归到 ${parent.parentKey} 之下,菜单只支持两层,不能再作为父节点`,
            );
        }

        const ownChildren = await this.repo.find({ where: { parentKey: key } });
        if (ownChildren.length) {
            throw new BadRequestException(
                `${key} 下已有子菜单(${ownChildren.map((c) => c.key).join(", ")}),它不能同时是别人的子节点`,
            );
        }
    }

    private validate(entry: ServiceEntry): void {
        if (!entry.name?.trim()) throw new BadRequestException("name 不能为空");
        this.assertUrl(entry.baseUrl, "baseUrl");
        if (entry.trustLevel !== undefined && !isServiceTrustLevel(entry.trustLevel)) {
            throw new BadRequestException("trustLevel 仅支持 first-party/second-party/third-party");
        }
        if (entry.scope !== undefined) {
            const scope = entry.scope.trim();
            if (scope && !isGatewayScope(scope)) {
                throw new BadRequestException(`scope ${scope} 不可用：需为未占用的单段小写业务域 slug`);
            }
        }
        if (entry.grants !== undefined) {
            if (!Array.isArray(entry.grants)) throw new BadRequestException("grants 需为数组");
            // 白名单校验:拼错的 grant code 会静默变成"永远不匹配",
            // 表现为接口莫名 403,排查时很难想到是配置里少了个字母
            const unknown = entry.grants.filter((g) => !GRANT_CODES.includes(g as never));
            if (unknown.length) {
                throw new BadRequestException(`未知的 grant: ${unknown.join(", ")}`);
            }
        }
        if (entry.entryType && !["none", "embed", "zone"].includes(entry.entryType)) {
            throw new BadRequestException("entryType 仅支持 none/embed/zone");
        }
        if (entry.portalVisibility !== undefined && !["primary", "mapped-only"].includes(entry.portalVisibility)) {
            throw new BadRequestException("portalVisibility 仅支持 primary/mapped-only");
        }
        if (entry.entryType === "embed") {
            // 有 scope 的 embed 地址由平台统一生成 /admin/{scope}/，不接受
            // 浏览器直连 target；未接入 Gateway 的遗留条目才允许保留显式 URL。
            if (!entry.embedUrl && !entry.scope)
                throw new BadRequestException("entryType=embed 时需先填写 scope 或 embedUrl");
            if (entry.embedUrl) this.assertUrl(entry.embedUrl, "embedUrl");
        }
        if (entry.entryType === "zone") {
            if (!entry.pathPattern) throw new BadRequestException("entryType=zone 时 pathPattern 必填");
            if (!parseRoutePattern(entry.pathPattern)) {
                throw new BadRequestException(
                    `pathPattern 需为 / 开头的命名空间 pattern(静态段 / :param / 结尾 *,≤${ROUTE_PATTERN_MAX_LENGTH} 字),如 /blog/* 或 /products/:id`,
                );
            }
        }
        for (const f of ["healthPath", "metricsPath", "toolsPath"] as const) {
            const v = entry[f];
            if (v && !v.startsWith("/")) throw new BadRequestException(`${f} 需为 / 开头的相对路径`);
        }
        if (entry.permCode && !validatePermissionCode(entry.permCode)) {
            throw new BadRequestException("permCode 需为具体三段权限码(namespace:resource:action)");
        }
        if (entry.permCodes !== undefined && entry.permCodes !== null) {
            if (!Array.isArray(entry.permCodes) || entry.permCodes.length === 0) {
                throw new BadRequestException("permCodes 需为至少包含一个具体权限码的数组");
            }
            const invalid = entry.permCodes.filter((code) => !validatePermissionCode(code));
            if (invalid.length) {
                throw new BadRequestException(`permCodes 包含非法权限码: ${invalid.join(", ")}`);
            }
        }
    }

    private async assertGatewayTargets(
        targets: Record<string, { serviceKey: string; basePath?: string }> | null,
        ownerKey: string,
    ): Promise<void> {
        if (!targets) return;
        for (const [plane, target] of Object.entries(targets)) {
            if (!GATEWAY_PLANES.has(plane)) throw new BadRequestException(`不支持的 Gateway Plane: ${plane}`);
            if (!target?.serviceKey || !KEY_RE.test(target.serviceKey)) {
                throw new BadRequestException(`gatewayTargets.${plane}.serviceKey 无效`);
            }
            if (
                target.basePath !== undefined &&
                target.basePath !== "" &&
                (!LOCAL_PATH_RE.test(target.basePath) || target.basePath.includes(".."))
            ) {
                throw new BadRequestException(`gatewayTargets.${plane}.basePath 需为相对路径`);
            }
            const targetRow =
                target.serviceKey === ownerKey ? true : await this.repo.findOne({ where: { key: target.serviceKey } });
            if (!targetRow)
                throw new BadRequestException(`gatewayTargets.${plane} 目标服务不存在: ${target.serviceKey}`);
        }
    }

    private assertUrl(raw: string | undefined, field: string): void {
        if (!raw) throw new BadRequestException(`${field} 不能为空`);
        let url: URL;
        try {
            url = new URL(raw);
        } catch {
            throw new BadRequestException(`${field} 不是合法 URL`);
        }
        // 只认 http(s):探测器会 fetch 它,file:/gopher: 之类是 SSRF 经典入口
        if (url.protocol !== "http:" && url.protocol !== "https:") {
            throw new BadRequestException(`${field} 仅允许 http/https`);
        }
        // 带用户信息段的 URL 没有正当用途,只会出现在钓鱼/绕过场景里
        if (url.username || url.password) {
            throw new BadRequestException(`${field} 不允许携带用户信息段`);
        }
    }

    /**
     * 合并视图:数据库行 + Builtin_Core_Service 配置声明。6 个消费方法
     * (list/getByKey/listEmbedEntries/listToolProviders/listZoneRoutes/
     * listApiRoutes)全部走这一处,天然获得合并视图(design.md 决策 4)。
     *
     * 用 Map 按 key 后写覆盖先写:先填数据库行,再用配置声明的伪 entity
     * 覆盖同 key 项——配置声明始终优先(Requirement 6.2),数据库独有的
     * key 不受影响。最后按 sortOrder/id 在内存中重新排序输出。
     */
    private async rows(manager?: EntityManager): Promise<ServiceRegistryEntity[]> {
        const dbRows = await (manager?.getRepository(ServiceRegistryEntity) ?? this.repo).find({ order: { sortOrder: "ASC", id: "ASC" } });
        const merged = new Map<string, ServiceRegistryEntity>();
        for (const row of dbRows) merged.set(row.key, row);
        for (const cfg of builtinCoreServices()) merged.set(cfg.key, toBuiltinCoreServiceRow(cfg));
        return [...merged.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    }

    private async emitSafe(type: string, key: string, entry: any, by: string): Promise<void> {
        try {
            await this.events.emit("mosaic-core", type, { key, name: entry.name, baseUrl: entry.baseUrl }, by);
        } catch {
            /* 事件是旁路 */
        }
    }
}

function normalizeLocalPath(path: string): string {
    if (!path || path === "/") return "";
    return `/${path.replace(/^\/+|\/+$/g, "")}`;
}

function gatewayConfigFingerprint(
    scope: string | null,
    targets: Record<string, { serviceKey: string; basePath?: string }> | null,
    version: number,
): string {
    return createHash("sha256").update(JSON.stringify({ scope, targets, version }), "utf8").digest("hex");
}

function gatewayOrigin(): string {
    return (process.env.GATEWAY_PUBLIC_ORIGIN || process.env.MOSAIC_GATEWAY_URL || "http://localhost:8084").replace(
        /\/$/,
        "",
    );
}
