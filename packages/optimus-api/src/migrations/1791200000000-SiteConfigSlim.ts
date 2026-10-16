import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * 站点配置瘦身：`op_sys_site.config` 里的 `home` / `footer` / `navigation`
 * 这三个键不再被契约接受——它们属于「首页 / 页脚内容」，与「站点通用配置」
 * 是两个关注点，已经在 `@mosaic-base/site-contract` 同步移除。
 *
 * 与 `1791180000000-SiteConfigLocalization` 一样走「读出行 → 在 JS 里
 * 重塑 → 写回」的路线：`config` 仍然是 `simple-json` 单列，没有 schema 变更，
 * SQLite 与 MySQL 走同一条代码路径。
 *
 * 搬迁规则：
 * - 顶层（如果有残留）：删除 `home` / `footer` / `navigation`。
 * - `copy[<language>]`：删除每个语言文案里的同名三个键；其它字段
 *   （`name` / `description` / `seo`）原样保留。
 * - 已经干净的行不改——重复执行幂等。
 *
 * 部署顺序：停 api → 跑迁移 → 起新 api。契约收紧后三个旧键会被
 * `parseSiteConfig` 当成「未知字段」拒绝，所以同样不存在「新旧代码同时读
 * 这份数据」的安全窗口。
 *
 * 回滚：`down()` 在每个语言文案里放三键的**空形状**——footer 空文案零链接、
 * navigation 空数组、home 各字段空字符串、action 空 label 与 `/` 之外
 * 的占位、highlights 空数组。**这只是「让旧契约读得进去」的 best-effort
 * 还原**：被删的运营文案在 up() 时已经丢了，回滚不可能复原被扔掉的
 * 内容。先于迁移导出一份 `op_sys_site` 备份仍是更稳的做法。
 */
export class SiteConfigSlim1791200000000 implements MigrationInterface {
    name = "SiteConfigSlim1791200000000";

    /**  memoized「旧契约」三键的空形状——每次返回新副本，避免共享引用。 */
    private emptyHome() {
        return {
            eyebrow: "",
            title: "",
            description: "",
            imageUrl: "",
            action: { label: "", href: "" },
            highlights: [],
        };
    }
    private emptyFooter() {
        return { text: "", links: [] };
    }

    async up(runner: QueryRunner): Promise<void> {
        const rows: { key: string; config: unknown }[] = await runner.query(
            "SELECT `key`, config FROM op_sys_site",
        );
        for (const row of rows) {
            const parsed = this.parse(row.config);
            if (!parsed) continue;
            if (!this.needsSlim(parsed)) continue;
            await runner.query("UPDATE op_sys_site SET config = ? WHERE `key` = ?", [
                JSON.stringify(this.slim(parsed)),
                row.key,
            ]);
        }
    }

    async down(runner: QueryRunner): Promise<void> {
        const rows: { key: string; config: unknown }[] = await runner.query(
            "SELECT `key`, config FROM op_sys_site",
        );
        for (const row of rows) {
            const parsed = this.parse(row.config);
            if (!parsed) continue;
            if (!this.needsRestore(parsed)) continue;
            await runner.query("UPDATE op_sys_site SET config = ? WHERE `key` = ?", [
                JSON.stringify(this.restore(parsed)),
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

    /** 三个旧键是否还存在于顶层或任一语言的 copy 里。 */
    private needsSlim(shaped: Record<string, any>): boolean {
        for (const key of ["home", "footer", "navigation"]) {
            if (key in shaped) return true;
        }
        const copy = shaped.copy;
        if (copy && typeof copy === "object") {
            for (const entry of Object.values(copy)) {
                if (entry && typeof entry === "object") {
                    for (const key of ["home", "footer", "navigation"]) {
                        if (key in (entry as Record<string, any>)) return true;
                    }
                }
            }
        }
        return false;
    }

    /** 判断是否还缺「旧契约」要求的三键（按语言）——只有还缺才补。 */
    private needsRestore(shaped: Record<string, any>): boolean {
        const copy = shaped.copy;
        if (!copy || typeof copy !== "object") return false;
        for (const entry of Object.values(copy)) {
            if (entry && typeof entry === "object") {
                for (const key of ["home", "footer", "navigation"]) {
                    if (!(key in (entry as Record<string, any>))) return true;
                }
            }
        }
        return false;
    }

    /**
     * 剪掉三键。其它字段保持原顺序与原引用——除「删键」外不重写任何字节，
     * JSON.stringify 会按对象当前键序输出，所以对「本来就没有这三个键」的
     * 行来说输出与输入字面相同（这就是 needsSlim 提前 continue 的原因）。
     */
    private slim(shaped: Record<string, any>): Record<string, any> {
        const top: Record<string, any> = { ...shaped };
        delete top.home;
        delete top.footer;
        delete top.navigation;
        if (top.copy && typeof top.copy === "object") {
            const copy: Record<string, any> = {};
            for (const [code, entry] of Object.entries(top.copy)) {
                if (entry && typeof entry === "object") {
                    const cleaned = { ...(entry as Record<string, any>) };
                    delete cleaned.home;
                    delete cleaned.footer;
                    delete cleaned.navigation;
                    copy[code] = cleaned;
                } else {
                    copy[code] = entry;
                }
            }
            top.copy = copy;
        }
        return top;
    }

    /**
     * 把三键的空形状补回去——best-effort，让旧 parseSiteConfig 至少读得进
     * 这份数据。**这不是被删数据的还原**：up() 把内容扔掉了，回滚只能给
     * 一份空骨架，运营文案需要重新录入或从迁移前的备份恢复。
     */
    private restore(shaped: Record<string, any>): Record<string, any> {
        const top: Record<string, any> = { ...shaped };
        if (top.copy && typeof top.copy === "object") {
            const copy: Record<string, any> = {};
            for (const [code, entry] of Object.entries(top.copy)) {
                if (entry && typeof entry === "object") {
                    const original = entry as Record<string, any>;
                    copy[code] = {
                        ...original,
                        home: original.home ?? this.emptyHome(),
                        footer: original.footer ?? this.emptyFooter(),
                        navigation: original.navigation ?? [],
                    };
                } else {
                    copy[code] = entry;
                }
            }
            top.copy = copy;
        }
        return top;
    }
}
