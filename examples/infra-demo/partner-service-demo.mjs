/**
 * 模拟 partner-service 消费跨服务缓存能力——真实微服务接入时抄的就是这几行。
 *
 * 不直接 `new RemoteCacheService(...)`，走 `CacheFactory` + `CACHE_PROVIDER=remote`，
 * 这样业务代码和"以后换回本地 memory/redis"之间没有任何耦合，只是一个环境变量。
 */
import { CacheFactory } from "../../packages/cache-contract/dist/index.js";
import "../../packages/cache-remote/dist/index.js"; // 副作用 import：自注册为 "remote"

export function createPartnerServiceCache(baseUrl) {
    return new CacheFactory({
        provider: "remote",
        providerConfig: {
            baseUrl,
            serviceKey: "partner-service",
            serviceTokenSecret: process.env.SERVICE_TOKEN_SECRET,
        },
    }).create();
}
