import { Global, Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { DatabaseInitializerModule } from "../database/database-initializer.module";
import { CacheModule } from "../../system/cache/cache.module";
import { InitializationGuard } from "./initialization.guard";

/**
 * 初始化守卫模块
 *
 * 提供全局的 InitializationGuard，可以在任何模块中注入使用
 * 用于检查系统是否已初始化，并管理初始化状态缓存
 *
 * `CacheModule` 不是全局模块，`InitializationGuard` 注入了 `CACHE_SERVICE`，
 * 所以这里必须显式 import——这个模块和 `AppModule`（那边通过
 * `{provide: APP_GUARD, useClass: InitializationGuard}` 单独注册了一份）各自
 * import 同一个 `CacheModule`，Nest 按模块引用去重，两边拿到的是同一个
 * `CACHE_SERVICE` 单例，不会出现"各自一份缓存互不可见"的问题。
 */
@Global()
@Module({
    imports: [TypeOrmModule, DatabaseInitializerModule, CacheModule],
    providers: [InitializationGuard],
    exports: [InitializationGuard],
})
export class InitializationModule {}

