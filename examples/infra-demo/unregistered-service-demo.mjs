/**
 * 模拟一个从未登记进服务目录的调用方——用来证明"未授权必须被拒绝，
 * 而不是被静默放行"这条(Requirement 11.2/11.3)。
 *
 * serviceKey 可以随便编：`getServiceToken()` 是本地签发，不需要平台在线就能签出
 * 一个"看起来合法"的 token；真正的拒绝发生在 mosaic-core 那一侧的
 * `ServiceGrantGuard`——它去查服务目录时查不到这个 key，判定为未登记/已下线。
 */
import { CacheFactory } from "../../packages/cache-contract/dist/index.js";
import "../../packages/cache-remote/dist/index.js";

export function createUnregisteredServiceCache(baseUrl) {
    return new CacheFactory({
        provider: "remote",
        providerConfig: {
            baseUrl,
            serviceKey: "totally-unregistered-service",
            serviceTokenSecret: process.env.SERVICE_TOKEN_SECRET,
        },
    }).create();
}
