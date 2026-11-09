/**
 * 子服务消费跨服务缓存能力的样板——真实微服务接入时抄的就是这几行。
 *
 * 不直接 `new RemoteCacheService(...)`，走 `CacheFactory` + `CACHE_PROVIDER=remote`，
 * 这样业务代码和"以后换回本地 memory/redis"之间没有任何耦合，只是一个环境变量。
 *
 * serviceKey 是隔离的全部来源：不同 serviceKey 对应不同命名空间前缀。
 * demo 用 order-service / marketing-service 两个已登记身份验证互不可见。
 */
import { CacheFactory } from "../../packages/cache-contract/dist/index.js";
import "../../packages/cache-remote/dist/index.js"; // 副作用 import：自注册为 "remote"

export function createServiceCache(baseUrl, serviceKey) {
    return new CacheFactory({
        provider: "remote",
        providerConfig: {
            baseUrl,
            serviceKey,
            serviceTokenSecret: process.env.SERVICE_TOKEN_SECRET,
        },
    }).create();
}
