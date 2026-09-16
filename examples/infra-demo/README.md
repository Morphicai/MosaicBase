# infra-demo

基础设施能力抽象（`docs/INFRASTRUCTURE_ABSTRACTION.md` §十，`.kiro/specs/`
下那一系列 Spec）的统一端到端验证脚本——**一个 demo，覆盖多个能力域的多个场景**，
不是一个能力/一个特性各开一个 demo 文件夹。当前只有 Cache 一个能力域，后续
`rate-limit-provider-abstraction`/`realtime-broadcast-abstraction` 等 Spec
落地时，验证场景追加进 `run.mjs`（新增一个 `runXxxScenarios()`，在 `main()`
里多调一行），而不是新建 `examples/rate-limit-demo/`。

## 当前覆盖：Cache（`cache-provider-abstraction`）

演示两个"微服务"(`partner-service`、`marketing-service`)通过
`@optimus/cache-remote` 消费 `optimus-api` 暴露的 `/service/cache/*` 能力,
并验证:

1. **功能**:写入后能读到、TTL/has/delete 均正常
2. **隔离**:两个服务用相同的 `namespace`/`key` 各自写入不同的值,互相读不到对方的
3. **授权**:未登记的服务身份被拒绝(403),不产生任何缓存副作用

这是**自动化**验证脚本(`run.mjs`),和 `packages/partner-service/scripts/
verify-closed-loop.mjs` 同一套模式:打一个真实运行中的 `optimus-api` 实例,
不是 mock。断言用 `node:assert/strict`,退出码 0 = 全部通过、非 0 = 有失败项,
可以直接接进 CI 或本地 pre-flight 检查。它和 `packages/cache-contract`/
`cache-redis`/`cache-remote` 的单测(跑的是 mock)是互补关系,不是重复:
证明 `CacheServiceController`(服务端)和 `RemoteCacheService`(客户端)真的能
握手成功——单测两边各自用 mock/假服务端验证过,但从没有真的连起来跑过一次
(`has()` 那个 `ResultData` 坍缩 `false→null` 的 bug 就是只有这个脚本才挖得出来)。

## 前置条件

```bash
pnpm docker:dev                              # 起 MySQL(在仓库根目录)
# 导入 packages/optimus-api/db/ 下的全部 .sql(按文件名顺序,详见 CLAUDE.md)
cd packages/optimus-api && cp .env.example .env && pnpm start:dev
```

`optimus-api` 起在 `http://localhost:8084/api`,且 `op_sys_service_registry`
里 `partner-service`/`marketing-service` 两行需要已经有 `cache:read`/
`cache:write` 两个 grant(`db/service_ops_tables.sql` 的种子数据里已经带了)。

## 运行

脚本不内置任何默认凭据——`SERVICE_TOKEN_SECRET` 必须和 `optimus-api` 进程读到的
是同一个值(即 `packages/optimus-api/.env` 里的那个),否则签发出的 service token
验不过,拿不到"缺环境变量"以外的任何其它默认行为:

```bash
SERVICE_TOKEN_SECRET=<和 packages/optimus-api/.env 里一致的值> \
  node examples/infra-demo/run.mjs

# 或者从根目录用封装好的 pnpm 脚本(会自动从 packages/optimus-api/.env 读取同一个值):
pnpm verify:infra-demo
```

缺 `SERVICE_TOKEN_SECRET` 时,脚本会打印明确的报错并以退出码 2 结束(不是静默
用一个内置默认值签发 token)。

## 为什么直接 import dist,而不是当成 workspace 包装

`examples/` 不在 `pnpm-workspace.yaml` 的 `packages/*` glob 里(故意的——例子
不是要发布的包)。脚本直接引用 `packages/cache-contract`/`packages/cache-remote`
构建产物的相对路径,不需要 `pnpm install`。跑之前确保这两个包已经 `pnpm build`
过(`cache-provider-abstraction` 的验证流程里已经建过)。

## 追加新能力域时怎么写

1. 新增一个 `<capability>-demo.mjs`（照抄 `partner-service-demo.mjs` 的写法：
   一个 `create*Cache`/`create*XxxClient` 风格的工厂函数，返回该能力域客户端）
2. 在 `run.mjs` 里加一个 `async function runXxxScenarios() { ... }`，内部用
   同一个 `check()` 计数器
3. 在 `main()` 里加一行 `await runXxxScenarios();`
4. 更新本文件的"当前覆盖"一节，把新能力域加进去

不要新建 `examples/<capability>-demo/` 目录——那是本次要收敛掉的旧模式。
