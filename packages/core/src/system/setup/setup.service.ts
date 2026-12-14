import { BOOTSTRAP_ADMIN_ROLE_ID } from "../../shared/database/seed-definitions";
import { BRAND_NAME } from "@mosaic-base/brand";
import { defaultSiteConfig } from "@mosaic-base/site-contract";
import { SiteEntity } from "../site/site.entity";
import { Injectable, Logger, BadRequestException, ConflictException, OnApplicationBootstrap, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectConnection } from "@nestjs/typeorm";
import { Connection, QueryRunner } from "typeorm";
import { genSalt, hash } from "bcryptjs";
import { readFileSync } from "fs";
import { join } from "path";
import { plainToClass } from "class-transformer";

import { DatabaseInitializerService, DatabaseInfo } from "../../shared/database/database-initializer.service";
import { InitializationGuard } from "../../shared/guards/initialization.guard";
import { UserEntity } from "../user/user.entity";
import { RoleEntity } from "../role/entities/role.entity";
import { InitializeSystemDto } from "./dto/initialize-system.dto";
import { SetupStatusDto } from "./dto/setup-status.dto";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { ServiceManifestService } from "../service-ops/manifest/service-manifest.service";
import { ServiceInstallReconcilerService } from "../service-ops/service-install-reconciler.service";
import { builtinSubapps } from "../service-ops/builtin-subapps.config";
import { ContentInstallationService } from "./content-installation.service";

/**
 * onboard 阶段 best-effort 触发（design.md Architecture 决策 8）对每个
 * `Builtin_Subapp` 的处理结果摘要。`status` 是简化的三态（不是
 * `ServiceInstallReconcilerService.InstallStatus` 全部五态）——onboard
 * 阶段只关心"这一项本轮处理成功了吗"，`ok` 覆盖 manifest 拉取+安装判断
 * 都未抛异常的情况（包含 install 未声明的 `not_declared`），`failed`
 * 覆盖抛出异常或行不存在的边界情况。
 */
export interface BuiltinSubappOnboardResult {
    key: string;
    status: "ok" | "failed";
    reason?: string;
}

@Injectable()
export class SetupService implements OnApplicationBootstrap {
    private readonly logger = new Logger(SetupService.name);
    private initializationInProgress = false;

    constructor(
        @InjectConnection() private readonly connection: Connection,
        private readonly configService: ConfigService,
        private readonly databaseInitializer: DatabaseInitializerService,
        private readonly initializationGuard: InitializationGuard,
        private readonly serviceRegistry: ServiceRegistryService,
        private readonly serviceManifest: ServiceManifestService,
        private readonly installReconciler: ServiceInstallReconcilerService,
        @Optional() private readonly contentInstallation?: ContentInstallationService,
    ) {}

    async onApplicationBootstrap(): Promise<void> {
        if (this.contentInstallation?.enabled) {
            const installed = await this.checkInitializationStatus();
            if (installed) await this.contentInstallation.seedExistingPortableInstallation(async () => {
                const site = await this.connection.getRepository(SiteEntity).findOne({ key: 'main' });
                const copy = site?.config.copy[site.config.defaultLanguage];
                return { siteName: copy?.name, siteDescription: copy?.description };
            });
            await this.contentInstallation.verify(Boolean(installed));
        }
    }

    /**
     * 获取系统状态（优化版本，快速响应，不阻塞）
     */
    async getStatus(): Promise<SetupStatusDto> {
        const status: SetupStatusDto = {
            isInitialized: false,
            databaseStatus: {
                connected: false,
            },
            apiStatus: {
                status: "ok",
                uptime: process.uptime(),
            },
            appVersion: this.getAppVersion(),
        };

        // 使用 Promise.race 设置超时，避免长时间阻塞
        const DB_CHECK_TIMEOUT = 2000; // 2秒超时
        let timeout: ReturnType<typeof setTimeout>;

        // 检查数据库连接（带超时）
        try {
            const dbCheckPromise = this.connection.query("SELECT 1");
            const timeoutPromise = new Promise((_, reject) =>
                timeout = setTimeout(() => reject(new Error("Database check timeout")), DB_CHECK_TIMEOUT),
            );

            await Promise.race([dbCheckPromise, timeoutPromise]);
            status.databaseStatus.connected = true;
        } catch (error) {
            status.databaseStatus.connected = false;
            status.databaseStatus.error = error.message || "Connection check failed";
            this.logger.warn("Database connection check failed:", error.message);
            // 数据库连接失败时，直接返回，不继续检查初始化状态
            return status;
        } finally {
            clearTimeout(timeout);
        }

        // 检查是否已初始化（带超时，简化查询）
        try {
            const initCheckPromise = this.checkInitializationStatus().then(async info => {
                if (this.contentInstallation?.enabled) await this.contentInstallation.verify(Boolean(info));
                return info;
            });
            const timeoutPromise = new Promise<never>((_resolve, reject) =>
                timeout = setTimeout(() => reject(new Error("Initialization status check timeout")), DB_CHECK_TIMEOUT),
            );

            const dbInfo = await Promise.race([initCheckPromise, timeoutPromise]);

            if (dbInfo) {
                status.isInitialized = true;
                status.systemInfo = {
                    schemaVersion: dbInfo.schema_version,
                    seedVersion: dbInfo.seed_version,
                    environment: dbInfo.environment,
                    initializedAt: dbInfo.initialized_at,
                };
            } else {
                status.isInitialized = false;
            }
        } catch (error) {
            this.logger.warn("Failed to check initialization status:", error.message);
            status.apiStatus.status = "unavailable";
            if (this.contentInstallation?.enabled) status.databaseStatus.error = error.message;
        } finally {
            clearTimeout(timeout);
        }

        return status;
    }

    /**
     * 检查初始化状态（优化版本，快速查询）
     */
    private async checkInitializationStatus(): Promise<DatabaseInfo | null> {
        // getInstallationState returns null for an absent installation record;
        // query failures must reach getStatus so they remain unavailable states.
        const currentEnv = this.getCurrentEnvironment();
        return this.databaseInitializer.getInstallationState(this.connection, currentEnv);
    }

    /**
     * 初始化系统
     *
     * 单个 `queryRunner`/事务包裹全流程（design.md Architecture 决策 4）：
     * 数据库建表+种子写入、管理员创建、系统信息设置、初始化信息记录四步
     * 共用同一个事务，任一步失败则整体回滚，不会出现"种子数据已 commit，
     * 管理员创建失败"这类部分成功的中间态（Requirement 3.1/3.2/3.4）。
     *
     * 每一步单独 try/catch 并记录 `currentStep` 步骤名，catch 块统一
     * `rollbackTransaction()` 后据此拼出"哪一步失败+具体原因"的错误消息
     * （Requirement 3.3），不再是笼统的 `系统初始化失败: ${error.message}`
     * （现状那种与真实原因无关、甚至可能是 `no such savepoint` 这类误导性
     * 报错）。
     *
     * `commitTransaction()`/`clearCache()` 之后追加 onboard 阶段
     * best-effort 触发（design.md Architecture 决策 8）：对每个已自动
     * 登记的 `Builtin_Subapp` 执行同步快路径（`fetchOne` +
     * `reconciler.reconcileOne`，复用 Discovery_Anchor/Requirement 5.2
     * 的实现），包在**独立于事务内 try/catch** 的一段 try/catch 里——
     * 任何异常只 `logger.warn`，绝不重新抛出，因为事务此刻已经 commit，
     * 这一步失败不代表安装向导失败（Requirement 8.2）。
     */
    async initializeSystem(dto: InitializeSystemDto): Promise<{ builtinSubapps: BuiltinSubappOnboardResult[] }> {
        if (this.initializationInProgress) throw new ConflictException('系统初始化正在进行，请稍后查看状态');
        this.initializationInProgress = true;
        let queryRunner: QueryRunner;
        let currentStep = "初始化数据库（建表+种子数据）";

        try {
            // Read persistent state directly; the five-second access cache must
            // not reopen an already completed anonymous installation endpoint.
            const installed = await this.databaseInitializer.getInstallationState(this.connection, this.getCurrentEnvironment());
            if (installed) throw new ConflictException('系统已初始化，不能再次执行安装');
            const contentId = this.contentInstallation?.enabled ? await this.contentInstallation.claim() : undefined;
            queryRunner = this.connection.createQueryRunner();
            await queryRunner.startTransaction();
            if (contentId) {
                await this.contentInstallation.lock(queryRunner);
                if (await this.checkInitializationStatus()) throw new ConflictException('系统已初始化，不能再次执行安装');
            }

            this.logger.log("🚀 Starting system initialization...");

            // 步骤 1: 初始化数据库（建表 + 种子数据，新签名只接收 queryRunner，
            // 不再自己开启/提交事务——事务边界统一收归到本方法）
            this.logger.log("📦 Step 1: Initializing database...");
            await this.databaseInitializer.initializeDatabase(queryRunner, !contentId);

            // 步骤 2: 创建管理员用户
            currentStep = "创建管理员用户";
            this.logger.log("👤 Step 2: Creating admin user...");
            const userId = await this.createAdminUser(queryRunner, dto);

            // 步骤 3: 设置系统信息
            currentStep = "设置系统信息";
            this.logger.log("⚙️  Step 3: Setting system information...");
            if (contentId) await this.contentInstallation.seed(contentId, dto);
            else await this.setSystemInfo(queryRunner, dto, userId);

            // 步骤 4: 记录初始化信息到 op_sys_database_info
            currentStep = "记录初始化信息";
            this.logger.log("📝 Step 4: Recording initialization info...");
            await this.recordInitializationInfo(queryRunner);

            await queryRunner.commitTransaction();

            // 清除初始化守卫的缓存，确保后续请求能获取到最新的初始化状态
            await this.initializationGuard.clearCache();

            this.logger.log("✅ System initialization completed successfully");
        } catch (error) {
            if (queryRunner?.isTransactionActive) await queryRunner.rollbackTransaction();
            if (error instanceof ConflictException) throw error;
            this.logger.error(`❌ System initialization failed at step "${currentStep}":`, error);
            throw new BadRequestException(`${currentStep}失败：${error.message}`);
        } finally {
            try { if (queryRunner) await queryRunner.release(); }
            finally { this.initializationInProgress = false; }
        }

        // onboard 阶段 best-effort 触发：事务已提交、缓存已清除之后才执行，
        // 独立于上面的 try/catch（决策 8）——网络失败不能让已经成功的
        // initializeSystem() 变成失败。
        const builtinSubappsResult = await this.onboardBuiltinSubapps();
        return { builtinSubapps: builtinSubappsResult };
    }

    /**
     * onboard 阶段 best-effort 触发（Requirement 8.1, 8.2, 8.3）。
     *
     * 遍历 `builtinSubapps()` 配置声明的每一项，先用 `getRawByKey()` 查
     * `ensureBuiltinSubappsRegistered()`（应用启动 `OnApplicationBootstrap`
     * 阶段，理论上早于 setup 阶段完成）已经登记好的行，再对该行调用
     * `fetchOne()` + `reconcileOne()` 同步快路径（与 Discovery_Anchor/
     * Requirement 5.2 复用同一实现）。
     *
     * 任何单项异常只 `logger.warn`，不重新抛出——本方法本身也不会抛出，
     * 调用方（`initializeSystem()`）在事务已提交后调用它，不需要额外包
     * try/catch。查不到行（理论上不应该发生，`ensureBuiltinSubappsRegistered()`
     * 应该已经跑过）时记录为失败状态，同样不抛异常。
     */
    private async onboardBuiltinSubapps(): Promise<BuiltinSubappOnboardResult[]> {
        const results: BuiltinSubappOnboardResult[] = [];
        for (const cfg of builtinSubapps()) {
            try {
                const row = await this.serviceRegistry.getRawByKey(cfg.key);
                if (!row) {
                    // 边界情况:理论上不应该发生(ensureBuiltinSubappsRegistered()
                    // 应该已经在应用启动阶段登记过),记录为失败而不是抛异常
                    this.logger.warn(`onboard: Builtin_Subapp ${cfg.key} 未找到已登记的服务行,跳过本轮处理`);
                    results.push({ key: cfg.key, status: "failed", reason: "服务行未登记" });
                    continue;
                }
                const manifestOutcome = await this.serviceManifest.fetchOne(row);
                if (manifestOutcome.kind === "applied" || manifestOutcome.kind === "unchanged") {
                    const fresh = await this.serviceRegistry.getRawByKey(cfg.key);
                    if (fresh) await this.installReconciler.reconcileOne(fresh);
                }
                results.push({ key: cfg.key, status: "ok" });
            } catch (error: any) {
                const reason = String(error?.message ?? error);
                this.logger.warn(`onboard: Builtin_Subapp ${cfg.key} 处理失败: ${reason}`);
                results.push({ key: cfg.key, status: "failed", reason });
            }
        }
        return results;
    }

    /**
     * 创建管理员用户
     *
     * 改为 `queryRunner.manager` API 调用，不再使用原生 MySQL 专属 SQL
     * （`INSERT ... VALUES (..., NOW(), NOW())`）。字符串表名 + camelCase
     * 属性名是这里的关键约束：`UserEntity`/`RoleEntity` 都已经用装饰器注册了
     * `@Entity("op_sys_user")`/`@Entity("op_sys_role")` 元数据（`user.module.ts`/
     * `role.module.ts` 通过 `TypeOrmModule.forFeature()` 引入），所以传入表名
     * 字符串时 TypeORM 仍然能查到对应的 entity metadata——此时 `where`/插入字段
     * 的 key 必须用 entity 属性名（camelCase，如 `fullName`/`phoneNum`），
     * 不是数据库列名（snake_case），这一点已经在任务 2.1
     * （`SeedRunnerService`，`uniqueBy` 全部用 camelCase）与任务 4.1
     * （`getInstallationState()`，`op_sys_database_info` 无 entity 时改用
     * `createQueryBuilder().where("info.environment = :environment", ...)`
     * 的具名参数写法而非对象字面量）验证过，本方法保持一致写法。
     *
     * `op_sys_user_role`（`UserRoleEntity`）同样有 entity 元数据（`user-role.entity.ts`
     * 匹配 app.module.ts 里全局 entities glob 加载模式，不依赖本文件是否
     * `import` 它），字段名同样是 camelCase 的 `userId`/`roleId`，写法与上面
     * 保持一致。
     */
    private async createAdminUser(queryRunner: QueryRunner, dto: InitializeSystemDto): Promise<number> {
        // 检查是否已存在该账号的用户（无论是否删除）
        const existingUser = await queryRunner.manager.findOne<UserEntity>("op_sys_user", {
            where: { account: dto.account },
        });

        if (existingUser) {
            this.logger.warn(`User with account '${dto.account}' already exists, skipping creation`);
            return Number(existingUser.id);
        }

        // 生成密码哈希
        const salt = await genSalt();
        const hashedPassword = await hash(dto.password, salt);

        // The initial super-admin also receives the editable Administrator role.
        const adminRole = await queryRunner.manager.findOne<RoleEntity>("op_sys_role", { where: { id: String(BOOTSTRAP_ADMIN_ROLE_ID) } });
        if (!adminRole) {
            throw new Error("管理员角色不存在，请先初始化数据库");
        }
        const roleId = adminRole.id;

        // 创建用户：create_date/update_date 用 JS 里的 new Date() 代替 SQL 的
        // NOW()（MySQL 专属函数，SQLite/PostgreSQL 需要显式传时间值，不能依赖默认值）
        const now = new Date();
        const insertResult = await queryRunner.manager.insert("op_sys_user", {
            account: dto.account,
            password: hashedPassword,
            salt,
            fullName: dto.fullName || "System administrator",
            email: dto.email || "",
            phoneNum: dto.phoneNum || "",
            status: 1,
            isDeleted: 1,
            type: 0,
            createDate: now,
            updateDate: now,
        });

        const userId = Number((insertResult.identifiers[0] as { id: string | number }).id);

        // 分配管理员角色
        await queryRunner.manager.insert("op_sys_user_role", { userId, roleId });

        this.logger.log(`✅ Admin user created: ${dto.account} (ID: ${userId})`);
        return userId;
    }

    /**
     * 设置系统信息
     *
     * 改为 `queryRunner.manager` API 调用，不再依赖 MySQL 专属的 `JSON_SET()`
     * 函数：先读出 `op_sys_database_info` 当前行的 `metadata` 字段（该列是
     * `simple-json` 类型，但 `op_sys_database_info` 没有对应注册的 entity
     * class，`manager` 在无 entity metadata 时不会自动应用列的
     * JSON.parse/JSON.stringify 逻辑——已用内存 SQLite 验证：无 entity 时
     * `getRawOne()` 拿到的 `metadata` 是原始字符串，`manager.update()` 直传
     * JS 对象会因未序列化而在驱动层报错），所以这里手动
     * `JSON.parse`/合并字段/`JSON.stringify` 后整体写回。
     *
     * `op_sys_document`（`DocumentEntity`）有注册的 entity metadata，
     * `manager.update()` 的 criteria/更新字段的 key 因此必须用 camelCase
     * 属性名（`docKey`/`userId`），与 `createAdminUser()` 保持一致的写法。
     */
    private async setSystemInfo(queryRunner: QueryRunner, dto: InitializeSystemDto, userId: number): Promise<void> {
        // 更新 op_sys_database_info 表的 metadata 字段，添加站点信息
        const currentEnv = this.getCurrentEnvironment();

        const currentRow = await queryRunner.manager
            .createQueryBuilder()
            .select("metadata")
            .from("op_sys_database_info", "info")
            .where("info.environment = :environment", { environment: currentEnv })
            .getRawOne<{ metadata: string | null }>();

        const existingMetadata: Record<string, unknown> =
            currentRow?.metadata != null ? JSON.parse(currentRow.metadata) : {};

        const mergedMetadata = {
            ...existingMetadata,
            siteName: dto.siteName || BRAND_NAME,
            siteDescription: dto.siteDescription || "",
            initializedBy: dto.account,
            initializedAt: new Date().toISOString(),
        };

        await queryRunner.manager.update(
            "op_sys_database_info",
            { environment: currentEnv },
            { metadata: JSON.stringify(mergedMetadata) },
        );

        // 站点名称与描述属于可运营文案，按语言存放；Setup 写入的是默认语言那一份。
        // 未填写时沿用 `defaultSiteConfig()` 的默认值，保证「全新安装的语言基线」
        // （site-configuration delta）：默认语言与启用语言都已就位，未被填写的
        // 其他语言无需额外迁移即可回退展示。
        const site = defaultSiteConfig(process.env.SITE_PUBLIC_URL || "http://localhost:8086");
        const copy = site.copy[site.defaultLanguage];
        copy.name = dto.siteName || copy.name;
        copy.description = dto.siteDescription || copy.description;
        await queryRunner.manager.save(SiteEntity, { key: "main", config: site, updatedBy: String(userId) });

        this.logger.log("✅ System information updated");
    }

    /**
     * 记录初始化信息到 op_sys_database_info 表
     *
     * 从 `DatabaseInitializerService.recordInitializationInfo()`（原生
     * MySQL 专属 `INSERT ... ON DUPLICATE KEY UPDATE` 写法）迁移改造而来，
     * 作为 `initializeSystem()` 事务流程的最后一步（任务 5.3），改为
     * `queryRunner.manager` API：先查询当前环境的记录是否已存在，存在则
     * `manager.update()`，不存在则 `manager.insert()`——这是等价于
     * `INSERT ... ON DUPLICATE KEY UPDATE` 的跨引擎写法（三引擎写法一致，
     * 不依赖任何引擎专属 upsert 语法，与 `SeedRunnerService.runTable()`
     * 判断记录存在性的方式保持一致，见 Architecture 决策 2）。
     *
     * `op_sys_database_info` 没有注册 entity（与 `setSystemInfo()` 里
     * 操作该表时的情况相同），`manager.insert()`/`manager.update()` 的
     * 字段 key 必须用数据库真实列名（snake_case：`schema_version`/
     * `seed_version`/`node_env`/`app_version`/`initialization_source`/
     * `metadata`），`metadata` 需要手动 `JSON.stringify`（无 entity 时
     * `manager` 不会自动应用列的 JSON 序列化逻辑，任务 5.2 已验证过这一点）。
     *
     * `schema_version`/`seed_version` 的当前值通过
     * `DatabaseInitializerService` 暴露的 `currentSchemaVersion`/
     * `currentSeedVersion` public getter 读取，不在 `SetupService` 里
     * 另外维护一份重复的版本号字面量常量（这两个值的唯一权威来源仍然是
     * `DatabaseInitializerService`，避免升级版本号时漏改一处）。
     */
    private async recordInitializationInfo(queryRunner: QueryRunner): Promise<void> {
        const currentEnv = this.getCurrentEnvironment();
        const appVersion = this.getAppVersion();
        const dbName = this.configService.get("db.mysql.database");
        const dbHost = this.configService.get("db.mysql.host");
        const schemaVersion = this.databaseInitializer.currentSchemaVersion;
        const seedVersion = this.databaseInitializer.currentSeedVersion;

        const metadata = {
            initialized_by: "SetupService",
            timestamp: new Date().toISOString(),
            config: {
                database: dbName,
                host: dbHost,
            },
            versions: {
                schema: schemaVersion,
                seed: seedVersion,
                app: appVersion,
            },
        };

        this.logger.log(`   Recording initialization info for environment: ${currentEnv}`);
        this.logger.log(`   Schema Version: ${schemaVersion}`);
        this.logger.log(`   Seed Version: ${seedVersion}`);
        this.logger.log(`   App Version: ${appVersion}`);

        // 三引擎写法完全一致的存在性判断，与 SeedRunnerService.runTable() 的
        // 判断方式保持同一原则（design.md Architecture 决策 2），但这里不能
        // 复用它的 getCount() 写法：`getCount()`/`computeCountExpression()`
        // 内部要读 `this.expressionMap.mainAlias.metadata.primaryColumns`，
        // 这要求传入的表名对应一个已注册的 entity。`op_sys_database_info`
        // 没有注册 entity（本方法与 setSystemInfo() 里操作该表的情况相同），
        // 传裸字符串表名调 getCount() 会直接抛
        // `TypeORMError: Cannot get entity metadata for the given alias
        // "info"`——已用真实内存 SQLite 连接复现确认（这是 Property 3
        // 属性测试暴露出的真实生产 bug，SeedRunnerService.runTable() 之所以
        // 用 getCount() 没有踩这个坑，是因为它操作的通用种子表全部都有
        // 对应注册的 entity class）。改用 getRawOne()（与
        // `getInstallationState()`/`setSystemInfo()` 读取该表当前行时用的
        // 方式一致，不依赖 entity metadata）判断是否存在，语义完全等价。
        const existingRow = await queryRunner.manager
            .createQueryBuilder()
            .select("1", "exists_flag")
            .from("op_sys_database_info", "info")
            .where("info.environment = :environment", { environment: currentEnv })
            .getRawOne();

        if (existingRow) {
            await queryRunner.manager.update(
                "op_sys_database_info",
                { environment: currentEnv },
                {
                    schema_version: schemaVersion,
                    seed_version: seedVersion,
                    app_version: appVersion,
                    metadata: JSON.stringify(metadata),
                },
            );
        } else {
            await queryRunner.manager.insert("op_sys_database_info", {
                schema_version: schemaVersion,
                seed_version: seedVersion,
                environment: currentEnv,
                node_env: process.env.NODE_ENV || "development",
                app_version: appVersion,
                initialization_source: "auto",
                metadata: JSON.stringify(metadata),
            });
        }

        this.logger.log(`   ✅ Environment '${currentEnv}' record created/updated in op_sys_database_info`);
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
     * 获取应用版本
     */
    private getAppVersion(): string {
        try {
            const packagePath = join(__dirname, "../../../package.json");
            const packageJson = JSON.parse(readFileSync(packagePath, "utf8"));
            return packageJson.version || "0.0.1";
        } catch (error) {
            this.logger.warn("Could not read app version from package.json");
            return "0.0.1";
        }
    }
}
