import { Injectable, Logger } from "@nestjs/common";
import { QueryRunner } from "typeorm";
import { SEED_DEFINITIONS, SeedTableDefinition } from "./seed-definitions";
import { seedAuthBootstrapTopology } from "./auth-bootstrap-seed";

/**
 * Seed_Runner：种子数据写入组件（onboarding-seed-abstraction spec，Requirement 1.1/1.3/3.1/3.3）。
 *
 * 按 `SEED_DEFINITIONS` 顺序逐表写入，再写入需要解析自增外键的 Auth baseline。
 * 对每条记录先用 `uniqueBy` 字段判断是否已存在，存在则跳过（等价于现状
 * `INSERT IGNORE` 的幂等行为），不存在则插入。
 *
 * 三引擎写法完全一致，不使用任何 `upsert()`/`orIgnore()`/`ON CONFLICT` 引擎专属语法
 * （design.md Architecture 决策 2）。
 *
 * 写入失败时立即向上抛出，不吞掉、不继续处理该表剩余记录或后续表（Requirement 3.1/3.3）——
 * 这是与现状 `executeSeedData()`"`logger.warn` 后继续"行为的核心区别点。
 *
 * 注：本类只消费传入的 `queryRunner`，不自己开启/提交/回滚事务——事务归属由调用方决定
 * （design.md Architecture 决策 4，见任务 5 的 `SetupService.initializeSystem()` 改造）。
 */
@Injectable()
export class SeedRunnerService {
    private readonly logger = new Logger(SeedRunnerService.name);

    /**
     * 按 SEED_DEFINITIONS 顺序执行全部种子数据写入。
     *
     * 两阶段流程（处理 `deferredFields` 描述的循环外键场景，见
     * `seed-definitions.ts` 里 `SeedTableDefinition.deferredFields` 头注释）：
     * 阶段一按顺序写入全部表，声明了 `deferredFields` 的记录先把这些字段
     * 强制置 `null`；阶段二在全部表写入完成后，对声明了 `deferredFields`
     * 的表统一执行一次 `UPDATE`，把真实值补写回去——此时被引用的行
     * （如 `op_sys_article_version`）已经存在，不会再触发外键约束失败。
     */
    async run(queryRunner: QueryRunner, options: { includeContent?: boolean } = {}): Promise<void> {
        const definitions = options.includeContent === false
            ? SEED_DEFINITIONS.filter(({ table }) => !["op_sys_category", "op_sys_article", "op_sys_article_version", "op_sys_i18n_entry"].includes(table))
            : SEED_DEFINITIONS;
        for (const definition of definitions) {
            await this.runTable(queryRunner, definition);
        }
        for (const definition of definitions) {
            if (definition.deferredFields?.length) {
                await this.patchDeferredFields(queryRunner, definition);
            }
        }
        // Auth rows use generated IDs across four related tables, so they are
        // resolved by the same TypeORM transaction rather than hard-coded into
        // the flat table definitions above.
        await seedAuthBootstrapTopology(queryRunner);
    }

    private async runTable(queryRunner: QueryRunner, definition: SeedTableDefinition): Promise<void> {
        const postgres = queryRunner.connection?.options?.type === "postgres";
        const generated = postgres && definition.rows.length ? queryRunner.connection.getMetadata(definition.table).columns
            .filter(column => column.generationStrategy === "increment" && definition.rows.some(row => row[column.propertyName] !== undefined)) : [];
        for (const row of definition.rows) {
            try {
                const whereClause = definition.uniqueBy.reduce(
                    (acc, key) => ({ ...acc, [key as string]: row[key as string] }),
                    {} as Record<string, unknown>,
                );

                // 三引擎写法完全一致的存在性判断——不使用任何引擎专属的
                // upsert/ON CONFLICT/ON DUPLICATE KEY 语法（design.md Architecture 决策 2）。
                // 注：TypeORM 0.2.x 的 SelectQueryBuilder 没有 getExists() API（该方法是
                // 0.3.x 才引入的），这里用语义等价的 getCount() > 0 判断存在性。
                const existingCount = await queryRunner.manager
                    .createQueryBuilder()
                    .select("1")
                    .from(definition.table, "t")
                    .where(whereClause)
                    .getCount();

                if (existingCount > 0) {
                    continue; // Requirement 1.3：等价于现状 INSERT IGNORE 的幂等跳过
                }

                // deferredFields 声明的字段本次先写 null（见 seed-definitions.ts
                // 头注释：规避循环外键场景下 SQLite 的 FOREIGN KEY constraint
                // failed），全部表写入完成后由 patchDeferredFields() 补写真实值。
                const insertRow = definition.deferredFields?.length
                    ? { ...row, ...Object.fromEntries(definition.deferredFields.map((field) => [field, null])) }
                    : row;

                if (generated.length) {
                    // TypeORM normally omits generated PostgreSQL columns. Seed IDs are
                    // stable foreign-key targets even when a previous Setup rolled back.
                    await queryRunner.manager.createQueryBuilder().insert().into(definition.table, Object.keys(insertRow)).values(insertRow).execute();
                } else {
                    await queryRunner.manager.insert(definition.table, insertRow);
                }
            } catch (error) {
                // Requirement 3.3：错误信息必须指出具体原因（表名+记录内容），
                // Requirement 3.1：不吞掉、不继续处理该表剩余记录或后续表，包装后立即向上抛出
                throw new Error(
                    `种子数据写入失败：表 ${definition.table}，记录 ${JSON.stringify(row)}，原因：${error.message}`,
                );
            }
        }
        for (const column of generated) {
            const driver = queryRunner.connection.driver;
            const table = driver.escape(definition.table);
            const name = driver.escape(column.databaseName);
            await queryRunner.query(`SELECT setval(sequence, GREATEST(maximum, COALESCE(pg_sequence_last_value(sequence), 1)))
                FROM (SELECT pg_get_serial_sequence($1, $2)::regclass AS sequence, COALESCE(MAX(${name}), 1)::bigint AS maximum
                      FROM ${table}) AS seeded`, [definition.table, column.databaseName]);
        }
    }

    /**
     * 阶段二：对声明了 `deferredFields` 的表，把这些字段的真实值补写回去。
     * 只在记录当前这些字段仍为 `null`（首次插入时置的占位值）时才更新——
     * 幂等重入场景下（记录已存在、阶段一整体跳过了 insert）不应该覆盖
     * 已经存在的真实值。
     */
    private async patchDeferredFields(queryRunner: QueryRunner, definition: SeedTableDefinition): Promise<void> {
        const deferredFields = definition.deferredFields!;
        for (const row of definition.rows) {
            try {
                const whereClause = definition.uniqueBy.reduce(
                    (acc, key) => ({ ...acc, [key as string]: row[key as string] }),
                    {} as Record<string, unknown>,
                );
                const patchValues = Object.fromEntries(deferredFields.map((field) => [field, row[field as string]]));

                await queryRunner.manager
                    .createQueryBuilder()
                    .update(definition.table)
                    .set(patchValues)
                    .where(whereClause)
                    .andWhere(
                        deferredFields.map((field) => `${field as string} IS NULL`).join(" AND "),
                    )
                    .execute();
            } catch (error) {
                throw new Error(
                    `种子数据补写延迟字段失败：表 ${definition.table}，记录 ${JSON.stringify(row)}，原因：${error.message}`,
                );
            }
        }
    }
}
