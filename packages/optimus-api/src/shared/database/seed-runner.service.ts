import { Injectable, Logger } from "@nestjs/common";
import { QueryRunner } from "typeorm";
import { SEED_DEFINITIONS, SeedTableDefinition } from "./seed-definitions";

/**
 * Seed_Runner：种子数据写入组件（onboarding-seed-abstraction spec，Requirement 1.1/1.3/3.1/3.3）。
 *
 * 按 `SEED_DEFINITIONS` 顺序逐表写入。对每条记录先用 `uniqueBy` 字段判断是否已存在，
 * 存在则跳过（等价于现状 `INSERT IGNORE` 的幂等行为），不存在则插入。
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
     */
    async run(queryRunner: QueryRunner): Promise<void> {
        for (const definition of SEED_DEFINITIONS) {
            await this.runTable(queryRunner, definition);
        }
    }

    private async runTable(queryRunner: QueryRunner, definition: SeedTableDefinition): Promise<void> {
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

                await queryRunner.manager.insert(definition.table, row);
            } catch (error) {
                // Requirement 3.3：错误信息必须指出具体原因（表名+记录内容），
                // Requirement 3.1：不吞掉、不继续处理该表剩余记录或后续表，包装后立即向上抛出
                throw new Error(
                    `种子数据写入失败：表 ${definition.table}，记录 ${JSON.stringify(row)}，原因：${error.message}`,
                );
            }
        }
    }
}
