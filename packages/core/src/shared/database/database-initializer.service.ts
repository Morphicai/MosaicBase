import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Connection, QueryRunner, Table } from "typeorm";
import { SeedRunnerService } from "./seed-runner.service";
import { BOOTSTRAP_DATA_REVISION } from "./seed-definitions";

export interface DatabaseInfo {
    id?: number;
    schema_version: string;
    seed_version: string;
    environment: string;
    initialized_at?: Date;
    last_updated_at?: Date;
    node_env: string;
    app_version: string;
    initialization_source: string;
    metadata?: any;
}

@Injectable()
export class DatabaseInitializerService {
    private readonly logger = new Logger(DatabaseInitializerService.name);
    private readonly CURRENT_SCHEMA_VERSION = "2025-10-30";

    constructor(
        private readonly configService: ConfigService,
        private readonly seedRunner: SeedRunnerService,
    ) {}

    /**
     * 当前 schema 版本号，对外暴露为 public getter 供 `SetupService.recordInitializationInfo()`
     * 读取（任务 5.3），避免在两处维护两份版本号字面量。
     */
    get currentSchemaVersion(): string {
        return this.CURRENT_SCHEMA_VERSION;
    }

    /**
     * 当前种子数据版本号，用途同上。
     */
    get currentSeedVersion(): string {
        return BOOTSTRAP_DATA_REVISION;
    }

    /**
     * 检查数据库是否需要初始化
     * 判断依据：op_sys_database_info 表是否存在或强制初始化
     */
    async shouldInitializeDatabase(connection: Connection, forceInit = false): Promise<boolean> {
        // queryRunner 必须无条件 release：这个方法在启动路径被调用,漏一个连接
        // 就是池里永久少一个
        const queryRunner = connection.createQueryRunner();
        try {
            const currentEnv = this.getCurrentEnvironment();
            const dbName = this.configService.get("db.mysql.database");

            this.logger.log(`Checking initialization for environment: ${currentEnv}, database: ${dbName}`);

            // 1. E2E 环境：检查数据库名称规范
            if (currentEnv === "e2e") {
                if (!dbName?.endsWith("_e2e")) {
                    this.logger.warn(`E2E environment should use database name ending with '_e2e', current: ${dbName}`);
                }
            }

            // 2. 强制初始化
            if (forceInit) {
                this.logger.log(`Force initialization requested for ${currentEnv} environment`);
                return true;
            }

            // 3. 检查 op_sys_database_info 表是否存在且有当前环境记录
            //    委托给 getInstallationState() 单点判定（三引擎通用 API，
            //    不再使用 MySQL 专属的 information_schema.tables 查询）
            const installationState = await this.getInstallationState(connection, currentEnv);
            const hasInfoTable = installationState !== null;

            // 4. op_sys_database_info 表不存在 - 需要初始化
            if (!hasInfoTable) {
                this.logger.log(`op_sys_database_info table does not exist, initialization required`);
                return true;
            }

            // 5. op_sys_database_info 表已存在 - 不需要初始化
            this.logger.log(`op_sys_database_info table exists, skipping initialization`);
            return false;
        } catch (error) {
            this.logger.error("Error checking database initialization status:", error);
            // 检查失败时，根据环境决定默认行为
            const currentEnv = this.getCurrentEnvironment();
            const shouldInit = currentEnv === "e2e" || currentEnv === "development";
            this.logger.log(
                `Check failed, defaulting to ${shouldInit ? "initialize" : "skip"} for ${currentEnv} environment`,
            );
            return shouldInit;
        } finally {
            await queryRunner.release();
        }
    }

    /**
     * 确保 op_sys_database_info 表存在（独立、显式的建表步骤）
     *
     * 三引擎通用 API（`hasTable`/`createTable`），不依赖种子文件里隐式
     * 内嵌的 `CREATE TABLE` 语句。已存在则直接返回；不存在则按现状真实
     * DDL（见 db/mosaic-minimal.sql）对齐的列定义建表。`metadata` 列
     * 使用 TypeORM 可移植类型 `simple-json`（不用 MySQL 原生 `json` 类型，
     * Architecture 决策 3）。
     */
    async ensureDatabaseInfoTable(queryRunner: QueryRunner): Promise<void> {
        const exists = await queryRunner.hasTable("op_sys_database_info");
        if (exists) {
            return;
        }

        const timestamp = queryRunner.connection.options.type === "postgres" ? "timestamp" : "datetime";
        await queryRunner.createTable(
            new Table({
                name: "op_sys_database_info",
                columns: [
                    {
                        // 用 "integer"（不是 "bigint"）：op_sys_database_info 每个环境
                        // 只有一行，永远不会接近 int 范围上限，选 "integer" 是为了三引擎
                        // 可移植——本表是用 `queryRunner.createTable()` 直接建的，不经过
                        // entity 装饰器，因此不会被 `fixupSqliteAutoIncrementPrimaryKeyTypes()`
                        // 修复（该修复只处理 entity 的 `MetadataArgsStorage`，见
                        // `@mosaic-base/database-config` 里的头注释）。SQLite 的 AUTOINCREMENT
                        // 只允许加在字面类型正好是 INTEGER 的主键列上，"bigint" 在这里会
                        // 让 SQLite 建表直接报错——已用真实内存 SQLite 连接验证过
                        // （建表失败：AUTOINCREMENT is only allowed on an INTEGER PRIMARY KEY）。
                        name: "id",
                        type: "integer",
                        isPrimary: true,
                        isGenerated: true,
                        generationStrategy: "increment",
                    },
                    {
                        name: "schema_version",
                        type: "varchar",
                        length: "50",
                        isNullable: false,
                    },
                    {
                        name: "seed_version",
                        type: "varchar",
                        length: "50",
                        isNullable: false,
                    },
                    {
                        name: "environment",
                        type: "varchar",
                        length: "20",
                        isNullable: false,
                        isUnique: true,
                    },
                    {
                        name: "initialized_at",
                        type: timestamp,
                        isNullable: false,
                        default: "CURRENT_TIMESTAMP",
                    },
                    {
                        name: "last_updated_at",
                        type: timestamp,
                        isNullable: false,
                        default: "CURRENT_TIMESTAMP",
                        onUpdate: "CURRENT_TIMESTAMP",
                    },
                    {
                        name: "node_env",
                        type: "varchar",
                        length: "20",
                        isNullable: false,
                        default: "''",
                    },
                    {
                        name: "app_version",
                        type: "varchar",
                        length: "50",
                        isNullable: false,
                        default: "''",
                    },
                    {
                        name: "initialization_source",
                        type: "varchar",
                        length: "100",
                        isNullable: false,
                        default: "'auto'",
                    },
                    {
                        // 用 "text"（不是 "simple-json"）：`"simple-json"` 是 TypeORM
                        // entity-metadata 层面的便利类型，只有列来自 `@Column({ type:
                        // "simple-json" })` 装饰器（即 `ColumnMetadata` 实例）时，driver 的
                        // `normalizeType()` 才会把它翻译成真正的 SQL 类型（`AbstractSqliteDriver`
                        // 翻译成 "text"）。但本表是用 `queryRunner.createTable(new
                        // Table({...}))` 直接建的裸 `TableColumn`，TypeORM 对这种非
                        // entity 来源的列改走 `createFullType()`，该函数把 `column.type`
                        // 原样拼进 DDL 字符串，不做任何别名翻译。`"simple-json"` 内含短横线，
                        // SQLite 会把它解析成减法表达式 `simple - json`，导致建表直接报
                        // `near "-": syntax error`——已用真实内存 SQLite 连接验证过。
                        // 本列的读写本来就是手动 `JSON.parse`/`JSON.stringify`（见
                        // `SetupService.setSystemInfo()`/`recordInitializationInfo()`
                        // 头注释：`op_sys_database_info` 没有注册 entity，`manager` 不会
                        // 自动应用列的 JSON 序列化逻辑），因此声明为 "text" 即可，语义上
                        // 与 "simple-json" 最终生成的物理列类型完全一致。
                        name: "metadata",
                        type: "text",
                        isNullable: true,
                    },
                ],
            }),
            true, // ifNotExist
        );
    }

    /**
     * Installation_State 计算：仅依据 op_sys_database_info 表是否存在
     * 且能查到当前环境记录，不参考任何其它表的内容或种子执行的中间状态。
     *
     * 使用三引擎通用 API（`hasTable`/`createQueryBuilder`），不依赖
     * MySQL 专属的 `information_schema.tables` 查询。queryRunner 必须
     * 无条件 release：对齐 `getDatabaseInitializationStatus()` 上方注释
     * 强调的连接池泄漏教训。
     */
    async getInstallationState(connection: Connection, environment: string): Promise<DatabaseInfo | null> {
        const queryRunner = connection.createQueryRunner();
        try {
            const hasTable = await queryRunner.hasTable("op_sys_database_info");
            if (!hasTable) {
                return null;
            }

            const result = await queryRunner.manager
                .createQueryBuilder()
                .select("*")
                .from("op_sys_database_info", "info")
                .where("info.environment = :environment", { environment })
                .getRawOne();

            return result ?? null;
        } finally {
            await queryRunner.release();
        }
    }

    /**
     * 初始化数据库
     *
     * 职责收缩为"接收调用方传入的 queryRunner，在这个 queryRunner 上执行建表+种子写入"
     * （design.md Architecture 决策 4）：不再自己 createQueryRunner()/startTransaction()/
     * commitTransaction()/rollbackTransaction()/release()，事务的开启、提交、回滚统一收归
     * 给调用方（`SetupService.initializeSystem()`，任务 5.3）。
     *
     * 依次调用 ensureDatabaseInfoTable(queryRunner) → SeedRunnerService.run(queryRunner)。
     * 不再调用 executeSeedData()/recordInitializationInfo()——后者被移到调用方
     * （`SetupService`）作为整个事务流程的最后一步（任务 5.3），本方法不负责调用它。
     */
    async initializeDatabase(queryRunner: QueryRunner, seedPlatformContent = true): Promise<void> {
        this.logger.log("🚀 Starting database initialization...");

        // 步骤 1: 确保 op_sys_database_info 表存在（独立、显式的建表步骤）
        this.logger.log("📦 Step 1: Ensuring op_sys_database_info table exists...");
        await this.ensureDatabaseInfoTable(queryRunner);

        // 步骤 2: 执行种子数据（引擎无关的 TypeORM 编程式写入）
        this.logger.log("🌱 Step 2: Running seed data...");
        if (seedPlatformContent) await this.seedRunner.run(queryRunner);
        else await this.seedRunner.run(queryRunner, { includeContent: false });

        this.logger.log("✅ Database initialization (table + seed) completed successfully");
    }

    /**
     * 获取当前环境
     */
    private getCurrentEnvironment(): string {
        const nodeEnv = process.env.NODE_ENV;

        if (nodeEnv === "e2e" || process.env.TEST_MODE === "true") {
            return "e2e";
        }

        return nodeEnv || "development";
    }

    /**
     * 验证初始化环境安全性
     */
    async validateInitializationSafety(
        forceInit = false,
    ): Promise<{ safe: boolean; warnings: string[]; errors: string[] }> {
        const warnings: string[] = [];
        const errors: string[] = [];
        const currentEnv = this.getCurrentEnvironment();
        const dbName = this.configService.get("db.mysql.database");

        // E2E环境：数据库名称必须以 _e2e 结尾
        if (currentEnv === "e2e") {
            if (!dbName?.endsWith("_e2e")) {
                errors.push('E2E environment requires database name to end with "_e2e"');
            }
            this.logger.log(`E2E database: ${dbName}`);
        }

        // 生产环境：只有明确要求才初始化
        if (currentEnv === "production") {
            if (!forceInit && process.env.ALLOW_PROD_INIT !== "true") {
                errors.push("Production database initialization requires ALLOW_PROD_INIT=true or explicit force flag");
            }
            this.logger.log(`Production database: ${dbName}`);
        }

        // 其他环境的建议
        if (currentEnv !== "e2e" && currentEnv !== "production") {
            this.logger.log(`${currentEnv} database: ${dbName}`);
            if (forceInit) {
                warnings.push(`Force initialization requested for ${currentEnv} environment`);
            }
        }

        return {
            safe: errors.length === 0,
            warnings,
            errors,
        };
    }

    /**
     * 获取数据库初始化状态
     */
    async getDatabaseInitializationStatus(connection: Connection): Promise<DatabaseInfo | null> {
        // 初始化守卫每 5s 缓存过期就调一次这里。委托给 getInstallationState()
        // 单点判定（三引擎通用 API，queryRunner 的创建/release 由该方法内部
        // 无条件处理，对齐此前强调的连接池泄漏教训）
        try {
            const currentEnv = this.getCurrentEnvironment();
            return await this.getInstallationState(connection, currentEnv);
        } catch (error) {
            this.logger.warn("Could not get database initialization status:", error.message);
            return null;
        }
    }
}
