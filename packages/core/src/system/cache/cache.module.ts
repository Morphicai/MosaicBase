import { Global, Module } from "@nestjs/common";
import { ICacheService } from "@mosaic-base/cache-contract";
import { Connection } from "typeorm";
import { AuthModule } from "../auth/auth.module";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { ATOMIC_CACHE_SERVICE, CACHE_SERVICE } from "./cache.constants";
import { createAtomicCacheServiceFromEnv, createCacheServiceFromEnv } from "./cache.factory";
import { CacheServiceController } from "./cache-service.controller";

/**
 * `cache-provider-abstraction` spec 任务 12 的最小装配：读取 `CACHE_PROVIDER`
 * 环境变量创建一个可通过 DI 取到的 `ICacheService` 单例（实际组装逻辑见
 * `cache.factory.ts`，抽成独立函数是为了能脱离 NestJS DI 容器直接单测）；
 * 随后新增的 `CacheServiceController` 把这个**同一个本地实例**再暴露成一个
 * 跨服务的 HTTP 能力，供 partner-service/marketing-service 等 L2 服务经
 * `@mosaic-base/cache-remote` 消费——这两件事共用一个模块，因为暴露的是同一份
 * 本地实例，不是两套东西。
 *
 * mosaic-core 自己也是这个能力的消费者之一：`InitializationGuard`
 * （`shared/guards/initialization.guard.ts`）把手写的 5 秒 TTL 布尔缓存
 * 换成了 `CACHE_SERVICE.get/set/delete`——这是 L1 能力"给 L1 自己用"，走的
 * 是本地 `ICacheService` 实例，不经过 HTTP，符合 §10.2。
 *
 * 不改造的是各 controller 里手写的限频 `Map`（9 处）——限流要的是"读到即
 * 原子自增"，`ICacheService` 的 get/set 不是原子操作，硬套会有竞态，这属于
 * 后续独立的 Spec（`rate-limit-provider-abstraction`）范围，两者是不同的
 * 能力语义，不能混用同一套接口。`server-sdk` 的 introspect 缓存、
 * `mosaic-portal` 的路由表缓存同理暂不迁移，不在本次范围内。
 *
 * `AuthModule`/`ServiceOpsModule` 是 `CacheServiceController` 上
 * `ServiceGrantGuard` 的依赖（`ServiceTokenService`/`ServiceRegistryService`），
 * 抄的是 `user-profile-query.module.ts` 的写法——两个都要显式 import，
 * 少一个只有真起进程才会报错，tsc/单测都发现不了。
 */
@Global()
@Module({
    imports: [AuthModule, ServiceOpsModule],
    controllers: [CacheServiceController],
    providers: [
        {
            provide: CACHE_SERVICE,
            useFactory: (): ICacheService => createCacheServiceFromEnv(),
        },
        {
            provide: ATOMIC_CACHE_SERVICE,
            inject: [Connection],
            useFactory: (connection: Connection): ICacheService => createAtomicCacheServiceFromEnv(connection),
        },
    ],
    exports: [CACHE_SERVICE, ATOMIC_CACHE_SERVICE],
})
export class CacheModule {}
