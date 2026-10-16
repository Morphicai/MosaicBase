#!/usr/bin/env node
/**
 * Maintainer-only Cache integration checks against a real isolated Core.
 * Requires explicit service registrations/grants and protected platform signing
 * configuration; see README.md. It does not bootstrap a default installation.
 */
import assert from "node:assert/strict";
import { createPartnerServiceCache } from "./partner-service-demo.mjs";
import { createMarketingServiceCache } from "./marketing-service-demo.mjs";
import { createUnregisteredServiceCache } from "./unregistered-service-demo.mjs";

// 凭据一律从环境变量来，不内置任何默认值——本脚本要签发 service token，
// 拿到 SERVICE_TOKEN_SECRET 就等于拿到了签发平台上任意服务身份的能力，
// 不应该在脚本里放一个"随便能跑"的兜底值（对齐 verify-closed-loop.mjs 的
// `need()` 约定）。
function need(name) {
    const value = process.env[name];
    if (!value) {
        console.error(`✗ 缺少环境变量 ${name}。本脚本不内置任何默认凭据。`);
        console.error(`  需要和 optimus-api 进程用的是同一个值（见本次隔离工作区的受保护配置）。`);
        process.exit(2);
    }
    return value;
}

const BASE_URL = process.env.OPTIMUS_API_URL ?? "http://localhost:8084/api";
const SERVICE_TOKEN_SECRET = need("SERVICE_TOKEN_SECRET");

let passed = 0;
async function check(name, fn) {
    try {
        await fn();
        passed += 1;
        console.log(`  ok  ${name}`);
    } catch (err) {
        console.error(`FAIL  ${name}`);
        console.error(err);
        process.exitCode = 1;
    }
}

async function main() {
    console.log(`针对 ${BASE_URL} 验证基础设施能力抽象（cache-provider-abstraction 等）\n`);

    await runCacheScenarios();
    // 后续能力域（rate-limit/realtime-broadcast/...）在这里追加一行
    // `await runXxxScenarios();`，对应的场景函数写在下面，不要新建 demo 文件夹。

    console.log(`\n${passed} 项通过${process.exitCode ? "，存在失败项，见上方 FAIL" : "，全部通过"}`);
}

/** Cache（`cache-provider-abstraction`）能力域的场景集合 */
async function runCacheScenarios() {
    console.log("## Cache 能力域\n");

    const partnerCache = createPartnerServiceCache(BASE_URL);
    const marketingCache = createMarketingServiceCache(BASE_URL);

    console.log("1. 基本读写");
    await check("set 后 get 能读到写入的值", async () => {
        await partnerCache.set("demo", "greeting", { hello: "partner-service" });
        const result = await partnerCache.get("demo", "greeting");
        assert.equal(result.hit, true);
        assert.deepEqual(result.value, { hello: "partner-service" });
    });

    await check("has() 与 get() 命中语义一致", async () => {
        assert.equal(await partnerCache.has("demo", "greeting"), true);
        assert.equal(await partnerCache.has("demo", "never-written"), false);
    });

    await check("delete 后读不到", async () => {
        await partnerCache.set("demo", "to-delete", "v");
        await partnerCache.delete("demo", "to-delete");
        assert.equal((await partnerCache.get("demo", "to-delete")).hit, false);
    });

    console.log("\n2. 隔离——两个服务用相同 namespace/key，互相看不到对方的数据");
    await check("marketing-service 写入后，partner-service 读同名 key 读不到", async () => {
        await marketingCache.set("shared-namespace", "shared-key", "from-marketing");
        const partnerRead = await partnerCache.get("shared-namespace", "shared-key");
        assert.equal(partnerRead.hit, false);
    });

    await check("partner-service 写入后，marketing-service 读同名 key 读不到，partner 自己能读到", async () => {
        await partnerCache.set("shared-namespace", "shared-key-2", "from-partner");
        const marketingRead = await marketingCache.get("shared-namespace", "shared-key-2");
        assert.equal(marketingRead.hit, false);
        const partnerRead = await partnerCache.get("shared-namespace", "shared-key-2");
        assert.equal(partnerRead.hit, true);
        assert.equal(partnerRead.value, "from-partner");
    });

    console.log("\n3. 未登记的服务身份必须被拒绝，且不产生任何缓存副作用");
    await check("未登记服务写入被服务端拒绝（HTTP 403），不是被 RemoteCacheService 悄悄吞掉后误以为成功", async () => {
        const token = await unregisteredServiceToken();
        const res = await fetch(`${BASE_URL}/service/cache/set`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ namespace: "demo", key: "should-not-write", value: "nope" }),
        });
        assert.equal(res.status, 403);
    });

    await check("即使未登记服务尝试写入，真正登记过的服务也读不到那条数据（证明写入确实零效果）", async () => {
        const unregisteredCache = createUnregisteredServiceCache(BASE_URL);
        await unregisteredCache.set("demo", "should-not-write", "nope"); // RemoteCacheService 优雅退化，不抛异常
        // 用 partner-service 的身份去读"unregistered 服务自己的隔离命名空间"当然读不到
        // （不同 serviceKey 本来就有不同前缀）——这里改用直接查 unregistered 自己的
        // 命名空间是否真的被写入过，用它自己的身份读一次，必须仍是未命中。
        const readBack = await unregisteredCache.get("demo", "should-not-write");
        assert.equal(readBack.hit, false);
    });
}

async function unregisteredServiceToken() {
    const { OptimusServerSdk } = await import("../../packages/server-sdk/dist/index.js");
    const sdk = new OptimusServerSdk({ baseUrl: BASE_URL, serviceTokenSecret: SERVICE_TOKEN_SECRET });
    return sdk.getServiceToken("totally-unregistered-service");
}

main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
