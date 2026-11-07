# Cache 集成验证示例

这是平台维护者使用的真实Cache集成脚本，不是默认CMS安装步骤。当前覆盖cache-contract/cache-remote与Core的服务缓存接口；早期选型见[历史研究](../../docs/history/research/INFRASTRUCTURE_ABSTRACTION.md)，默认支持矩阵见[当前基础设施](../../docs/INFRASTRUCTURE.md)。

## 运行条件

使用独立临时Core与数据，按[开发入口](../../README.zh-CN.md#开发入口)构建并启动；数据库结构由正常迁移管理，不导入旧SQL。该脚本不自动创建平台或登记服务。

临时目录需登记partner-service和marketing-service两个测试服务标识并授予cache:read/cache:write，另保留脚本的未登记身份；这些测试标识不要求启动或恢复两项延期业务。当前默认CMS不保证存在这些登记，因此新安装不能直接据本脚本宣称缓存验收完成。

脚本需要与临时Core相同的SERVICE_TOKEN_SECRET以及指向该Core的OPTIMUS_API_URL。它具有平台级签名能力，仅供维护者在隔离验收环境使用；真实子应用只接收自身派生密钥，不共享平台主密钥。配置由受保护环境注入，不放进命令参数或报告。

## 执行

在本次临时工作区的packages/optimus-api/.env.local中准备上述配置，再运行：

```sh
pnpm --filter @mosaic-base/cache-remote... build
mx-env run --no-global -f packages/optimus-api/.env.local -- node examples/infra-demo/run.mjs
```

示例直接导入workspace构建产物，不假设这些包已发布到公共npm。使用当前.env.local注入，避免依赖旧pnpm verify:infra-demo入口自动读取的包级.env。

实际检查set/get/has/delete/TTL、两种服务身份的同名key隔离，以及未登记身份写入被拒绝且无副作用。通过时退出码为0，缺少必要环境变量或断言失败返回非0。检查会读写测试缓存，使用前确认目标；本次文档治理没有执行此真实集成脚本。

新增场景应扩展现有脚本并单独核对契约、权限和清理范围；存在示例不等于新的基础设施域已经交付。
