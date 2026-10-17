# P1：Shell基础与真实词条阶段验收

日期：2026-10-17。代码基准main/e33fb12及本阶段工作区；准确提交由Git记录追溯。本记录只证明P1范围，不代表整个T16、真实生产认证或部署完成。

## 实现范围

- 新`packages/shell`：结构化http/storage/宿主/factory契约、独立MF runtime、简单实例管理、browser/Node加载与React薄适配；默认http/storage可替换或不选。
- 当前领域SDK改成注入HTTP契约，移除具体class默认构造；聚合入口保留实际未迁移消费者，非假设外部兼容层。BaseHttpService移除固定续期端点，显式回调只允许GET重试，不重放写操作。
- 当前I18nSDK真实实现作为分端MF暴露，保留load(namespace, locale)/t/clearCache、校验及缓存语义。
- 新`examples/mosaic-shell`：独立Next production最小消费者，SSR原始HTML与CSR实际执行MF；browser公开产物与Node内部产物分开。P1显式配置在P2接到正式后台bootstrap。

## 检查与结果

| 实际检查 | 结果 |
| --- | --- |
| Shell生产构建、分端MF构建、client-sdk词条MF构建 | 通过，实际manifest/remoteEntry/异步chunk |
| 最小Next `build --webpack`及production运行 | 通过；Node MF产生原始HTML，浏览器无水合错误 |
| Shell单测 | 7通过：实例复用/作用域、factory超时与迟到释放、取消/重复dispose、存储范围/TTL、凭据视图/HTTP状态、manifest超时后立即重试 |
| client-sdk单测 | 26通过：既有文章/站点/词条行为及401显式策略、写请求不重放 |
| auth-sdk单测 | 24通过，现有认证协议/状态回归；不是本轮真实Auth MF集成验收 |
| 现有Portal cms-text/public-content回归 | 2套件/30测试通过 |
| SDK示例类型检查、最小Next契约扩展类型检查 | 通过 |
| 现有Portal文档示例 | 12段编译通过，未把该命令称为外部云或用户写入验证 |
| 真实Core＋Next P1集成 | 8组通过，详见下节 |
| frozen-lockfile安装、包命名、端口、文档、OpenSpec与diff检查 | 通过；不代表未运行全库/CI通过 |

主要命令：

```sh
pnpm --filter @mosaic-base/shell build:mf
pnpm --filter @mosaic-base/client-sdk build:mf
pnpm --filter @mosaic-base/shell-example build
node examples/mosaic-shell/scripts/acceptance.mjs
pnpm --filter @mosaic-base/shell test
pnpm --filter @mosaic-base/client-sdk test
pnpm --filter @mosaic-base/auth-sdk test
pnpm --filter @mosaic-base/client-sdk examples:check
pnpm --filter @mosaic-base/shell-example typecheck
pnpm --filter @mosaic-base/portal exec jest --config jest.config.cjs --runInBand src/lib/__tests__/cms-text.test.ts src/lib/__tests__/public-content.test.ts
pnpm --filter @mosaic-base/portal exec node scripts/check-doc-examples.mjs --compile-only
```

工具链实测Node22.22.1、pnpm9.15.4、Next16.3.8、React19.2.3、Webpack5.102.1、MF enhanced2.9.2/Node2.7.52。根工程建议版本与实际测试版本分别表达，未宣称完整支持矩阵。

## 真实集成闭环 A01–A04

验收复用当前未修改Core的编译AppModule、真实迁移/守卫/Setup/管理及公开API。新建临时SQLite、运行期随机管理员密码，使用已有隔离captcha机制完成Setup/登录；不是绕过词条写权限的fixture API。Core忽略本机.env，不载入现有体验配置或连接真实MySQL/云存储。

1. production Next原始HTML通过Node MF含真实Core词条，公开页面不含内部MF/API origin，Node制品不出现在public。
2. 任意MF登记key仍正确解析Node生产者；两个Shell创建不同SDK实例，真实storage MF保留false/0/空串；错误factory明确失败。
3. 浏览器请求真实remoteEntry/chunk，切换中英实际走公开API，无Auth/storage加载。
4. 认证后的管理API更新词条，后续SSR读取v2；当前CSR保留已有缓存，显式clearCache后读取v2。
5. 较慢中文响应不会覆盖随后选择的英文。
6. API503明确失败，SSR正文保留，显式恢复可用。
7. MF manifest503明确失败，不抹SSR；恢复后点击Retry实际取得SDK。
8. 390px无横向溢出，无未处理浏览器或水合异常。

独立运行产物在`examples/mosaic-shell/artifacts`，含verification.json和桌面/窄屏截图；目录被忽略，不含密码/token/Cookie。脚本关闭自建Core/Next/MF服务，删除临时SQLite及其日志，不改体验库/现有媒体；构建产物保留本地用于复现。

## 构建问题与处理

生产者Node插件根据manifest中的实际容器名称定位异步chunk。把任意登记key推导为生产者名，会导致production Node请求找不到chunk或读取虚假的本地文件。修复放在共享MF适配中：从manifest读取实际producer name，再交官方Runtime加载；生产者仍用async-node/Node插件，不降为development产物或同步本地import。集成检查覆盖任意登记key及压缩产物。

Node的Webpack运行插件依赖Webpack宿主，不直接注入无Webpack原生Node加载器；它用于MF生产者构建，原生宿主复用enhanced Runtime。manifest超时与manager factory超时分别处理，重试不会复用废弃的首次请求。没有增加版本、依赖图、热替换或发布治理。

## 限制与下一步

P2后台CRUD/持久化/正式bootstrap、P3真实Auth MF/跨标签页/Provider准入、P4完整站点、P5 Zone用户业务、P6Docker/干净安装/重建仍未完成。P1使用隔离测试captcha，不证明production登录或真实云供应商；本轮没有运行全库类型检查、全量CI、Docker、外部云身份/存储或公网Zeabur。

当前既有SDK消费者在迁移前仍使用包入口，不因此宣称所有运行SDK已迁MF；迁移时同步删除其旧装配。后续按[tasks](tasks.md)从P2推进，完成全部范围后再同步正式spec并归档主变更。
