import { Injectable, NotFoundException } from "@nestjs/common";
import { ServiceManifestService } from "./manifest/service-manifest.service";
import { ServiceProbeService } from "./service-probe.service";
import { ServiceRegistryService } from "./service-registry.service";
import { forEachServiceBounded } from "./service-check";
import { PortalDomainService } from "./portal-domain.service";

const GATEWAY_PLANES = ["page", "publicApi", "admin", "internal"] as const;
/** 一次诊断的总预算:到期后不再启动新服务的检查,在飞阶段由各自 3s 上限收尾 */
const DIAGNOSE_BUDGET_MS = 15_000;

/**
 * 按业务应用的运维只读聚合(design.md 决策 2)。
 *
 * 服务身份和 Gateway 目标是显式关系；不按 baseUrl 归并、不推断授权。
 * 这里只做读取投影,不写任何状态;每个维度各报各的事实:
 * 配置完整不代表健康,健康不代表 MF 已被真实消费者加载。
 * 没有任何客户端反馈通道,所以加载维度恒为 unobserved,不虚报"SDK 运行成功"。
 */
@Injectable()
export class ApplicationOperationsService {
    constructor(
        private readonly registry: ServiceRegistryService,
        private readonly probe: ServiceProbeService,
        private readonly manifests: ServiceManifestService,
        private readonly domains?: PortalDomainService,
    ) {}

    private async application(appId: string) {
        const entries = await this.registry.list();
        const app = entries.find(entry => entry.key === appId);
        if (!app) throw new NotFoundException(`应用不存在: ${appId}`);
        const related = entries.filter(entry => entry.key === app.key || app.id > 0 && entry.declarationOwnerId === app.id ||
            Object.values(entry.gatewayTargets ?? {}).some(target => target.serviceKey === app.key)).map(entry => entry.key).sort();
        return { app, related, entries };
    }

    async operations(appId: string) {
        const { app, related, entries } = await this.application(appId);
        const owner = app.key;
        const byKey = new Map(entries.map((entry) => [entry.key, entry]));
        const health = new Map(this.probe.getStatus().map((status) => [status.key, status]));
        const [manifestRows, directory] = await Promise.all([this.manifests.listStatus(), this.registry.portalDirectory()]);
        const manifestStatus = new Map(manifestRows.map(status => [status.key, status]));
        const mounts = await this.domains?.serviceMounts(new Set(related), directory) ?? [];
        const primaryKeys = new Set(directory.entries.map(entry => entry.key));

        const services = [] as any[];
        for (const key of related) {
            const relation = key === owner ? "owner" : "entry";
            const row = byKey.get(key);
            if (!row) {
                // 关联指向了已删除的目录条目:显示为悬挂,不静默消失
                services.push({ key, relation, configuration: "missing" });
                continue;
            }
            const probe = health.get(key);
            const probeStatus = row.enabled === false || row.pageTargetServiceKey || probe?.baseUrl !== row.baseUrl ? undefined : probe;
            const manifest = manifestStatus.get(key);
            const gateway = row.scope
                ? await Promise.all(
                      GATEWAY_PLANES.map(async (plane) => {
                          const target = await this.registry.resolveGatewayTarget(row.scope!, plane);
                          return {
                              plane,
                              routed: Boolean(target),
                              ...(target ? { targetServiceKey: target.serviceKey } : {}),
                          };
                      }),
                  )
                : [];
            const hasAdmin = row.entryType === "embed" && row.enabled !== false && row.embedUrl &&
                (!row.scope || gateway.some(route => route.plane === "admin" && route.routed));
            const savedEsmApp = Boolean(row.adminEsmApp);
            let adminMode: "esmapp" | "iframe" | null = hasAdmin ? "iframe" : null;
            if (hasAdmin && savedEsmApp && row.scope) {
                const [raw, target] = await Promise.all([this.registry.getRawByKey(key), this.registry.resolveGatewayTarget(row.scope, "admin")]);
                if (raw && target && await this.registry.approvedAdminEsmApp(raw, target)) adminMode = "esmapp";
            }
            services.push({
                key,
                relation,
                name: row.name,
                builtin: row.builtin,
                configuration: row.enabled === false ? "disabled" : row.baseUrl ? "ready" : "incomplete",
                configurationRevision: row.configurationRevision,
                serviceId: row.id,
                entryType: row.entryType,
                pathPattern: row.pathPattern ?? null,
                primaryRoute: primaryKeys.has(key) && Boolean(directory.zones.get(key)),
                pageEnabled: row.entryType === "zone" ? row.enabled !== false : undefined,
                pageEntryName: row.pageEntryName,
                portalAsset: row.portalAsset,
                portalVisibility: row.portalVisibility,
                adminMode,
                savedEsmApp,
                permCodes: row.permCodes ?? [],
                pageTargetServiceKey: row.pageTargetServiceKey,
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

        return {
            appId: app.key,
            name: app.name,
            enabled: app.enabled,
            rowRevision: app.configurationRevision,
            serviceId: app.id,
            mounts,
            ownerServiceKey: owner,
            entryServiceKeys: related,
            checkedAt: new Date().toISOString(),
            services,
            capabilities: { declared: null, loading: "unobserved" },
        };
    }

    /**
     * 主动诊断(design.md 决策 2 / spec「诊断有界且不执行远程业务」)。
     *
     * 只检查显式关联且已登记的服务目录条目——目标地址全部来自目录行,
     * 不接受任何调用方传入的 URL;阶段只有既有有界检查两种:
     * health(探测同实现的 3s GET)和 manifest(只读检查,同样 3s)。
     * 不在 Core 执行远程 MF、不触发业务写接口。并发 3、总预算 15s,
     * 到期后未开始的条目标记 skipped 而不是无限排队;结果只返回给本次
     * 调用方,不回写面板,迟到轮次不会因此覆盖更新状态。
     */
    async diagnose(appId: string) {
        const { app, related, entries } = await this.application(appId);
        const owner = app.key;
        const byKey = new Map(entries.map(entry => [entry.key, entry]));

        const budget = new AbortController();
        const budgetTimer = setTimeout(() => budget.abort(), DIAGNOSE_BUDGET_MS);
        const startedAt = new Date().toISOString();
        // Preallocate every relation so cancellation also reports entries that never started.
        const services: any[] = related.map(key => ({
            key,
            relation: key === owner ? "owner" : "entry",
            state: "skipped",
            reason: "diagnose_budget_exhausted",
        }));
        try {
            await forEachServiceBounded(
                related.map((key, index) => ({ key, index })),
                async ({ key, index }) => {
                    const relation = key === owner ? "owner" : "entry";
                    const row = byKey.get(key);
                    if (!row) {
                        services[index] = { key, relation, configuration: "missing" };
                        return;
                    }
                    if (budget.signal.aborted) return;
                    if (row.enabled === false || !row.baseUrl) {
                        services[index] = {
                            key,
                            relation,
                            state: "skipped",
                            reason: row.enabled === false ? "disabled" : "incomplete",
                        };
                        return;
                    }
                    if (row.pageTargetServiceKey) {
                        services[index] = { key, relation, state: "skipped", reason: "page_entry",
                            pageTargetServiceKey: row.pageTargetServiceKey };
                        return;
                    }
                    const raw = await this.registry.getRawByKey(key);
                    const sameConfiguration = async () => {
                        if (row.builtin) return true;
                        const current = await this.registry.getRawByKey(key);
                        return current?.id === row.id && current?.configurationRevision === row.configurationRevision;
                    };
                    const superseded = () => ({ key, relation, state: "superseded", reason: "configuration_changed", checkedAt: new Date().toISOString() });
                    if (!row.builtin && (!raw || raw.id !== row.id || raw.configurationRevision !== row.configurationRevision)) {
                        services[index] = superseded();
                        return;
                    }
                    const health = await this.probe.checkNow(key, row, budget.signal);
                    if (!await sameConfiguration()) {
                        services[index] = superseded();
                        return;
                    }
                    const manifest = budget.signal.aborted
                        ? { state: "skipped", code: "SERVICE_DIAGNOSE_TIMEOUT" }
                        : raw
                          ? await this.manifests.inspectOne(raw, budget.signal)
                          : { state: "skipped", code: "SERVICE_MANIFEST_NOT_APPLICABLE" };
                    if (!await sameConfiguration()) {
                        services[index] = superseded();
                        return;
                    }
                    services[index] = {
                        key,
                        relation,
                        serviceId: row.id,
                        configurationRevision: row.configurationRevision,
                        state: budget.signal.aborted ? "timed-out" : "checked",
                        checkedAt: new Date().toISOString(),
                        stages: {
                            health: {
                                state: budget.signal.aborted ? "timed-out" : health.ok ? "ok" : "failing",
                                latencyMs: health.latencyMs,
                                ...(health.error ? { error: health.error } : {}),
                                ...(health.ok ? {} : { next: "检查服务进程、baseUrl 与 healthPath 是否可达" }),
                            },
                            manifest: {
                                ...manifest,
                                ...(manifest.state === "ok" || manifest.state === "skipped"
                                    ? {}
                                    : { next: "检查 manifest 端点可达性与声明格式；诊断不会应用配置" }),
                            },
                        },
                    };
                },
                budget.signal,
            );
        } finally {
            clearTimeout(budgetTimer);
        }
        return { appId, rowRevision: app.configurationRevision, startedAt, finishedAt: new Date().toISOString(), budgetMs: DIAGNOSE_BUDGET_MS, services };
    }

    /**
     * 单条目影响预览(design.md 决策 3):静态投影,标注检查时间,
     * 不是运行依赖图。只列直接引用——显式关联它的应用(owner/entry)
     * 与 gatewayTargets 指向它的服务;不按 baseUrl 推断、不传递闭包。
     * 返回的 configurationRevision/serviceId 供确认操作做 CAS 基线:
     * 预览后目标配置被改,提交按 409 拒绝并要求重新查看。
     */
    async serviceImpact(key: string) {
        const entries = await this.registry.list();
        const row = entries.find(entry => entry.key === key);
        if (!row) throw new NotFoundException(`服务不存在: ${key}`);
        const owners = new Set(Object.values(row.gatewayTargets ?? {}).map(target => target.serviceKey));
        const applications = entries.filter(entry => entry.key === key || owners.has(entry.key)).map(entry => ({
            appId: entry.key, name: entry.name, enabled: entry.enabled, relation: entry.key === key ? "owner" : "entry",
        }));
        const owned = entries.filter(entry => row.id > 0 && entry.declarationOwnerId === row.id);
        const affected = new Set([key, ...owned.map(entry => entry.key)]);
        const directoryReferences = entries.filter(entry => !affected.has(entry.key) && entry.parentKey && affected.has(entry.parentKey))
            .map(entry => ({ key: entry.key, parentKey: entry.parentKey! }));
        const gatewayReferences = entries.filter(entry => !affected.has(entry.key))
            .map(entry => {
                const planes = Object.entries(entry.gatewayTargets ?? {})
                    .filter(([, target]) => target && affected.has(target.serviceKey)).map(([plane]) => plane).sort();
                return planes.length ? { key: entry.key, name: entry.name, planes } : null;
            }).filter(Boolean);
        return {
            service: {
                key: row.key,
                name: row.name,
                enabled: row.enabled,
                serviceId: row.id,
                configurationRevision: row.configurationRevision,
                builtin: row.builtin,
            },
            referencedBy: { applications, gatewayReferences, directoryReferences },
            ownedEntries: owned.map(entry => entry.key),
            mounts: await this.domains?.serviceMounts(affected) ?? [],
            checkedAt: new Date().toISOString(),
        };
    }
}
