import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { ServiceEntry, ServiceRegistryService } from "./service-registry.service";
import { builtinCoreServices } from './builtin-services.config';
import { forEachServiceBounded, serviceCheck } from './service-check';

export interface ServiceStatus {
    key: string;
    name: string;
    baseUrl: string;
    ok: boolean;
    latencyMs: number | null;
    error?: string;
    metrics?: unknown;
    checkedAt: string;
}

const PROBE_INTERVAL_MS = 15_000;
const PROBE_TIMEOUT_MS = 3_000;

/**
 * 服务探测器:定时经服务目录拉清单(改完下一轮生效,不用重启),
 * 逐个拉 health 与 metrics-lite。
 * 状态只存内存——探测结果是易失的,重启后 15s 内自然重建,落库是浪费。
 * 方向是"基座主动探",不是服务心跳自注册:自注册需要服务身份凭据,那是
 * service token 的事,现在没有。
 */
@Injectable()
export class ServiceProbeService implements OnApplicationBootstrap {
    private readonly logger = new Logger(ServiceProbeService.name);
    private readonly statuses = new Map<string, ServiceStatus>();
    private generation = 0;
    private activeRounds = 0;

    constructor(private readonly registry: ServiceRegistryService) {}

    onApplicationBootstrap(): void {
        // 启动即探一轮,别让面板等第一个 interval
        void this.backgroundProbe().catch((e) => this.logger.warn(`首轮探测失败: ${e?.message ?? e}`));
    }

    @Interval(PROBE_INTERVAL_MS)
    async backgroundProbe():Promise<void> {
        if(this.activeRounds) return;
        await this.probeAll();
    }

    async probeAll(): Promise<void> {
        const generation=++this.generation;this.activeRounds++;
        try {
        const entries = await this.registry.list();
        const seen = new Set<string>();
        await forEachServiceBounded(entries,async (svc) => {
                // Declaration entries route to their owning service; only the owner has a runtime to probe.
                if (svc.declarationOwnerId != null || svc.pageTargetServiceKey || !svc.baseUrl || svc.enabled === false) return;
                seen.add(svc.key);
                const status=await this.probeOne(svc.key,svc);
                if(generation===this.generation)this.statuses.set(svc.key,status);
            });
        // 清单里删掉/停用的服务,状态也跟着消失,面板不留鬼影
        if(generation===this.generation)for (const key of this.statuses.keys()) {
            if (!seen.has(key)) this.statuses.delete(key);
        }
        } finally { this.activeRounds--; }
    }

    private async probeOne(key: string, svc: ServiceEntry, signal?: AbortSignal, includeMetrics = true): Promise<ServiceStatus> {
        const base: ServiceStatus = {
            key,
            name: svc.name || key,
            baseUrl: svc.baseUrl,
            ok: false,
            latencyMs: null,
            checkedAt: new Date().toISOString(),
        };
        const started = Date.now();
        // 有 scope 的服务必须经 Internal Plane；只有未接入 Gateway 的基础设施
        // 服务才允许探测器使用平台目录里的内部 baseUrl。
        const root = svc.scope
            ? `${gatewayOrigin()}/internal/${svc.scope}`
            : svc.baseUrl.replace(/\/$/, "");
        // Core's own health endpoint also requires internal authentication. Match
        // both its protected deployment key and address, never arbitrary registry data.
        const core = builtinCoreServices().find(service => service.key === 'mosaic-core');
        const selfProbe = key === core?.key && svc.baseUrl === core.baseUrl;
        const headers = svc.scope || selfProbe ? internalHeaders() : undefined;
        try {
            const res = await serviceCheck(`${root}${svc.healthPath || "/health"}`, {headers,timeoutMs:PROBE_TIMEOUT_MS,signal});
            base.latencyMs = Date.now() - started;
            base.ok = res.ok;
            if (!res.ok) base.error = `health HTTP ${res.status}`;
        } catch (e: any) {
            base.latencyMs = Date.now() - started;
            base.error = e?.name === "AbortError" ? `超时(${PROBE_TIMEOUT_MS}ms)` : String(e?.message ?? e);
            return base;
        }
        // metrics 是可选的锦上添花,拉不到不影响 ok 判定
        if (includeMetrics && svc.metricsPath && !signal?.aborted) {
            try {
                const res = await serviceCheck(`${root}${svc.metricsPath}`, {headers,timeoutMs:PROBE_TIMEOUT_MS,json:true,signal});
                if (res.ok) base.metrics = res.data;
            } catch { /* 静默:health 过了就算活着 */ }
        }
        return base;
    }

    getStatus(): ServiceStatus[] {
        return [...this.statuses.values()];
    }

    /**
     * 运维诊断的即时检查:与后台节拍同一 probeOne 实现(同寻址、同 3s 上限),
     * 但**不写回面板**——面板状态仍由 15s 节拍的代次保护唯一写入,
     * 诊断结果只返回给本次调用方,避免一次手动检查与在飞轮次互相覆盖。
     */
    async checkNow(key: string, svc: ServiceEntry, signal?: AbortSignal): Promise<ServiceStatus> {
        return this.probeOne(key, svc, signal, false);
    }
}

function gatewayOrigin(): string {
    return (process.env.GATEWAY_PUBLIC_ORIGIN || process.env.MOSAIC_GATEWAY_URL || "http://localhost:8084")
        .replace(/\/api\/?$/, "")
        .replace(/\/$/, "");
}

function internalHeaders(): Record<string, string> {
    const secret = process.env.MOSAIC_INTERNAL_CALL_SECRET;
    return secret ? { "X-Mosaic-Internal-Secret": secret } : {};
}
