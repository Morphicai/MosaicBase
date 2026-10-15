import type { TypeOrmModuleOptions } from "@nestjs/typeorm";

/**
 * mysql 分支的配置组装。
 *
 * 职责边界（design.md "方向 (a)：Database_Config_Factory" 一节）：只负责
 * 组装连接参数（host/port/username/password/database）和引擎专属调优参数
 * （连接池/keepalive/超时/重试等），不负责 `entities`（由调用方通过
 * `DatabaseConfigOptions.entities` 传入，在 database-config.factory.ts 里
 * 合并）、不负责 `logger`（同理，是 `DatabaseConfigOptions.logger` 可选
 * 字段，由 factory 在最外层合并）。
 *
 * `synchronize` 的值完全来自调用方传入的 `synchronize` 参数——本函数内部
 * 绝不读取 `DB_SYNCHRONIZE` 环境变量或任何 YAML 配置来决定这个值。三个服务
 * 现状对这个值的决策逻辑完全不同（optimus-api 按环境变量+环境区分默认值，
 * partner-service/marketing-service 硬编码 false），共享包假设一个通用
 * 逻辑会导致迁移后行为回归（Requirement 1.7）。未传时默认 false，这是最
 * 安全的默认值（Requirement 1.8）。
 *
 * 连接参数读取的环境变量名（`DATABASE_HOST`/`DATABASE_PORT`/
 * `DATABASE_USERNAME`/`DATABASE_PASSWORD`/`DATABASE_NAME`）与默认值取自
 * partner-service 现状实现——三个服务本来就共用同一套变量名，这不是本次
 * 新引入的命名约定。
 */
export function buildMysqlConfig(synchronize?: boolean, migrations?: TypeOrmModuleOptions["migrations"]): TypeOrmModuleOptions {
    return {
        type: "mysql",
        ...(migrations ? { migrations } : {}),
        host: process.env.DATABASE_HOST || "localhost",
        port: parseInt(process.env.DATABASE_PORT || "3306", 10),
        username: process.env.DATABASE_USERNAME || "root",
        password: process.env.DATABASE_PASSWORD,
        database: process.env.DATABASE_NAME || "optimus",
        keepConnectionAlive: true,
        connectTimeout: 60000, // 60秒连接超时
        timeout: 60000, // 60秒查询超时
        retryAttempts: 3, // 减少重试次数到 3 次
        retryDelay: 3000, // 每次重试间隔 3 秒
        extra: {
            // Keep object values as data, matching TypeORM's CVE-2025-60542 fix.
            stringifyObjects: true,
            // 容器化 MySQL 走宿主机端口转发（localhost:3306）时，闲置连接会被
            // 转发层静默掐断：服务端 processlist 里仍是 Sleep，客户端写入却永远
            // 无响应，池里整批死连接，恢复访问后连 SELECT 1 都超时。
            // 双保险：DATABASE_HOST 直连容器地址绕开转发层（见 CLAUDE.md
            // 启动要点）+ PoolKeepaliveService 池医生兜底。
            // 别配 maxIdle/idleTimeout 开 mysql2 自带的闲置回收——3.23.4 实测
            // 满池并发后回收器会把池搞挂（回收不完整,之后 checkout 永久排队),
            // 复现与结论见 pool-keepalive.service.ts 头注释。
            enableKeepAlive: true,
            keepAliveInitialDelay: 10000,
            connectionLimit: 10,
        },
        synchronize: synchronize ?? false,
    } as TypeOrmModuleOptions;
}
