import { Injectable } from "@nestjs/common";
import { Connection, In } from "typeorm";
import { matches } from "@mosaic-base/permission";
import { ArticleEntity } from "../article/entities/article.entity";
import { I18nEntryEntity } from "../i18n/entities/i18n-entry.entity";
import { DEFAULT_LOCALE } from "../i18n/i18n.service";
import { StorageOperation } from "../oss/storage.entity";
import { SiteService } from "../site/site.service";
import { ServiceProbeService } from "../service-ops/service-probe.service";
import { ServiceManifestService } from "../service-ops/manifest/service-manifest.service";
import { ServiceRegistryService } from "../service-ops/service-registry.service";

interface SourceResult {
    state: "available" | "unavailable";
    checkedAt: string;
    error?: string;
    [key: string]: unknown;
}

const SERVICE_ABNORMAL_LIMIT = 5;

/**
 * 工作台真实待办(design.md 决策 4)。
 *
 * 逐来源先验权限再查询:没有某个来源读权限的用户,响应里**不出现**该来源
 * (连"无权"标记都不给,不通过总数或标记泄漏其存在)。每个来源独立成功/
 * 失败:一个来源挂了只把自己标成 unavailable,不当作 0,也不拖垮其他卡片,
 * 前端据此提供单来源重试(重试就是重新请求整个 summary,代次由前端保护)。
 */
@Injectable()
export class WorkbenchService {
    constructor(
        private readonly connection: Connection,
        private readonly site: SiteService,
        private readonly probe: ServiceProbeService,
        private readonly manifests: ServiceManifestService,
        private readonly registry: ServiceRegistryService,
    ) {}

    async summary(perms: string[]) {
        const held = (required: string) => perms.some((perm) => matches(perm, required));
        const sources: Record<string, SourceResult> = {};
        const jobs: Promise<void>[] = [];
        if (held("platform:content:read")) jobs.push(this.guard("content", () => this.content()).then((r) => { sources.content = r; }));
        if (held("platform:i18n:read")) jobs.push(this.guard("i18n", () => this.i18n()).then((r) => { sources.i18n = r; }));
        if (held("platform:storage:read")) jobs.push(this.guard("storage", () => this.storage()).then((r) => { sources.storage = r; }));
        if (held("platform:service:read")) jobs.push(this.guard("service", () => this.service()).then((r) => { sources.service = r; }));
        await Promise.all(jobs);
        return { checkedAt: new Date().toISOString(), sources };
    }

    private async guard(source: string, run: () => Promise<Record<string, unknown>>): Promise<SourceResult> {
        const checkedAt = new Date().toISOString();
        try {
            return { state: "available", checkedAt, ...(await run()) };
        } catch {
            // 失败不当作 0:明确标不可用,错误不给内部细节,由前端提供重试
            return { state: "unavailable", checkedAt, error: `${source}_SOURCE_UNAVAILABLE` };
        }
    }

    /** 真实草稿数(状态机里的 draft,不是"未发布"的口头估计) */
    private async content() {
        const drafts = await this.connection.getRepository(ArticleEntity).count({ where: { status: "draft" } });
        return { drafts };
    }

    /**
     * 缺译文:沿现有规则——源语言(DEFAULT_LOCALE)有文、目标语言为空,
     * 目标语言取站点启用语言,不发明新的"完整度"定义。
     */
    private async i18n() {
        const targets = (await this.site.enabledLanguages()).filter((locale) => locale !== DEFAULT_LOCALE).sort();
        const rows = await this.connection
            .getRepository(I18nEntryEntity)
            .find({ select: ["namespace", "translations"] });
        const byLanguage = targets
            .map((locale) => ({
                locale,
                missing: rows.filter((row) => row.translations?.[DEFAULT_LOCALE]?.trim() && !row.translations?.[locale]?.trim())
                    .length,
            }))
            .filter((entry) => entry.missing > 0);
        return { missing: byLanguage.reduce((total, entry) => total + entry.missing, 0), byLanguage };
    }

    /** 未完成存储操作:运行中/待清理/需注意三类,沿操作台账状态机 */
    private async storage() {
        const repo = this.connection.getRepository(StorageOperation);
        const [unfinished, attention] = await Promise.all([
            repo.count({ where: { status: In(["running", "pending_cleanup", "attention"]) } }),
            repo.count({ where: { status: "attention" } }),
        ]);
        return { unfinished, attention };
    }

    /** 异常服务:健康失败 / install 失败 / manifest 待裁决或拉取失败,按 key 合并 */
    private async service() {
        const reasons = new Map<string, string[]>();
        const add = (key: string, reason: string) => {
            const list = reasons.get(key) ?? [];
            list.push(reason);
            reasons.set(key, list);
        };
        for (const status of this.probe.getStatus()) {
            if (!status.ok) add(status.key, "health");
        }
        const [entries, manifestStatus] = await Promise.all([this.registry.list(), this.manifests.listStatus()]);
        for (const entry of entries) {
            if (entry.installStatus === "failed") add(entry.key, "install");
        }
        for (const status of manifestStatus) {
            if (status.pending) add(status.key, "manifest_pending");
            else if (status.error && status.enabled) add(status.key, "manifest_fetch");
        }
        const items = [...reasons.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .slice(0, SERVICE_ABNORMAL_LIMIT)
            .map(([key, list]) => ({ key, reasons: list.sort() }));
        return { abnormal: reasons.size, items };
    }
}
