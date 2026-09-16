/** 同 partner-service-demo.mjs，只是 serviceKey 不同——这就是隔离的全部来源。 */
import { CacheFactory } from "../../packages/cache-contract/dist/index.js";
import "../../packages/cache-remote/dist/index.js";

export function createMarketingServiceCache(baseUrl) {
    return new CacheFactory({
        provider: "remote",
        providerConfig: {
            baseUrl,
            serviceKey: "marketing-service",
            serviceTokenSecret: process.env.SERVICE_TOKEN_SECRET,
        },
    }).create();
}
