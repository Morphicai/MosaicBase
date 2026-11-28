import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";

/**
 * 文章本地化：`op_sys_article` 从「全局唯一的 slug」改为「语言内的 slug」。
 *
 * 存储决策见 `openspec/changes/public-build-localization/design.md` D1：
 * 语言落在文章行上（一篇译文 = 一行），版本表不加语言列——
 * 译文组内的每种语言各自独立走「草稿 → 发布」，互不影响。
 *
 * 回填规则：既有文章一律视为默认语言 `zh-CN`，且每行自成一组
 * （`translation_group = id`）。这条规则同时被
 * `shared/database/seed-definitions.ts` 的种子行复用（`translationGroup: "1"`），
 * 保证「全新安装」和「升级既有库」两条路径得到同一个译文组标识。
 *
 * 注意：文章语言的**合法取值**来自站点配置声明的启用语言（站点侧由
 * `1791180000000-SiteConfigLocalization` 建立语言字段）。本迁移只负责
 * `op_sys_article`，但回填用的 `'zh-CN'` 必须与站点配置的默认语言一致，
 * 否则既有文章会落在一种未启用的语言上。
 */
export class ArticleLocalization1791170000000 implements MigrationInterface {
    name = "ArticleLocalization1791170000000";

    /** 旧的 slug 全局唯一索引名，来自冻结基线 `schema/baseline.schema.ts`。 */
    private readonly previousSlugIndexName = "IDX_f18777ad455af32bf722ade9f1";

    private readonly languageSlugIndex = (): TableIndex =>
        new TableIndex({
            name: "uk_article_language_slug",
            columnNames: ["language", "slug"],
            isUnique: true,
        });

    private readonly translationLanguageIndex = (): TableIndex =>
        new TableIndex({
            name: "uk_article_translation_language",
            columnNames: ["translation_group", "language"],
            isUnique: true,
        });

    private readonly languageIndex = (): TableIndex =>
        new TableIndex({ name: "idx_article_language", columnNames: ["language"], isUnique: false });

    private readonly translationGroupIndex = (): TableIndex =>
        new TableIndex({ name: "idx_article_translation_group", columnNames: ["translation_group"], isUnique: false });

    async up(runner: QueryRunner): Promise<void> {
        // 1. 加两列，先留可空——既有行还没有值。
        await runner.addColumn(
            "op_sys_article",
            new TableColumn({ name: "language", type: "varchar", length: "16", isNullable: true, comment: "语言代码，如 zh-CN / en-US" }),
        );
        await runner.addColumn(
            "op_sys_article",
            new TableColumn({ name: "translation_group", type: "varchar", length: "36", isNullable: true, comment: "译文组标识（uuid），同组各语言译文共享" }),
        );

        // 2. 回填。数字拼字符串两方言写法不同，所以分两支：
        //    SQLite 的 `||` 在 MySQL 里是「或」，MySQL 的 CONCAT 在 SQLite 里不存在。
        const mysql = runner.connection.options.type === "mysql";
        await runner.query(
            mysql
                ? "UPDATE op_sys_article SET language = 'zh-CN', translation_group = CAST(id AS CHAR)"
                : "UPDATE op_sys_article SET language = 'zh-CN', translation_group = CAST(id AS TEXT)",
        );

        // 3. 置 NOT NULL——此时每行都已有值。列对象沿用当前定义（含 comment），
        //    只翻 isNullable，避免把注释和长度一起改掉。
        for (const name of ["language", "translation_group"]) {
            const column = (await runner.getTable("op_sys_article"))!.findColumnByName(name)!;
            await runner.changeColumn("op_sys_article", column, new TableColumn({ ...column, isNullable: false }));
        }

        // 4. 换索引。先建新约束再撤旧的：新索引语义严格强于旧的全局唯一，
        //    中间态不会放进任何新库能接受的重复数据。
        await runner.createIndex("op_sys_article", this.languageSlugIndex());
        await runner.createIndex("op_sys_article", this.translationLanguageIndex());
        await runner.createIndex("op_sys_article", this.languageIndex());
        await runner.createIndex("op_sys_article", this.translationGroupIndex());

        //    删全局唯一索引这一步是唯一按方言分歧的地方：
        //    SQLite 上 `dropIndex` 会走「建新表 → 拷数据 → 换名」（TypeORM 的行为），
        //    因为该唯一约束来自基线建表语句；MySQL 上就是一条 `DROP INDEX`。
        //    这里用统一调用，让 TypeORM 自己选分支。
        const existing = await runner.getTable("op_sys_article");
        if (existing?.indices.some((index) => index.name === this.previousSlugIndexName)) {
            await runner.dropIndex("op_sys_article", this.previousSlugIndexName);
        }
    }

    async down(runner: QueryRunner): Promise<void> {
        // 回滚前先把数据收窄回「全局唯一」的形态，否则恢复旧索引会直接失败。
        // 保守做法：保留每组里最早的那一行（id 最小），其余译文行删除——
        // 旧模型没有语言这一维，同组其他语言的译文在旧结构里无处安放。
        if (runner.connection.options.type === "mysql") {
            await runner.query(
                "DELETE article FROM op_sys_article article JOIN op_sys_article keeper ON keeper.translation_group = article.translation_group AND keeper.id < article.id",
            );
        } else {
            await runner.query(
                "DELETE FROM op_sys_article WHERE EXISTS (SELECT 1 FROM op_sys_article AS keep WHERE keep.translation_group = op_sys_article.translation_group AND keep.id < op_sys_article.id)",
            );
        }

        const table = await runner.getTable("op_sys_article");
        for (const index of [
            this.translationGroupIndex(),
            this.languageIndex(),
            this.translationLanguageIndex(),
            this.languageSlugIndex(),
        ]) {
            if (table!.indices.some((item) => item.name === index.name)) {
                await runner.dropIndex("op_sys_article", index);
            }
        }
        await runner.createIndex(
            "op_sys_article",
            new TableIndex({ name: this.previousSlugIndexName, columnNames: ["slug"], isUnique: true }),
        );
        await runner.dropColumn("op_sys_article", "translation_group");
        await runner.dropColumn("op_sys_article", "language");
    }
}
