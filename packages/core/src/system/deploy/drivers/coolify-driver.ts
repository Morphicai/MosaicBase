import {
    DeployHandle, DeployInput, DeploySourceType, DeploySupplierDriver, FailureSummary, HandshakeReport,
    StatusRead, SupplierCapabilities, SupplierDeploymentRead, SupplierTargetConfig,
} from "../contract/supplier-contract";
import { HttpTransport, SupplierHttpRequest, SupplierHttpResponse } from "./http-transport";
import { fetchTransport, supplierFetch } from "./http-transport";
import { createHash } from "node:crypto";
import { DEPLOYMENT_IDENTITY_ENV } from "../../service-ops/manifest/deployment-identity";
import { authorizedKeyBlob } from "../codesource/ssh-public-key";

/**
 * Coolify REST v1 Driver(方案选型首发,openspec deploy-supplier-contract)。
 *
 * 端点依据 Coolify 官方 API 文档(api-reference v1):teams/current 探活鉴权、
 * applications CRUD、deploy 触发、envs/storages 下发、logs 失败摘要、stop/remove。
 * 实例布局(project/server uuid)来自 Target 的 driverConfigJson,经
 * SupplierTargetConfig.config 传入;token 由密钥管理解析后经传输层注入。
 * 真实实例实测记录见 verification.md(一致性套件先对内存传输全量跑)。
 */

const COOLIFY_CAPABILITIES: SupplierCapabilities = {
    envInjection: true,
    healthCheck: true,
    rollback: true,
    failureSummary: true,
    persistentVolumes: true,
    gitDeployKey: true,
    prebuiltImage: true,
    managedCloud: false,
};

/** 供应商原始状态词 → 归一化(S3:停止/休眠 ≠ 失败)。 */
export function normalizeCoolifyStatus(raw: string | null | undefined): StatusRead["state"] {
    const s = (raw ?? "").toLowerCase();
    if (s.length === 0) return "unknown";
    if (s.includes("sleep")) return "sleeping";
    if (s.includes("exited") || s.includes("stopped") || s.includes("stopping")) return "stopped";
    if (s.includes("degraded") || s.includes("unhealthy")) return "unhealthy";
    if (s.includes("error") || s.includes("failed") || s.includes("crash")) return "failed";
    if (s.includes("unknown") || s.includes("starting")) return "unknown";
    if (s.includes("running") || s.includes("healthy")) return "healthy";
    return "unknown";
}

interface CoolifyApplication {
    uuid: string;
    name?: string;
    fqdn?: string | null;
    domains?: string | string[] | null;
    status?: string | null;
    [key: string]: unknown;
}

function asRecord(value: unknown): Record<string, unknown> {
    return (value !== null && typeof value === "object" && !Array.isArray(value))
        ? value as Record<string, unknown>
        : {};
}

/**
 * 契约里域名是裸主机名(manifest 口径);Coolify 的 domains/fqdn 字段按
 * 带 scheme 的 URL 校验(2026-11-10 真实实例实测:裸名 422 "Invalid URL")。
 * 出口统一映射 http:// 形态:自托管/内网默认不强上 TLS,HTTPS 由运维代理层
 * 终结;readUrl 回读时会剥掉 scheme,平台侧仍是裸主机名。
 */
function toCoolifyFqdn(domain: string): string {
    return /^https?:\/\//i.test(domain) ? domain : `http://${domain}`;
}

export class CoolifyApiDriver implements DeploySupplierDriver {
    readonly driverKey = "coolify-api";
    readonly capabilities: SupplierCapabilities = COOLIFY_CAPABILITIES;

    constructor(private readonly transport: HttpTransport = fetchTransport) {}

    onboardingConfig(options: Readonly<Record<string, unknown>>) {
        const { projectUuid, serverUuid } = options;
        if (typeof projectUuid !== "string" || typeof serverUuid !== "string"
            || !/^[A-Za-z0-9_-]{1,64}$/.test(projectUuid) || !/^[A-Za-z0-9_-]{1,64}$/.test(serverUuid))
            throw new Error("INVALID_TARGET_LAYOUT");
        return { projectUuid, serverUuid };
    }

    async handshake(target: SupplierTargetConfig): Promise<HandshakeReport> {
        try {
            const res = await this.call(target, "GET", "/api/v1/teams/current");
            if (res.status === 429) return { ok: false, reason: "RATE_LIMITED", retryAfter: res.retryAfter, capabilities: this.capabilities };
            if (res.status >= 200 && res.status < 300) {
                if (target.fetch) {
                    const { projectUuid, serverUuid } = this.layout(target);
                    for (const [kind, uuid] of [["projects", projectUuid], ["servers", serverUuid]]) {
                        const layout = await this.call(target, "GET", `/api/v1/${kind}/${encodeURIComponent(uuid)}`);
                        if (layout.status === 429) return { ok: false, reason: "RATE_LIMITED", retryAfter: layout.retryAfter, capabilities: this.capabilities };
                        if (layout.status < 200 || layout.status >= 300 || asRecord(layout.body).uuid !== uuid)
                            return { ok: false, reason: "LAYOUT_UNAVAILABLE", capabilities: this.capabilities };
                    }
                }
                return { ok: true, capabilities: { ...this.capabilities } };
            }
            return {
                ok: false,
                reason: res.status === 401 || res.status === 403 ? "AUTH_FAILED" : `HTTP_${res.status}`,
                capabilities: this.capabilities,
            };
        } catch {
            return { ok: false, reason: "UNREACHABLE", capabilities: this.capabilities };
        }
    }

    async ensureApp(target: SupplierTargetConfig, input: DeployInput, knownHandle?: DeployHandle): Promise<DeployHandle> {
        if (input.protectedProxyDomain && !knownHandle) throw new Error("DEPLOYMENT_APPROVED_PROXY_DOMAIN_MISSING");
        const existing = knownHandle ? await this.getApp(target, knownHandle)
            : await this.findInEnvironment(target, input);
        const app = existing ?? await this.createApp(target, input);
        const handle = this.toHandle(app);
        if (input.source.type === "git-deploykey" && input.source.managedKeyId) {
            const actual = knownHandle ? app : await this.getApp(target, handle);
            const key = await this.findManagedKey(target, input.source);
            if (!key || String(actual.private_key_id ?? "") !== String(key.id) ||
                actual.git_repository !== input.source.url || actual.git_branch !== (input.source.branch ?? "main"))
                throw new Error("MANAGED_REPO_SUPPLIER_BINDING_MISMATCH");
        }
        return handle;
    }

    async deploy(target: SupplierTargetConfig, handle: DeployHandle, input: DeployInput): Promise<{ deploymentRef: string; applicationBound: boolean }> {
        // 部署前把 env/域名/卷对齐到声明(updateConfig 同源),保证「部署即声明」。
        await this.updateConfig(target, handle, input);
        const res = await this.call(target, "POST", `/api/v1/deploy?uuid=${encodeURIComponent(handle.supplierAppId)}`);
        this.assertOk(res, "DEPLOY_FAILED");
        const ref = this.deploymentRefFromResponse(res.body, handle.supplierAppId);
        if (!ref) throw new Error("DEPLOY_REF_MISSING");
        const body = asRecord(res.body);
        return { deploymentRef: ref, applicationBound: Array.isArray(body.deployments) || body.resource_uuid === handle.supplierAppId };
    }

    /**
     * 部署 ref 解析(2026-11-10 对照 Coolify 4.7.3 DeployController 源码):
     * 真实形态是 { deployments: [{ message, resource_uuid, deployment_uuid }] }
     * (by_uuids 逐资源入队;deployment_uuid 仅在成功入队时出现)。
     * 顶层 deployment_uuid/uuid 为兼容旧假件/其它形态的兜底。
     */
    private deploymentRefFromResponse(body: unknown, appUuid: string): string | null {
        const rec = asRecord(body);
        if (Array.isArray(rec.deployments)) {
            const matched = rec.deployments.map(asRecord).filter(d => d.resource_uuid === appUuid && typeof d.deployment_uuid === "string");
            return matched.length === 1 ? matched[0].deployment_uuid as string : null;
        }
        if (rec.resource_uuid != null && rec.resource_uuid !== appUuid) return null;
        return typeof rec.deployment_uuid === "string" ? rec.deployment_uuid : typeof rec.uuid === "string" ? rec.uuid : null;
    }

    async readUrl(target: SupplierTargetConfig, handle: DeployHandle): Promise<string | null> {
        const app = await this.getApp(target, handle);
        const domains = this.domainList(app);
        return (typeof app.fqdn === "string" ? app.fqdn.split(",")[0].trim() : null) || domains[0] || null;
    }

    async readStatus(target: SupplierTargetConfig, handle: DeployHandle): Promise<StatusRead> {
        const app = await this.getApp(target, handle);
        const raw = typeof app.status === "string" ? app.status : null;
        return { state: normalizeCoolifyStatus(raw), rawState: raw ?? undefined, checkedAt: new Date() };
    }

    async readDeployment(target: SupplierTargetConfig, handle: DeployHandle, deploymentRef: string): Promise<SupplierDeploymentRead> {
        const row = await this.getDeployment(target, deploymentRef);
        const states = new Map<string, SupplierDeploymentRead["state"]>([
            ["queued", "queued"], ["in_progress", "building"], ["finished", "succeeded"],
            ["failed", "failed"], ["cancelled-by-user", "cancelled"],
        ]);
        let consoleUrl: string | undefined;
        try {
            const base = new URL(target.baseUrl);
            const url = new URL(String(row.deployment_url ?? ""), base);
            if (url.origin === base.origin && !url.username && !url.password && url.pathname !== "/" &&
                url.pathname.split("/").includes(deploymentRef)) consoleUrl = url.origin + url.pathname;
        } catch { /* A malformed supplier URL is never sent to the browser. */ }
        let applicationMatch: SupplierDeploymentRead["applicationMatch"] = "unconfirmed";
        const resourceIds = [row.resource_uuid, row.application_uuid].filter(value => value != null);
        if (resourceIds.length) applicationMatch = resourceIds.every(value => value === handle.supplierAppId) ? "matched" : "mismatched";
        if (row.application_id != null && applicationMatch !== "mismatched") {
            try {
                const app = await this.getApp(target, handle);
                const numericId = asRecord(app).id;
                if (app.uuid !== handle.supplierAppId) applicationMatch = "mismatched";
                else if (numericId != null) applicationMatch = String(numericId) === String(row.application_id) ? "matched" : "mismatched";
            } catch { /* The durable application-bound acceptance can still correlate this receipt. */ }
        }
        return {
            state: states.get(String(row.status)) ?? "unknown",
            applicationMatch,
            ...(typeof row.commit === "string" && /^[a-f0-9]{7,64}$/i.test(row.commit) ? { sourceRevision: row.commit } : {}),
            ...(consoleUrl ? { consoleUrl } : {}),
        };
    }

    async readFailureSummary(target: SupplierTargetConfig, _handle: DeployHandle, deploymentRef: string): Promise<FailureSummary | null> {
        const { logs } = await this.getDeployment(target, deploymentRef);
        let decoded: unknown = logs;
        if (typeof logs === "string" && logs.trimStart().startsWith("[")) {
            try { decoded = JSON.parse(logs); } catch { /* Plain text is also supported. */ }
        }
        const messages = Array.isArray(decoded)
            ? decoded.map(line => typeof line === "string" ? line : asRecord(line).output).filter((line): line is string => typeof line === "string")
            : typeof decoded === "string" ? [decoded] : [];
        const tail = messages.join("\n").split("\n")
            .map(line => line.replaceAll(target.token || "\0", "[redacted]")
                .replace(/\b(authorization|cookie|password|passphrase|client_secret|[a-z0-9_]*(?:token|api_key|secret|database_url))\s*[:=]\s*[^\n]+/gi, "$1=[redacted]")
                .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/]+@/gi, "$1[redacted]@").trimEnd())
            .filter(Boolean).slice(-20).map(line => line.slice(0, 1024));
        if (tail.length === 0) return null;
        return { stage: "build", tail, fetchedAt: new Date() };
    }

    private async getDeployment(target: SupplierTargetConfig, deploymentRef: string) {
        const res = await this.call(target, "GET", `/api/v1/deployments/${encodeURIComponent(deploymentRef)}`);
        this.assertOk(res, "DEPLOYMENT_STATUS_UNAVAILABLE");
        const row = asRecord(res.body);
        if (row.deployment_uuid !== deploymentRef) throw new Error("DEPLOYMENT_REF_MISMATCH");
        return row;
    }

    async updateConfig(target: SupplierTargetConfig, handle: DeployHandle, input: DeployInput): Promise<void> {
        const domains = input.domains.filter(domain => domain !== input.protectedProxyDomain).map(toCoolifyFqdn);
        if (input.protectedProxyDomain) {
            const app = await this.getApp(target, handle);
            const existing = typeof app.fqdn === "string" && app.fqdn.trim()
                ? app.fqdn.split(",").map(item => item.trim()) : this.domainList(app);
            const protectedUrls = existing.filter(value => {
                try { return new URL(toCoolifyFqdn(value)).hostname === input.protectedProxyDomain; }
                catch { return false; }
            });
            if (String(app.uuid) !== handle.supplierAppId || !protectedUrls.length)
                throw new Error("DEPLOYMENT_APPROVED_PROXY_DOMAIN_MISSING");
            domains.push(...protectedUrls.map(toCoolifyFqdn));
        }
        const res = await this.call(target, "PATCH", `/api/v1/applications/${encodeURIComponent(handle.supplierAppId)}`, {
            domains: domains.join(","),
            ...this.healthCheckFields(input),
        });
        this.assertOk(res, "UPDATE_CONFIG_FAILED");

        // Coolify 4.7.3 upserts by key on /envs/bulk, with a data envelope.
        const envBody = Object.entries(input.envs).map(([key, value]) => ({ key, value, is_literal: true, is_shown_once: true,
            ...(key === DEPLOYMENT_IDENTITY_ENV ? { is_runtime: true, is_buildtime: false } : {}) }));
        if (envBody.length > 0) {
            const envRes = await this.call(target, "PATCH", `/api/v1/applications/${encodeURIComponent(handle.supplierAppId)}/envs/bulk`, { data: envBody });
            this.assertOk(envRes, "UPDATE_ENV_FAILED");
        }

        // 持久卷(S19):补差量,不动供应商侧未纳管的卷。
        if (input.volumes.length > 0) {
            const storagePath = `/api/v1/applications/${encodeURIComponent(handle.supplierAppId)}/storages`;
            const storageRes = await this.call(target, "GET", storagePath);
            this.assertOk(storageRes, "READ_STORAGE_FAILED");
            const persistent = asRecord(storageRes.body).persistent_storages;
            const list = Array.isArray(persistent) ? persistent : Array.isArray(storageRes.body) ? storageRes.body : [];
            const existing = new Set(list.map(item => asRecord(item).name));
            for (const volume of input.volumes) {
                if (!existing.has(volume.name) && !existing.has(`${handle.supplierAppId}-${volume.name}`)) {
                    const created = await this.call(target, "POST", storagePath, {
                        type: "persistent",
                        name: volume.name,
                        mount_path: volume.mount,
                    });
                    this.assertOk(created, "CREATE_STORAGE_FAILED");
                }
            }
        }
    }

    async start(target: SupplierTargetConfig, handle: DeployHandle): Promise<void> {
        const res = await this.call(target, "POST", `/api/v1/applications/${encodeURIComponent(handle.supplierAppId)}/start`);
        this.assertOk(res, "START_FAILED");
    }

    async stop(target: SupplierTargetConfig, handle: DeployHandle): Promise<void> {
        const res = await this.call(target, "POST", `/api/v1/applications/${encodeURIComponent(handle.supplierAppId)}/stop`);
        this.assertOk(res, "STOP_FAILED");
    }

    async restart(target: SupplierTargetConfig, handle: DeployHandle): Promise<void> {
        const res = await this.call(target, "POST", `/api/v1/applications/${encodeURIComponent(handle.supplierAppId)}/restart`);
        this.assertOk(res, "RESTART_FAILED");
    }

    async remove(target: SupplierTargetConfig, handle: DeployHandle): Promise<void> {
        // 供应商侧持久卷默认保留(删除是显式治理动作)。
        const res = await this.call(
            target, "DELETE",
            `/api/v1/applications/${encodeURIComponent(handle.supplierAppId)}?delete_configurations=true&delete_volumes=false&docker_cleanup=true&delete_connected_networks=false`,
        );
        if (res.status !== 404) this.assertOk(res, "REMOVE_FAILED");
    }

    // ---- internals ----

    private async createApp(target: SupplierTargetConfig, input: DeployInput): Promise<CoolifyApplication> {
        const layout = this.layout(target);
        const base: Record<string, unknown> = {
            project_uuid: layout.projectUuid,
            server_uuid: layout.serverUuid,
            environment_name: await this.ensureEnvironment(target, layout.projectUuid, input.envName),
            name: this.resourceName(target, input),
            build_pack: input.build.pack,
            ports_exposes: String(input.port ?? 80),
            domains: input.domains.map(toCoolifyFqdn).join(","),
            is_static: input.build.pack === "static",
            // 真实实例默认自动补域名,必须显式关掉(只下发声明过的域名)。
            autogenerate_domain: false,
            instant_deploy: false,
        };
        Object.assign(base, this.healthCheckFields(input));

        const source = input.source;
        let path: string;
        if (source.type === "image") {
            // 真实实例字段是镜像名与 tag 分列(2026-11-06 实测核对);无 tag 视为 latest。
            path = "/api/v1/applications/dockerimage";
            const cut = source.image.lastIndexOf(":");
            const split = cut > source.image.lastIndexOf("/") ? cut : -1;
            base.docker_registry_image_name = split > 0 ? source.image.slice(0, split) : source.image;
            base.docker_registry_image_tag = split > 0 ? source.image.slice(split + 1) : "latest";
        } else if (source.type === "git-deploykey") {
            // D4:平台生成的 Deploy Key——私钥注册进供应商密钥库,公钥归代码源。
            const keyUuid = await this.registerDeployKey(target, source, input);
            path = "/api/v1/applications/private-deploy-key";
            base.private_key_uuid = keyUuid;
            base.git_repository = source.url;
            base.git_branch = source.branch ?? "main";
        } else {
            path = "/api/v1/applications/public";
            base.git_repository = source.url;
            base.git_branch = source.branch ?? "main";
        }

        const res = await this.call(target, "POST", path, base);
        if (res.status >= 200 && res.status < 300) return asRecord(res.body) as CoolifyApplication;
        if (res.status === 422) {
            // 并发创建幂等兜底。
            const again = await this.findInEnvironment(target, input);
            if (again) return again;
        }
        this.assertOk(res, "CREATE_APP_FAILED");
        throw new Error("CREATE_APP_FAILED");
    }

    private healthCheckFields(input: DeployInput): Record<string, unknown> {
        if (!input.healthCheckPath) return {};
        return {
            health_check_enabled: true,
            health_check_path: input.healthCheckPath,
            health_check_host: "127.0.0.1",
            ...(input.port !== undefined ? { health_check_port: String(input.port) } : {}),
        };
    }

    private async registerDeployKey(target: SupplierTargetConfig, source: Extract<DeploySourceType, { type: "git-deploykey" }>, input: DeployInput): Promise<string> {
        // 真实实例的密钥端点是 /security/keys(2026-11-06 实测;/private-keys 不存在)。
        const description = source.managedKeyId ? `mosaic-repo-${source.managedKeyId}` : `mosaic-${input.appName}-${input.envName}`;
        // 幂等:同描述的密钥已在供应商密钥库(上次部署中断残留/部署重试)→复用,
        // 不重复创建(真实实例对重复描述判重拒绝,2026-11-10 实测)。
        if (source.managedKeyId) {
            const hit = await this.findManagedKey(target, source);
            if (hit) return hit.uuid;
        } else {
            const list = await this.call(target, "GET", "/api/v1/security/keys");
            if (list.status < 300) {
                const items = Array.isArray(list.body) ? list.body as Array<{ uuid?: unknown; description?: unknown }> : [];
                const hit = items.find((k) => k.description === description && typeof k.uuid === "string");
                if (hit) return String(hit.uuid);
            }
        }
        const res = await this.call(target, "POST", "/api/v1/security/keys", {
            description,
            private_key: source.privateKey ?? "",
        });
        if (source.managedKeyId && res.status === 422) {
            const hit = await this.findManagedKey(target, source);
            if (hit) return hit.uuid;
        }
        this.assertOk(res, "REGISTER_DEPLOY_KEY_FAILED");
        const body = asRecord(res.body);
        if (typeof body.uuid !== "string") throw new Error("REGISTER_DEPLOY_KEY_FAILED");
        return body.uuid;
    }

    private async findManagedKey(target: SupplierTargetConfig, source: Extract<DeploySourceType, { type: "git-deploykey" }>) {
        const res = await this.call(target, "GET", "/api/v1/security/keys");
        this.assertOk(res, "MANAGED_REPO_SUPPLIER_KEY_UNAVAILABLE");
        if (!Array.isArray(res.body)) throw new Error("MANAGED_REPO_SUPPLIER_KEY_UNAVAILABLE");
        const row = res.body.map(asRecord).find(k => k.description === `mosaic-repo-${source.managedKeyId}`);
        if (!row) return null;
        if (typeof row.uuid !== "string" || (typeof row.id !== "number" && typeof row.id !== "string") ||
            typeof row.public_key !== "string" || authorizedKeyBlob(row.public_key) !== authorizedKeyBlob(source.publicKey))
            throw new Error("MANAGED_REPO_SUPPLIER_KEY_MISMATCH");
        return { uuid: row.uuid, id: row.id };
    }

    /** 真实实例:应用必须落在既有环境(默认只有 production);按名补建,幂等。 */
    private async ensureEnvironment(target: SupplierTargetConfig, projectUuid: string, envName: string): Promise<string> {
        const list = await this.call(target, "GET", `/api/v1/projects/${encodeURIComponent(projectUuid)}/environments`);
        if (list.status < 300) {
            const body = asRecord(list.body);
            const items = Array.isArray(list.body) ? list.body : (Array.isArray(body.environments) ? body.environments : []);
            if (items.some((e) => asRecord(e).name === envName)) return envName;
        }
        const created = await this.call(target, "POST", `/api/v1/projects/${encodeURIComponent(projectUuid)}/environments`, { name: envName });
        this.assertOk(created, "ENSURE_ENV_FAILED");
        return envName;
    }

    /**
     * 真实实例没有按名过滤应用的端点（2026-12-11 对 4.7.10 实测仅支持 tag），而
     * GET /applications 返回整个团队的应用：14 个应用约 833 KB，慢链路上超过 GET 的 15 秒上限，
     * 部署因此落为 unknown。环境详情只含该环境的资源（4.7.3 与 4.7.10 同形）。
     * 环境不存在时应用必然不存在，由 createApp 按需补建环境；读取失败则不得继续创建。
     */
    private async findInEnvironment(target: SupplierTargetConfig, input: DeployInput): Promise<CoolifyApplication | null> {
        const { projectUuid } = this.layout(target);
        const name = this.resourceName(target, input);
        const res = await this.call(target, "GET", `/api/v1/projects/${encodeURIComponent(projectUuid)}/${encodeURIComponent(input.envName)}`);
        if (res.status === 404) return null;
        this.assertOk(res, "LOOKUP_APP_FAILED");
        // Only a trusted empty list may lead to a create: an unexpected shape proves nothing about the application.
        const listed = asRecord(res.body).applications;
        if (!Array.isArray(listed)) throw new Error("LOOKUP_APP_FAILED");
        const sameName = listed.map(asRecord).filter(row => row.name === name);
        // A same-name entry that cannot be identified, or more than one, must not be mistaken for an absent application.
        const identified = (value: unknown) => typeof value === "string" && value.trim().length > 0;
        if (sameName.length > 1 || sameName.length === 1 && !identified(sameName[0]!.uuid)) throw new Error("LOOKUP_APP_FAILED");
        return sameName.length ? this.getApp(target, { supplierAppId: String(sameName[0]!.uuid), url: null }) : null;
    }

    private async getApp(target: SupplierTargetConfig, handle: DeployHandle): Promise<CoolifyApplication> {
        const res = await this.call(target, "GET", `/api/v1/applications/${encodeURIComponent(handle.supplierAppId)}`);
        if (res.status === 404) throw new Error("APP_NOT_FOUND");
        this.assertOk(res, "READ_APP_FAILED");
        return asRecord(res.body) as CoolifyApplication;
    }

    private domainList(app: CoolifyApplication): string[] {
        if (Array.isArray(app.domains)) return app.domains.filter((d): d is string => typeof d === "string");
        if (typeof app.domains === "string" && app.domains.length > 0) {
            return app.domains.split(",").map((d) => d.trim()).filter((d) => d.length > 0);
        }
        return [];
    }

    private toHandle(app: CoolifyApplication): DeployHandle {
        const domains = this.domainList(app);
        const fqdn = typeof app.fqdn === "string" ? app.fqdn.split(",")[0].trim() : null;
        return { supplierAppId: app.uuid, url: fqdn || domains[0] || null };
    }

    private resourceName(target: SupplierTargetConfig, input: DeployInput) {
        // An instance can contain separate targets. Do not discover an app in another project/server by name.
        const { projectUuid, serverUuid } = this.layout(target);
        const suffix = createHash("sha256").update(JSON.stringify([input.appName, input.envName, projectUuid, serverUuid])).digest("hex").slice(0, 16);
        return `${input.appName}-${input.envName}-${suffix}`;
    }

    private layout(target: SupplierTargetConfig): { projectUuid: string; serverUuid: string } {
        const config = target.config ?? {};
        const projectUuid = typeof config.projectUuid === "string" ? config.projectUuid : "";
        const serverUuid = typeof config.serverUuid === "string" ? config.serverUuid : "";
        if (!projectUuid || !serverUuid) throw new Error("TARGET_CONFIG_MISSING_LAYOUT");
        return { projectUuid, serverUuid };
    }

    private assertOk(res: SupplierHttpResponse, code: string): void {
        if (res.status < 200 || res.status >= 300) {
            throw new Error(res.status === 401 || res.status === 403 ? "AUTH_FAILED" : code);
        }
    }

    private call(target: SupplierTargetConfig, method: SupplierHttpRequest["method"], path: string, body?: unknown): Promise<SupplierHttpResponse> {
        const request = { method, path, token: target.token, body };
        return target.fetch && this.transport === fetchTransport ? supplierFetch(target.fetch, target.baseUrl, request)
            : this.transport(target.baseUrl, request);
    }
}
