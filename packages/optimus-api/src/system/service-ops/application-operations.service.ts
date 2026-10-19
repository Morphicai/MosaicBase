import { Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { FederationApplicationEntity, FederationModuleEntity } from "../federation/federation.entity";
import { ServiceManifestService } from "./manifest/service-manifest.service";
import { ServiceProbeService } from "./service-probe.service";
import { ServiceRegistryService } from "./service-registry.service";
import { forEachServiceBounded } from "./service-check";

const GATEWAY_PLANES = ["page", "publicApi", "admin", "internal"] as const;
/** 一次诊断的总预算:到期后不再启动新服务的检查,在飞阶段由各自 3s 上限收尾 */
const DIAGNOSE_BUDGET_MS = 15_000;

/**
 * 按业务应用的运维只读聚合(design.md 决策 2)。
 *
 * 关系只来自显式配置:FederationApplication.ownerServiceKey 是既有直接关系,
 * entryServiceKeys 是管理员登记的额外入口——不按 baseUrl 归并、不推断授权。
 * 这里只做读取投影,不写任何状态;每个维度各报各的事实:
 * 配置完整不代表健康,健康不代表 MF 已被真实消费者加载。
 * 没有任何客户端反馈通道,所以加载维度恒为 unobserved,不虚报"SDK 运行成功"。
 */
@Injectable()
export class ApplicationOperationsService {
    constructor(
        @InjectRepository(FederationApplicationEntity)
        private readonly applications: Repository<FederationApplicationEntity>,
        @InjectRepository(FederationModuleEntity)
        private readonly modules: Repository<FederationModuleEntity>,
        private readonly registry: ServiceRegistryService,
        private readonly probe: ServiceProbeService,
        private readonly manifests: ServiceManifestService,
    ) {}

    async operations(appId: string) {
        const app = await this.applications.findOne({ where: { appId } });
        if (!app) throw new NotFoundException(`应用不存在: ${appId}`);
        const owner = app.config.ownerServiceKey;
        const related = [...new Set([...(owner ? [owner] : []), ...(app.entryServiceKeys ?? [])])].sort();
        const entries = await this.registry.list();
        const byKey = new Map(entries.map((entry) => [entry.key, entry]));
        const health = new Map(this.probe.getStatus().map((status) => [status.key, status]));
        const manifestStatus = new Map((await this.manifests.listStatus()).map((status) => [status.key, status]));

        const services = [] as any[];
        for (const key of related) {
            const relation = key === owner ? "owner" : "entry";
            const row = byKey.get(key);
            if (!row) {
                // 关联指向了已删除的目录条目:显示为悬挂,不静默消失
                services.push({ key, relation, configuration: "missing" });
                continue;
            }
            const probeStatus = row.enabled === false ? undefined : health.get(key);
            const manifest = manifestStatus.get(key);
            const gateway = row.scope
                ? await Promise.all(
                      GATEWAY_PLANES.map(async (plane) => {
                          const target = await this.registry.resolveGatewayTarget(row.scope!, plane);
                          return {
                              plane,
                              configured: Boolean(target),
                              ...(target ? { targetServiceKey: target.serviceKey } : {}),
                          };
                      }),
                  )
                : [];
            services.push({
                key,
                relation,
                name: row.name,
                builtin: row.builtin,
                configuration: row.enabled === false ? "disabled" : row.baseUrl ? "ready" : "incomplete",
                configurationRevision: row.configurationRevision,
                serviceId: row.id,
                entryType: row.entryType,
                pathPrefix: row.pathPrefix ?? null,
                scope: row.scope ?? null,
                health: row.enabled === false
                    ? { state: "disabled" }
                    : probeStatus
                      ? {
                            state: probeStatus.ok ? "ok" : "failing",
                            checkedAt: probeStatus.checkedAt,
                            latencyMs: probeStatus.latencyMs,
                            ...(probeStatus.error ? { error: probeStatus.error } : {}),
                        }
                      : { state: "unobserved" },
                manifest: !manifest || !manifest.probed || (!manifest.fetchedAt && !manifest.error && !manifest.hasManifest && !manifest.pending)
                    ? { state: "unobserved" }
                    : {
                          state: manifest.pending
                              ? "pending"
                              : manifest.error
                                ? "failing"
                                : manifest.hasManifest
                                  ? "applied"
                                  : "none",
                          fetchedAt: manifest.fetchedAt,
                          ...(manifest.error ? { error: manifest.error } : {}),
                      },
                install: {
                    state: row.installStatus,
                    installedAt: row.installedAt,
                    ...(row.installError ? { error: row.installError } : {}),
                },
                gateway,
                // 没有真实消费者反馈通道;健康成功不等于 SDK/MF 已被加载
                loading: "unobserved",
            });
        }

        const mf = async (selection: { shell: string; bindings: Record<string, string> } | null) => {
            if (!selection) return null;
            const keys = [...new Set([selection.shell, ...Object.values(selection.bindings)])].sort();
            const rows = keys.length ? await this.modules.findByIds(keys) : [];
            const found = new Map(rows.map((row) => [row.key, row]));
            return {
                shell: selection.shell,
                bindings: selection.bindings,
                modules: keys.map((key) => {
                    const module = found.get(key);
                    return module
                        ? { key, enabled: module.enabled, target: module.target, rowRevision: module.rowRevision }
                        : { key, missing: true };
                }),
                loading: "unobserved",
            };
        };

        return {
            appId: app.appId,
            name: app.config.name,
            enabled: app.config.enabled,
            rowRevision: app.rowRevision,
            ownerServiceKey: owner,
            entryServiceKeys: related,
            checkedAt: new Date().toISOString(),
            services,
            mf: {
                browser: await mf(app.config.browser),
                node: await mf(app.config.node),
            },
        };
    }

    /**
     * 主动诊断(design.md 决策 2 / spec「诊断有界且不执行远程业务」)。
     *
     * 只检查显式关联且已登记的服务目录条目——目标地址全部来自目录行,
     * 不接受任何调用方传入的 URL;阶段只有既有有界检查两种:
     * health(探测同实现的 3s GET)和 manifest(既有拉取器,同样 3s)。
     * 不在 Core 执行远程 MF、不触发业务写接口。并发 3、总预算 15s,
     * 到期后未开始的条目标记 skipped 而不是无限排队;结果只返回给本次
     * 调用方,不回写面板,迟到轮次不会因此覆盖更新状态。
     */
    async diagnose(appId: string) {
        const app = await this.applications.findOne({ where: { appId } });
        if (!app) throw new NotFoundException(`应用不存在: ${appId}`);
        const owner = app.config.ownerServiceKey;
        const related = [...new Set([...(owner ? [owner] : []), ...(app.entryServiceKeys ?? [])])].sort();
        const byKey = new Map((await this.registry.list()).map((entry) => [entry.key, entry]));

        const budget = new AbortController();
        const budgetTimer = setTimeout(() => budget.abort(), DIAGNOSE_BUDGET_MS);
        const startedAt = new Date().toISOString();
        const services: any[] = [];
        try {
            await forEachServiceBounded(
                related,
                async (key) => {
                    const relation = key === owner ? "owner" : "entry";
                    const row = byKey.get(key);
                    if (!row) {
                        services.push({ key, relation, configuration: "missing" });
                        return;
                    }
                    if (budget.signal.aborted) {
                        services.push({ key, relation, state: "skipped", reason: "diagnose_budget_exhausted" });
                        return;
                    }
                    if (row.enabled === false || !row.baseUrl) {
                        services.push({
                            key,
                            relation,
                            state: "skipped",
                            reason: row.enabled === false ? "disabled" : "incomplete",
                        });
                        return;
                    }
                    const health = await this.probe.checkNow(key, row);
                    const raw = await this.registry.getRawByKey(key);
                    const manifest = raw
                        ? await this.manifests.fetchOne(raw, { signal: budget.signal })
                        : { kind: "failed" as const, error: "服务条目在检查期间被删除" };
                    services.push({
                        key,
                        relation,
                        checkedAt: new Date().toISOString(),
                        stages: {
                            health: {
                                state: health.ok ? "ok" : "failing",
                                latencyMs: health.latencyMs,
                                ...(health.error ? { error: health.error } : {}),
                                ...(health.ok ? {} : { next: "检查服务进程、baseUrl 与 healthPath 是否可达" }),
                            },
                            manifest: {
                                state:
                                    manifest.kind === "applied" || manifest.kind === "unchanged"
                                        ? "ok"
                                        : manifest.kind === "rejected"
                                          ? "rejected"
                                          : "failing",
                                ...("reason" in manifest ? { reason: manifest.reason } : {}),
                                ...("error" in manifest ? { error: manifest.error } : {}),
                                ...(manifest.kind === "rejected"
                                    ? { next: "在 manifest 审批中处理待裁决变更" }
                                    : manifest.kind === "failed"
                                      ? { next: "检查 manifest 端点可达性与声明格式" }
                                      : {}),
                            },
                        },
                    });
                },
                budget.signal,
            );
        } finally {
            clearTimeout(budgetTimer);
        }
        return { appId, startedAt, budgetMs: DIAGNOSE_BUDGET_MS, services };
    }

    /**
     * 单条目影响预览(design.md 决策 3):静态投影,标注检查时间,
     * 不是运行依赖图。只列直接引用——显式关联它的应用(owner/entry)
     * 与 gatewayTargets 指向它的服务;不按 baseUrl 推断、不传递闭包。
     * 返回的 configurationRevision/serviceId 供确认操作做 CAS 基线:
     * 预览后目标配置被改,提交按 409 拒绝并要求重新查看。
     */
    async serviceImpact(key: string) {
        const row = (await this.registry.list()).find((entry) => entry.key === key);
        if (!row) throw new NotFoundException(`服务不存在: ${key}`);
        const applications = (await this.applications.find({ order: { appId: "ASC" } }))
            .filter((app) => app.config.ownerServiceKey === key || (app.entryServiceKeys ?? []).includes(key))
            .map((app) => ({
                appId: app.appId,
                name: app.config.name,
                enabled: app.config.enabled,
                relation: app.config.ownerServiceKey === key ? "owner" : "entry",
            }));
        const gatewayReferences = (await this.registry.list())
            .map((entry) => {
                const planes = Object.entries(entry.gatewayTargets ?? {})
                    .filter(([, target]) => target?.serviceKey === key)
                    .map(([plane]) => plane)
                    .sort();
                return planes.length ? { key: entry.key, name: entry.name, planes } : null;
            })
            .filter(Boolean);
        return {
            service: {
                key: row.key,
                name: row.name,
                enabled: row.enabled,
                serviceId: row.id,
                configurationRevision: row.configurationRevision,
                builtin: row.builtin,
            },
            referencedBy: { applications, gatewayReferences },
            checkedAt: new Date().toISOString(),
        };
    }
}
