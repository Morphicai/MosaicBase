import { BadRequestException, ConflictException, Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { InjectRepository } from "@nestjs/typeorm";
import { Brackets, In, IsNull, Not, Repository } from "typeorm";
import { isPrimaryRendererAssetRootedPattern, isReservedRootedPattern, parseRoutePattern, ROUTE_PATTERN_MAX_LENGTH } from "@mosaic-base/common";
import { ServiceRegistryEntity } from "../service-registry.entity";
import { ServiceManifestHistoryEntity } from "../service-manifest-history.entity";
import { ServiceInstallReconcilerService } from "../service-install-reconciler.service";
import { pageOnlyTarget, ServiceRegistryService } from "../service-registry.service";
import { assertServiceBaseline, changesServiceConfiguration, ServiceConfigurationBaseline } from "../service-configuration";
import { forEachServiceBounded, serviceCheck } from "../service-check";
import {
    fingerprint,
    parseManifest,
    validateOwnership,
    type ManifestPermissions,
    type ParsedManifest,
    type ParseResult,
} from "./manifest.parser";

/**
 * manifest 的固定路径。**约定优于配置**：子应用暴露这个路径就接入了，
 * 不必让管理员再手填一个 `manifestPath`——`tools_path` 那条链就是因为要人工填，
 * 至今只有一个服务配上。
 */
export const MANIFEST_PATH = "/.well-known/mosaic-manifest";

const FETCH_INTERVAL_MS = 60_000;
const FETCH_TIMEOUT_MS = 3_000;

/**
 * 哪些入口类型参与 manifest 拉取。
 *
 * **不拉 `entry_type = none`。** 那一档是平台自身的组成部分
 * （`mosaic-core` / `optimus-ui` / `mosaic-portal`）与无入口的内部服务。
 * 平台的权限目录**有意**放在 `platform-permissions` 包里（api 与 ui 都 import
 * 同一份，见该包顶部注释），走不到 manifest 这条路——所以 `mosaic-core`
 * 那个 `HTTP 404` 是**结构性的永久错误**，不是"还没实现"。
 *
 * 为什么不能留着不管：常红的信号等于死信号。`manifest_error` 长期躺着三四条，
 * 等某个真正该有声明的子应用坏掉时，没人会从噪声里认出来——和「一个动不动
 * 误报的检查很快会被 --no-verify 掉」是同一件事。
 *
 * **已知代价**：一个 `entry_type = none` 的纯 API 子服务（现在没有，将来可能有）
 * 即使暴露了合法 manifest 也不会被拉。真出现了就把它加进这个数组——
 * 那是一行改动，且会被下面的 `clearStaleFailures` 反向照顾到。
 */
// 不加 `as const`：TypeORM 0.2 的 `In()` 不接受 readonly 元组
const MANIFEST_ENTRY_TYPES: ServiceRegistryEntity["entryType"][] = ["embed", "zone"];

/**
 * `manifest` 列里实际存着的形状：`ParsedManifest.declared`。
 * 只声明这里用到的那一段——多写反而像在给列做类型担保，而列是 JSON，
 * 真正的担保在解析器的 `shapeOfPermissions`。
 */
interface DeclaredManifest {
    permissions?: Record<string, { purpose?: string; actions?: Record<string, unknown> }>;
}

type ReviewField = "entryType" | "pathPattern" | "permCode" | "permCodes" | "permissions";
type PendingField = { field: ReviewField; from: unknown; to: unknown; reason: string };

/** 一个服务的 manifest 状态，服务状态页消费 */
export interface ManifestStatus {
    key: string;
    name: string;
    enabled: boolean;
    /** 有 baseUrl 才会被拉。没有的话「拉不到」不是它的问题 */
    probed: boolean;
    source: string | null;
    hasManifest: boolean;
    manifestVersion: number | null;
    fingerprint: string | null;
    fetchedAt: Date | null;
    failedAt: Date | null;
    error: string | null;
    resources: { resource: string; purpose: string | null; actions: string[] }[];
    /** 声明了但被平台裁决忽略的字段 + 原因。空数组=没声明过这类字段 */
    ignoredFields: { field: string; reason: string }[];
    pending: boolean;
    pendingAt: Date | null;
    pendingFields: PendingField[];
}

/** 一次拉取的结果，供测试与状态展示消费 */
export type FetchOutcome =
    | { kind: "unchanged"; fingerprint: string }
    | { kind: "applied"; fingerprint: string; manifest: ParsedManifest }
    | { kind: "rejected"; reason: string }
    | { kind: "failed"; error: string };

const REVIEW_FIELDS: Array<{ field: ReviewField; reason: string }> = [
    { field: "entryType", reason: "入口形态变化会改变服务是否出现在管理端或 C 端" },
    { field: "pathPattern", reason: "页面命名空间 pattern 影响线上分流且必须全局唯一" },
    { field: "permCode", reason: "入口权限码变化可能改变既有角色的可达性" },
    { field: "permCodes", reason: "入口权限码集合变化可能改变既有角色的可达性" },
];

function sameValue(a: unknown, b: unknown): boolean {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function declaredValue(manifest: Record<string, unknown>, field: ReviewField): unknown {
    return (manifest as any)[field] ?? null;
}

function registryValue(row: ServiceRegistryEntity, field: ReviewField): unknown {
    return (row as any)[field] ?? null;
}

/**
 * 子应用 manifest 的拉取与落库。
 *
 * ## 为什么是拉取而不是推送
 *
 * **注册制**：登记谁能接入是管理员的动作，manifest 只描述「这个服务自称有什么
 * 能力」。推送模型里子应用主动往目录里塞记录，那跟注册制是冲突的。
 *
 * 还有一个决定性的事实：`POST /system/services` 要求 `platform:service:write`
 * ——管理员权限，**子应用根本没有身份能调它**。做推送要先造一整套子应用自注册
 * 身份，而拉取只需要它暴露一个只读端点（三方团队零凭据）。
 *
 * ## 为什么不折进 ServiceProbeService
 *
 * design 里写的是「探测顺带拉」，理由是成本。但那个类的注释明确写着
 * 「状态只存内存——探测结果是易失的，落库是浪费」，而 manifest 恰恰**必须**
 * 持久化（授权界面要读它，重启后 15s 重建不了）。塞进去会跟它自己的理由矛盾。
 * 独立一个 interval 同样廉价，两种数据的生命周期也就不会互相牵扯。
 *
 * ## 本类**不**改任何生效字段
 *
 * 只把 manifest 拉回来存进 `manifest` 列 + 留一条历史。把自声明字段真正应用到
 * `path_prefix` / `perm_code` / `api_path_prefixes` 等列上是**变更分档**的事
 * （组 7）：其中一部分必须先经管理员裁决——`pathPattern` 有唯一索引，
 * 声明 `/` 就能劫持全站 C 端分流，那不能是拉取的副作用。
 */
@Injectable()
export class ServiceManifestService implements OnApplicationBootstrap {
    private readonly logger = new Logger(ServiceManifestService.name);
    private fetching = false;
    private sequence = 0;
    private readonly generations = new Map<string,number>();
    private readonly observationWrites = new Map<string,Promise<boolean>>();

    constructor(
        @InjectRepository(ServiceRegistryEntity)
        private readonly repo: Repository<ServiceRegistryEntity>,
        @InjectRepository(ServiceManifestHistoryEntity)
        private readonly history: Repository<ServiceManifestHistoryEntity>,
        private readonly reconciler: ServiceInstallReconcilerService,
        private readonly registryService: ServiceRegistryService,
    ) {}

    /**
     * 先登记再拉取(决策 7):不依赖 Nest 触发多个 OnApplicationBootstrap
     * 实现的框架顺序——即便 ServiceRegistryService 的自动登记因为某种原因
     * 没有先跑完,这里显式 `await` 一次幂等的 `ensureBuiltinSubappsRegistered()`
     * 兜底,失败只 `logger.warn`,不阻断首轮 manifest 拉取。
     */
    async onApplicationBootstrap(): Promise<void> {
        await this.registryService
            .ensureBuiltinSubappsRegistered()
            .catch((e) => this.logger.warn(`Builtin_Subapp 自动登记失败: ${e?.message ?? e}`));
        void this.fetchAll().catch((e) => this.logger.warn(`首轮 manifest 拉取失败: ${e?.message ?? e}`));
    }

    @Interval(FETCH_INTERVAL_MS)
    async fetchAll(): Promise<void> {
        if(this.fetching)return;
        this.fetching=true;
        try {
        // 只拉**已登记且启用**的服务。未登记的即使暴露了合法 manifest 也不接入——
        // 这是注册制的直接推论，也是 `enabled=0` 下线一个服务应有的效果。
        //
        // 拉取范围（Requirement 3.1, 5.5）：entryType 命中既有范围 OR 从未成功
        // 拉取过 manifest——后一个 OR 分支让新登记的 Discovery_Anchor/Builtin_Subapp
        // （entryType 默认 "none"，直到首次拉取后经 REVIEW_FIELDS 裁决升级）也能被
        // 60 秒节拍捡到，不必等管理员先手动改 entryType。这条查询条件只影响
        // fetchAll() 的批量候选，实际拉取仍跳过只转发页面的入口。
        const rows = await this.repo
            .createQueryBuilder("r")
            .where("r.enabled = :enabled", { enabled: true })
            .andWhere(
                new Brackets((qb) =>
                    qb
                        .where("r.entryType IN (:...types)", { types: MANIFEST_ENTRY_TYPES })
                        .orWhere("r.manifestFetchedAt IS NULL"),
                ),
            )
            .andWhere("r.declarationOwnerId IS NULL AND (r.manifestVersion IS NULL OR r.manifestVersion <> :discoveryVersion)", { discoveryVersion: 2 })
            .getMany();
        await forEachServiceBounded(rows,async (row) => {
                if (!row.baseUrl || pageOnlyTarget(row)) return;
                try {
                    const outcome = await this.fetchOne(row);
                    // Requirement 3.1:不按 entryType 过滤——这里不判断 outcome.kind 是否
                    // 属于某个子集,只要 fetchOne 没有整体异常,就把(可能是刚拉到的、也可能是
                    // 本来就没变的)row 交给 reconciler 自己判断是否需要动作
                    if (outcome.kind === "applied" || outcome.kind === "unchanged") {
                        // applied 分支必须重新 findOne():fetchOne() 的 applied 分支只更新了
                        // 数据库行,没有回填传入的 row 对象本身,直接用旧 row(manifest 字段是
                        // 拉取前的旧值)交给 reconciler 会让 desiredFp 算出上一轮的指纹,永远慢
                        // 一拍。unchanged 分支不需要重新查——unchanged 定义就是"这次拉到的内容
                        // 与已经落库的内容指纹相同",旧 row 与最新库内容在 install 相关字段上
                        // 是等价的。
                        const fresh =
                            outcome.kind === "applied" ? await this.repo.findOne({ where: { key: row.key } }) : row;
                        if (fresh) await this.reconciler.reconcileOne(fresh);
                    }
                } catch (e: any) {
                    // 单个服务的异常不能掀翻整轮
                    this.logger.warn(`${row.key} manifest 拉取异常: ${e?.message ?? e}`);
                }
            });
        await this.clearStaleFailures();
        } finally {this.fetching=false;}
    }

    /**
     * 清掉**已经不在拉取范围内**的服务身上残留的失败态。
     *
     * 收窄范围本身不会让旧的 `manifest_error` 消失——那条错误会永久躺在那里，
     * 变成一条谁也不会再更新的僵尸记录。而收窄范围的**全部目的**就是消除
     * 长期常红的噪声，留着僵尸等于没收。
     *
     * 每轮仅清理失败观测。配置修订和声明历史仍供管理员追溯。
     */
    private async clearStaleFailures(): Promise<void> {
        const failed = await this.repo.find({ where: [
            { manifestError: Not(IsNull()) }, { manifestFailedAt: Not(IsNull()) },
        ] });
        await forEachServiceBounded(failed, async (row) => {
            if (!MANIFEST_ENTRY_TYPES.includes(row.entryType) || pageOnlyTarget(row))
                await this.updateObservation(row, { manifestFailedAt: null, manifestError: null });
        });
    }

    /**
     * 每个已登记服务的 manifest 状态，给服务状态页用。
     *
     * **与 health 分开取，不并进 `services/status`。** 两者是不同的东西：
     * 一个服务可以 `/health` 200 得很健康，同时 manifest 拿不到（well-known
     * 路径 404）——那说明「它活着但没自声明」，不是「它挂了」。合成一个 blob
     * 迟早有人把两者当一件事看。生命周期也不同：探测状态在内存、15s 一轮，
     * manifest 在库里、60s 一轮。
     *
     * `resources` 只回资源名与动作名，不回整份 manifest：面板要的是「声明了
     * 几个资源、都是什么」，整份 JSON 带着 `$comment` 有几千字。
     */
    async listStatus(): Promise<ManifestStatus[]> {
        const rows = await this.repo.find({ order: { key: "ASC" } });

        // 被忽略的平台裁决字段只在历史行里（`ignored` 是解析产物，不属于自声明
        // 内容，所以没进 `manifest` 列）。**必须展示**：没有展示，子应用作者会
        // 一直以为自己声明的 trustLevel / grants 生效了。
        //
        // 按当前指纹取，而不是取最新一行：最新那行可能是一次被拒的尝试
        // （指纹为空串），那份的 ignored 不描述现在生效的这份声明。
        const fps = rows.map((r) => r.manifestFingerprint).filter(Boolean);
        const ignoredByFp = new Map<string, Array<{ field: string; reason: string }>>();
        if (fps.length > 0) {
            const hist = await this.history.find({
                where: { fingerprint: In(fps) },
                order: { id: "ASC" },
            });
            // 同一指纹可以有多行（同内容、revision 改了也会各记一条），
            // 升序遍历让后写的覆盖，等价于取最新
            for (const h of hist) ignoredByFp.set(h.fingerprint, h.ignoredFields ?? []);
        }

        return rows.map((row) => {
            // 列里存的是 `parsed.declared`(自声明字段),不是整个 ParsedManifest——
            // version / ignored / revision 是解析产物,不属于子应用的声明内容。
            // 形状已在 `shapeOfPermissions` 落库前校验过,这里不再复校
            const isPageOnly = Boolean(pageOnlyTarget(row));
            const perms = isPageOnly ? null : (row.manifest as DeclaredManifest | null)?.permissions ?? null;
            return {
                key: row.key,
                id: row.id,
                configurationRevision: row.configurationRevision,
                name: row.name || row.key,
                // 拉取器只拉 enabled 且有 baseUrl 的。停用的服务留着上一次的 manifest
                // 不清，所以要让面板能区分「没声明」和「停用了所以不再拉」
                enabled: row.enabled !== false,
                probed: !isPageOnly && Boolean(row.baseUrl),
                source: !isPageOnly && row.baseUrl ? manifestSource(row) : null,
                hasManifest: !isPageOnly && Boolean(row.manifest),
                manifestVersion: isPageOnly ? null : row.manifestVersion ?? null,
                fingerprint: isPageOnly ? null : row.manifestFingerprint ?? null,
                fetchedAt: isPageOnly ? null : row.manifestFetchedAt ?? null,
                failedAt: isPageOnly ? null : row.manifestFailedAt ?? null,
                error: isPageOnly ? null : row.manifestError ?? null,
                ignoredFields: !isPageOnly && row.manifestFingerprint
                    ? (ignoredByFp.get(row.manifestFingerprint) ?? [])
                    : [],
                pending: !isPageOnly && Boolean(row.manifestPending),
                pendingFingerprint: isPageOnly ? null : row.manifestPendingFingerprint ?? null,
                pendingAt: isPageOnly ? null : row.manifestPendingAt ?? null,
                pendingFields: isPageOnly ? [] : (row.manifestPendingFields ?? []) as PendingField[],
                resources: perms
                    ? Object.entries(perms).map(([resource, entry]: [string, any]) => ({
                          resource: `${row.key}:${resource}`,
                          purpose: entry?.purpose ?? null,
                          actions: Object.keys(entry?.actions ?? {}),
                      }))
                    : [],
            };
        });
    }

    async approvePending(key: string, baseline: ServiceConfigurationBaseline & { expectedFingerprint: string }): Promise<{ key: string; approved: boolean }> {
        const row = await this.repo.findOne({ key });
        if (!row) throw new Error(`服务不存在: ${key}`);
        assertServiceBaseline(row, baseline);
        if (pageOnlyTarget(row)) throw new ConflictException("SERVICE_MANIFEST_NOT_APPLICABLE");
        this.assertPendingFingerprint(row, baseline.expectedFingerprint);
        const pending = row.manifestPending as Record<string, unknown> | null;
        if (!pending || !row.manifestPendingFingerprint) return { key, approved: false };

        const patch: Record<string, unknown> = {
            manifest: pending,
            manifestFingerprint: row.manifestPendingFingerprint,
            manifestPending: null,
            manifestPendingFingerprint: null,
            manifestPendingFields: null,
            manifestPendingAt: null,
        };
        for (const { field } of REVIEW_FIELDS) {
            if (pending[field] !== undefined) patch[field] = pending[field];
        }
        if (patch.pathPattern !== undefined && patch.pathPattern !== null) {
            if (typeof patch.pathPattern !== "string" || !parseRoutePattern(patch.pathPattern)) {
                throw new BadRequestException(
                    `pathPattern 需为 / 开头的命名空间 pattern(静态段 / :param / 结尾 *,≤${ROUTE_PATTERN_MAX_LENGTH} 字),如 /blog/* 或 /products/:id`,
                );
            }
            const reservedRoot = isReservedRootedPattern(patch.pathPattern);
            if (reservedRoot) {
                throw new BadRequestException(`pathPattern ${patch.pathPattern} 以壳保留路由 ${reservedRoot} 为根,注册被拒绝`);
            }
            if (row.portalVisibility !== "mapped-only") {
                const rendererAssetRoot = isPrimaryRendererAssetRootedPattern(patch.pathPattern);
                if (rendererAssetRoot) {
                    throw new BadRequestException(
                        `pathPattern ${patch.pathPattern} 以主域渲染器保留资源 ${rendererAssetRoot} 为根，主域注册被拒绝；映射域显式资源请使用 portalVisibility: "mapped-only"`,
                    );
                }
            }
        }
        if (patch.permCodes !== undefined && patch.permCode === undefined) {
            patch.permCode = Array.isArray(patch.permCodes) ? patch.permCodes[0] ?? null : null;
        } else if (patch.permCode !== undefined && patch.permCodes === undefined) {
            patch.permCodes = typeof patch.permCode === "string" && patch.permCode ? [patch.permCode] : null;
        }
        if (!await this.updateObservation(row, patch, { manifestPendingFingerprint: baseline.expectedFingerprint })) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
        await this.history.update(
            { serviceKey: key, fingerprint: row.manifestPendingFingerprint, applied: false },
            { applied: true, rejectReason: null },
        );
        return { key, approved: true };
    }

    async rejectPending(key: string, baseline: ServiceConfigurationBaseline & { expectedFingerprint: string }, reason = "管理员拒绝 manifest 变更"): Promise<{ key: string; rejected: boolean }> {
        const row = await this.repo.findOne({ key });
        if (!row) throw new Error(`服务不存在: ${key}`);
        assertServiceBaseline(row, baseline);
        if (pageOnlyTarget(row)) throw new ConflictException("SERVICE_MANIFEST_NOT_APPLICABLE");
        this.assertPendingFingerprint(row, baseline.expectedFingerprint);
        if (!row.manifestPendingFingerprint) return { key, rejected: false };
        const changed = await this.updateObservation(
            row,
            {
                manifestPending: null,
                manifestPendingFingerprint: null,
                manifestPendingFields: null,
                manifestPendingAt: null,
            }, { manifestPendingFingerprint: baseline.expectedFingerprint },
        );
        if (!changed) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
        await this.history.update(
            { serviceKey: key, fingerprint: row.manifestPendingFingerprint, applied: false },
            { rejectReason: reason },
        );
        return { key, rejected: true };
    }

    /** Read-only diagnostics never apply declarations or write observation/history rows. */
    async inspectOne(row: ServiceRegistryEntity, signal?: AbortSignal) {
        if (pageOnlyTarget(row)) return { state: "skipped", code: "SERVICE_MANIFEST_NOT_APPLICABLE" };
        const checkedAt = new Date().toISOString();
        try {
            const secret = row.scope ? process.env.MOSAIC_INTERNAL_CALL_SECRET : undefined;
            const response = await serviceCheck(manifestSource(row), {
                headers: secret ? { "X-Mosaic-Internal-Secret": secret } : undefined,
                timeoutMs: FETCH_TIMEOUT_MS,
                json: true,
                signal,
            });
            if (!response.ok) return { state: "failing", code: "SERVICE_MANIFEST_HTTP_" + response.status, checkedAt };
            const parsed = parseManifest(response.data);
            if (!parsed.ok) return { state: "rejected", code: "SERVICE_MANIFEST_INVALID", checkedAt };
            const manifest = (parsed as Extract<ParseResult, { ok: true }>).manifest;
            if (!validateOwnership(row.key, manifest.declared.permissions as ManifestPermissions, manifest.declared).ok)
                return { state: "rejected", code: "SERVICE_MANIFEST_OWNERSHIP_INVALID", checkedAt };
            return { state: "ok", fingerprint: fingerprint(manifest.declared), checkedAt };
        } catch (error) {
            return {
                state: "failing",
                code: signal?.aborted ? "SERVICE_DIAGNOSE_TIMEOUT" : error?.name === "AbortError" ? "SERVICE_MANIFEST_TIMEOUT" : "SERVICE_MANIFEST_UNAVAILABLE",
                checkedAt,
            };
        }
    }

    async fetchOne(row: ServiceRegistryEntity, options: {signal?:AbortSignal} = {}): Promise<FetchOutcome> {
        if (row.manifestVersion === 2) return { kind: "rejected", reason: "APPLICATION_DECLARATION_MANAGED" };
        if (pageOnlyTarget(row)) return { kind: "rejected", reason: "SERVICE_MANIFEST_NOT_APPLICABLE" };
        const generation=++this.sequence;this.generations.set(row.key,generation);
        try {
        // 字符串拼接而不是 new URL：baseUrl 可含路径前缀，new URL 的绝对路径会把它吃掉
        // （探测那边同样的坑，见 service-probe.service.ts）
        const source = manifestSource(row);

        let raw: unknown;
        try {
            const secret = row.scope ? process.env.MOSAIC_INTERNAL_CALL_SECRET : undefined;
            const res = await serviceCheck(source,{headers:secret ? { 'X-Mosaic-Internal-Secret': secret } : undefined,timeoutMs:FETCH_TIMEOUT_MS,json:true,signal:options.signal});
            if (!res.ok) return await this.recordFailure(row, `HTTP ${res.status}`,generation);
            raw = res.data;
        } catch (e: any) {
            const msg = e?.name === "AbortError" ? `超时(${FETCH_TIMEOUT_MS}ms)` : String(e?.message ?? e);
            return await this.recordFailure(row, msg,generation);
        }
        if(this.generations.get(row.key)!==generation || options.signal?.aborted)return {kind:"failed",error:"SERVICE_CHECK_SUPERSEDED"};

        // 本项目关了 strictNullChecks，可辨识联合不会按 `.ok` 窄化，所以显式取出
        // 失败分支（测试里用的是同一套 Extract<..., { ok: false }>）
        const parsed = parseManifest(raw);
        if (!parsed.ok) {
            const { reason } = parsed as Extract<ParseResult, { ok: false }>;
            return await this.reject(row, source, reason, {
                version: (raw as any)?.manifestVersion ?? null,
                revision: (raw as any)?.revision ?? null,
            },generation);
        }
        const good = parsed as Extract<ParseResult, { ok: true }>;

        const owned = validateOwnership(row.key, good.manifest.declared.permissions as ManifestPermissions, good.manifest.declared);
        if (!owned.ok) {
            const { reason } = owned as { ok: false; reason: string; offending: string[] };
            return await this.reject(row, source, reason, {
                version: good.manifest.version,
                revision: good.manifest.revision ?? null,
            },generation);
        }

        const incoming = good.manifest.declared as Record<string, unknown>;
        const fp = fingerprint(incoming);
        const pendingFields: PendingField[] = REVIEW_FIELDS
            .map(({ field, reason }) => ({
                field,
                reason,
                from: registryValue(row, field),
                to: declaredValue(incoming, field),
            }))
            .filter((change) => Object.prototype.hasOwnProperty.call(incoming, change.field))
            .filter((change) => !sameValue(change.from, change.to));
        const currentResources = Object.keys((row.manifest as any)?.permissions || {}).sort();
        const incomingResources = Object.keys((incoming as any)?.permissions || {}).sort();
        const addedResources = incomingResources.filter((r) => !currentResources.includes(r));
        const removedResources = currentResources.filter((r) => !incomingResources.includes(r));
        if (row.manifest && (addedResources.length || removedResources.length)) {
            pendingFields.push({
                field: "permissions",
                from: { added: [], removed: [] },
                to: { added: addedResources, removed: removedResources },
                reason: "权限资源范围发生变化，需要确认哪些角色应获得或失去该资源",
            });
        }
        const pending = pendingFields.length > 0;

        // 权限清单与展示性字段可以先生效；路由、入口形态、入口权限码必须等管理员裁决。
        // 这样新增资源可以及时进入授权界面，但不会让一次 manifest 拉取改变线上分流。
        const effective = { ...incoming };
        for (const change of pendingFields) {
            if (change.field === "permissions") continue; // 资源变化立即进入授权清单，只产生待处理提醒
            const previous = (row.manifest as Record<string, unknown> | null)?.[change.field];
            if (previous === undefined || previous === null || previous === "") delete effective[change.field];
            else effective[change.field] = previous;
        }
        const effectiveFp = fingerprint(effective);

        // 幂等：内容没变就什么都不做，**连历史记录也不留**。
        // 每分钟拉一次，留记录的话历史表一天多 1440 条，真正的变更会被埋掉。
        //
        // 判等只看指纹，**不看子应用自报的 revision**——验证依据不能交给被验证方：
        // 改了内容不改号是完全可能的，平台唯一能自己确认的就是内容本身。
        if (fp === row.manifestFingerprint || fp === row.manifestPendingFingerprint) {
            const changed = await this.updateObservation(
                row,
                { manifestFetchedAt: new Date(), manifestFailedAt: null, manifestError: null },
                {},generation,
            );
            if (!changed) return { kind: "failed", error: "SERVICE_CONFIGURATION_CHANGED" };
            return { kind: "unchanged", fingerprint: fp };
        }

        const changed = await this.updateObservation(
            row,
            {
                manifest: effective,
                manifestVersion: good.manifest.version,
                manifestFingerprint: effectiveFp,
                manifestFetchedAt: new Date(),
                manifestFailedAt: null,
                manifestError: null,
                manifestPending: pending ? incoming : null,
                manifestPendingFingerprint: pending ? fp : null,
                manifestPendingFields: pending ? pendingFields : null,
                manifestPendingAt: pending ? new Date() : null,
                ...(incoming.menuTitle !== undefined ? { menuTitle: String(incoming.menuTitle) } : {}),
                ...(incoming.menuIcon !== undefined ? { menuIcon: String(incoming.menuIcon) } : {}),
            },{},generation,
        );
        if (!changed) return { kind: "failed", error: "SERVICE_CONFIGURATION_CHANGED" };
        await this.history.insert({
            serviceKey: row.key,
            fingerprint: fp,
            manifestVersion: good.manifest.version,
            revision: good.manifest.revision ?? null,
            manifest: good.manifest.declared,
            source,
            applied: !pending,
            rejectReason: pending ? `待管理员裁决: ${pendingFields.map((f) => f.field).join(", ")}` : null,
            // 被忽略的平台裁决字段只能在这里让管理员看到——拉取模式没有回给子应用的
            // 响应通道，不展示的话作者会一直以为自己配生效了
            ignoredFields: good.manifest.ignored.length ? good.manifest.ignored : null,
        });
        return { kind: "applied", fingerprint: fp, manifest: good.manifest };
        } finally { if(this.generations.get(row.key)===generation)this.generations.delete(row.key); }
    }

    /**
     * 拉不到 / 解析不了：只记状态，**不动 `manifest`**。
     *
     * 「不生效」不等于「清空」：把已生效的 manifest 抹掉会让一次网络抖动变成一次
     * 服务能力下线。代价是可能拿一份旧 manifest 当现状——所以 `manifestFailedAt`
     * 与 `manifestError` 必须同时可见，让「它已经很久没更新过」是看得出来的。
     */
    private async recordFailure(row: ServiceRegistryEntity, error: string, generation:number): Promise<FetchOutcome> {
        await this.updateObservation(row, { manifestFailedAt: new Date(), manifestError: error },{},generation);
        return { kind: "failed", error };
    }

    /** 拿到了但不生效（版本不支持 / 命名空间越界）：留一条 applied=0 的历史，供管理员复核 */
    private async reject(
        row: ServiceRegistryEntity,
        source: string,
        reason: string,
        meta: { version: number | null; revision: string | null },
        generation:number,
    ): Promise<FetchOutcome> {
        if (!await this.updateObservation(row, { manifestFailedAt: new Date(), manifestError: reason },{},generation)) return {kind:"failed",error:"SERVICE_CONFIGURATION_CHANGED"};
        await this.history.insert({
            serviceKey: row.key,
            // 被拒的内容不进指纹判等，但历史行的指纹列非空——用空串表示「未参与判等」
            fingerprint: "",
            manifestVersion: meta.version,
            revision: meta.revision,
            manifest: null,
            source,
            applied: false,
            rejectReason: reason,
            ignoredFields: null,
        });
        return { kind: "rejected", reason };
    }

    private assertPendingFingerprint(row: ServiceRegistryEntity, expected: string): void {
        if (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected)) throw new BadRequestException("SERVICE_MANIFEST_BASELINE_REQUIRED");
        if (row.manifestPendingFingerprint !== expected) throw new ConflictException("SERVICE_MANIFEST_CHANGED");
    }

    private async updateObservation(row: ServiceRegistryEntity, patch: Record<string, unknown>, extra: Record<string, unknown> = {}, generation?:number): Promise<boolean> {
        const previous=this.observationWrites.get(row.key)||Promise.resolve(true);
        const write=previous.catch(()=>false).then(async()=>{
        if(generation!==undefined&&this.generations.get(row.key)!==generation)return false;
        const update = { ...patch, ...(changesServiceConfiguration(row, patch) ? {configurationRevision:row.configurationRevision+1} : {}) };
        const result = await this.repo.update({key:row.key,id:row.id,configurationRevision:row.configurationRevision,...extra},update as any);
        return result.affected === 1;
        });
        this.observationWrites.set(row.key,write);
        try {return await write;} finally {if(this.observationWrites.get(row.key)===write)this.observationWrites.delete(row.key);}
    }
}

function manifestSource(row: ServiceRegistryEntity): string {
    if (row.scope) {
        const gateway = (process.env.GATEWAY_PUBLIC_ORIGIN || process.env.MOSAIC_GATEWAY_URL || "http://localhost:8084")
            .replace(/\/api\/?$/, "")
            .replace(/\/$/, "");
        return `${gateway}/internal/${row.scope}${MANIFEST_PATH}`;
    }
    return `${row.baseUrl.replace(/\/$/, "")}${MANIFEST_PATH}`;
}
