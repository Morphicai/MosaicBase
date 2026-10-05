import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * 站点配置语言化：`op_sys_site.config` 从扁平形状改为「语言中立字段 + 按语言
 * 的 `copy` 映射」。
 *
 * 存储决策见 `openspec/changes/public-build-localization/design.md` D3。
 *
 * 与文章本地化（`1791170000000`）不同，这一步**不加列**——`config` 本来就是
 * `simple-json` 单列，改的是这一列里的 JSON 形状。因此这里不复用
 * `createPortableTables`（它只能建表，不能改既有行），改为读出行、在 JS 里
 * 重塑、再写回：JSON 的解析与重组不依赖任何数据库方言，SQLite 与 MySQL 走
 * 同一条代码路径，不需要分支。
 *
 * 搬迁规则：
 * - 语言中立：`publicUrl`、`logoUrl`、`seo.imageUrl` 留在顶层。
 * - 可运营文案：`name`、`description`、`home`、`navigation`、`footer`、
 *   `seo.title` / `seo.description` 收进 `copy['zh-CN']`——本变更之前站点
 *   只有一套文案，视为默认语言。
 *
 * 部署顺序：停 api → 跑迁移 → 起新 api。契约收紧后旧的扁平结构会被
 * `parseSiteConfig` 当成「未知字段」拒绝，所以不存在「新旧代码同时读这份
 * 数据」的安全窗口（`CLAUDE.md`：项目未上线，不承担旧接口兼容）。
 *
 * 回滚：`down()` 把 `copy[defaultLanguage]` 摊回扁平结构，删除语言字段。
 * 回滚会丢失默认语言之外的语言文案——旧结构无处安放它们，这一点与
 * 文章迁移的 `down()` 一致，先于迁移导出一份 `op_sys_site` 备份是更稳的
 * 做法（见验收文档）。
 */
export class SiteConfigLocalization1791180000000 implements MigrationInterface {
    name = "SiteConfigLocalization1791180000000";

    private readonly defaultLanguage = "zh-CN";
    private readonly enabledLanguages = ["zh-CN", "en-US"];

    /** 语言中立的顶层字段，迁移时保持不动。 */
    private readonly neutralFields = ["publicUrl", "logoUrl"];

    private readonly localizedFields = ["name", "description", "home", "navigation", "footer"];

    async up(runner: QueryRunner): Promise<void> {
        const rows: { key: string; config: unknown }[] = await runner.query("SELECT `key`, config FROM op_sys_site");
        for (const row of rows) {
            const flat = this.parse(row.config);
            // 已经是新形状的行（config 里有 copy 或 enabledLanguages）不再重塑，
            // 让迁移可重复执行而不把默认文案覆盖到运营者已填写的内容上。
            if (!flat || "copy" in flat || "enabledLanguages" in flat) continue;
            await runner.query("UPDATE op_sys_site SET config = ? WHERE `key` = ?", [
                JSON.stringify(this.reshape(flat)),
                row.key,
            ]);
        }
    }

    async down(runner: QueryRunner): Promise<void> {
        const rows: { key: string; config: unknown }[] = await runner.query("SELECT `key`, config FROM op_sys_site");
        for (const row of rows) {
            const shaped = this.parse(row.config);
            if (!shaped || !("copy" in shaped)) continue;
            await runner.query("UPDATE op_sys_site SET config = ? WHERE `key` = ?", [
                JSON.stringify(this.flatten(shaped)),
                row.key,
            ]);
        }
    }

    private parse(value: unknown): Record<string, any> | null {
        if (value == null) return null;
        if (typeof value === "object") return value as Record<string, any>;
        try {
            const parsed = JSON.parse(String(value));
            return parsed && typeof parsed === "object" ? parsed : null;
        } catch {
            return null;
        }
    }

    /** 扁平 → 语言化。只搬运，不校验——校验是 `parseSiteConfig` 的职责。 */
    private reshape(flat: Record<string, any>): Record<string, any> {
        const copy: Record<string, any> = {};
        for (const field of this.localizedFields) copy[field] = flat[field];
        const seo = flat.seo ?? {};
        copy.seo = { title: seo.title, description: seo.description };
        const shaped: Record<string, any> = {
            defaultLanguage: this.defaultLanguage,
            enabledLanguages: [...this.enabledLanguages],
            copy: { [this.defaultLanguage]: copy },
        };
        for (const field of this.neutralFields) shaped[field] = flat[field];
        shaped.seo = { imageUrl: seo.imageUrl };
        return shaped;
    }

    /** 语言化 → 扁平，只保留默认语言那一份。 */
    private flatten(shaped: Record<string, any>): Record<string, any> {
        const language = shaped.defaultLanguage ?? this.defaultLanguage;
        const copy = shaped.copy?.[language] ?? {};
        const flat: Record<string, any> = {};
        for (const field of this.localizedFields) flat[field] = copy[field];
        for (const field of this.neutralFields) flat[field] = shaped[field];
        flat.seo = { ...(copy.seo ?? {}), imageUrl: shaped.seo?.imageUrl };
        return flat;
    }
}
