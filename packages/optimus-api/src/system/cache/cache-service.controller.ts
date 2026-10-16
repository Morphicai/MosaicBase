import { BadRequestException, Body, Controller, Inject, Post, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { buildCacheKey, CacheSerializationError, ICacheService } from "@mosaic-base/cache-contract";
import { ServiceAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireGrant } from "../../shared/decorators/require-grant.decorator";
import { CurrentService, ServiceContext } from "../../shared/decorators/current-service.decorator";
import { ServiceGrantGuard } from "../../shared/guards/service-grant.guard";
import { ResultData } from "../../shared/utils/result";
import { CACHE_SERVICE } from "./cache.constants";
import { CacheKeyDto, CacheSetDto, CacheSetManyDto } from "./dto/cache-service.dto";

/**
 * 跨服务缓存能力。**服务对服务**的接口，不给浏览器用。
 *
 * 把 optimus-api 自己在跑的本地 `ICacheService` 实例（`CacheModule` 装配出的
 * 那一个，`memory` 或 `redis`）暴露给 partner-service/marketing-service 等
 * L2 服务，让它们不用各自实例化、各自管连接信息/环境变量——那些只有
 * optimus-api 这一处需要关心（详见 `docs/history/legacy-specs/cache-provider-abstraction/`
 * 之后的架构讨论）。
 *
 * 隔离机制：最终存储的 namespace 是 `buildCacheKey(callerServiceKey, 调用方传的 namespace)`，
 * `callerServiceKey` 取自 `@CurrentService()`——它由 `ServiceGrantGuard` 校验
 * service token 后查服务目录得到，**不是请求体里的字段**，调用方伪造不了别人的前缀。
 *
 * 两道门，和 `user-profile-query` 同一范式：
 * 1. `@ServiceAuth()` —— 只认 service token
 * 2. `@RequireGrant("cache:read"|"cache:write")` + `ServiceGrantGuard` —— grants 每次从服务目录现读
 *
 * `healthCheck()` 不在这里暴露：那是 optimus-api 自己的运维关注点，不是
 * L2 消费方需要的能力。
 */
@ApiTags("跨服务缓存")
@Controller("service/cache")
@UseGuards(ServiceGrantGuard)
export class CacheServiceController {
    constructor(@Inject(CACHE_SERVICE) private readonly cache: ICacheService) {}

    @Post("get")
    @ServiceAuth()
    @RequireGrant("cache:read")
    @ApiOperation({ summary: "读取一条缓存" })
    async get(@CurrentService() service: ServiceContext, @Body() body: CacheKeyDto): Promise<ResultData> {
        const ns = this.scopedNamespace(service, body.namespace);
        return ResultData.ok(await this.cache.get(ns, body.key));
    }

    @Post("has")
    @ServiceAuth()
    @RequireGrant("cache:read")
    @ApiOperation({ summary: "判断一条缓存是否存在且未过期" })
    async has(@CurrentService() service: ServiceContext, @Body() body: CacheKeyDto): Promise<ResultData> {
        const ns = this.scopedNamespace(service, body.namespace);
        // 不能直接 `ResultData.ok(await this.cache.has(...))`——`ResultData` 构造函数
        // 内部是 `data || null`，返回值恰好是 `false` 时会被这个 `||` 坍缩成 `null`，
        // 客户端收到的 `data` 就不是布尔值了。包一层对象规避（`get()`/`ttl()` 本来就是
        // 返回对象而不是裸值，`has()` 现在改成一样的形状，不是特例）。
        return ResultData.ok({ exists: await this.cache.has(ns, body.key) });
    }

    @Post("ttl")
    @ServiceAuth()
    @RequireGrant("cache:read")
    @ApiOperation({ summary: "查询一条缓存的剩余存活秒数" })
    async ttl(@CurrentService() service: ServiceContext, @Body() body: CacheKeyDto): Promise<ResultData> {
        const ns = this.scopedNamespace(service, body.namespace);
        return ResultData.ok(await this.cache.ttl(ns, body.key));
    }

    @Post("set")
    @ServiceAuth()
    @RequireGrant("cache:write")
    @ApiOperation({ summary: "写入一条缓存" })
    async set(@CurrentService() service: ServiceContext, @Body() body: CacheSetDto): Promise<ResultData> {
        const ns = this.scopedNamespace(service, body.namespace);
        await this.setOrThrow(ns, body.key, body.value, body.ttlSeconds);
        return ResultData.ok(null);
    }

    @Post("set-many")
    @ServiceAuth()
    @RequireGrant("cache:write")
    @ApiOperation({ summary: "批量写入缓存" })
    async setMany(@CurrentService() service: ServiceContext, @Body() body: CacheSetManyDto): Promise<ResultData> {
        for (const entry of body.entries) {
            const ns = this.scopedNamespace(service, entry.namespace);
            await this.setOrThrow(ns, entry.key, entry.value, entry.ttlSeconds);
        }
        return ResultData.ok(null);
    }

    @Post("delete")
    @ServiceAuth()
    @RequireGrant("cache:write")
    @ApiOperation({ summary: "删除一条缓存" })
    async delete(@CurrentService() service: ServiceContext, @Body() body: CacheKeyDto): Promise<ResultData> {
        const ns = this.scopedNamespace(service, body.namespace);
        await this.cache.delete(ns, body.key);
        return ResultData.ok(null);
    }

    /** `CacheSerializationError` 是调用方传了不可 JSON 序列化的值，属于请求本身的问题，映射成 400 而不是 500 */
    private async setOrThrow(namespace: string, key: string, value: unknown, ttlSeconds?: number): Promise<void> {
        try {
            await this.cache.set(namespace, key, value, ttlSeconds !== undefined ? { ttlSeconds } : undefined);
        } catch (error) {
            if (error instanceof CacheSerializationError) {
                throw new BadRequestException(error.message);
            }
            throw error;
        }
    }

    private scopedNamespace(service: ServiceContext, callerNamespace: string): string {
        return buildCacheKey(service.key, callerNamespace);
    }
}
