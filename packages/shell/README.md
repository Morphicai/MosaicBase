# Mosaic Shell

独立无头宿主：按应用映射加载MF SDK，复用当前作用域实例并在结束时释放。基础http/storage可选，领域能力由独立MF提供。Mosaic Site 主站和 Notes 业务已通过 browser/Node MF 消费能力；后台维护模块及应用映射，Portal 提供服务端接入。仓库外制品交付和真实公网部署的边界见[应用接入](../../docs/APPLICATIONS.md)。

仓库根执行：

```sh
pnpm --filter @mosaic-base/shell build:mf
pnpm --filter @mosaic-base/client-sdk build:mf
pnpm --filter @mosaic-base/auth-sdk build:mf
pnpm --filter @mosaic-base/shell-example build
node examples/mosaic-shell/scripts/acceptance.mjs
```

验收前置与数据边界见[最小宿主](../../examples/mosaic-shell/README.md)。没有公共npm/镜像发布承诺。

## 入口

| 入口 | 用途 |
| --- | --- |
| `@mosaic-base/shell` / `contracts` | transport/factory/配置/宿主及可扩展SdkRegistry类型，不导出领域实现 |
| `@mosaic-base/shell/bootstrap` | browser官方MF适配、startShell及readPublicBootstrap，消费Core当前应用投影 |
| `@mosaic-base/shell/node` | 原生Node加载适配；生产者Webpack插件不直接注册到无Webpack宿主 |
| `@mosaic-base/shell/react` | ShellProvider预加载及useSdk，React由宿主提供 |
| MF `./runtime` / `./http` / `./storage` | 分端factory，构建到dist/mf/browser和dist/mf/node |

MF登记key不必等于生产者名称。适配从manifest读取实际producer name，交官方Runtime执行。Node生产者以async-node/Node插件构建，生产输出含压缩代码与异步chunk，不能复制到browser public目录。依据：[MF Runtime](https://module-federation.io/guide/runtime/runtime-api)、[Node插件](https://module-federation.io/plugin/plugins/)。

## 消费与范围

```ts
import { createModuleLoader, startShell } from '@mosaic-base/shell/bootstrap';
const loader = createModuleLoader({ target: 'browser' });
const shell = await startShell({ bootstrap, loader, host: { apiBaseUrl: '/api' } });
// 应用补充领域契约后：
const messages = await shell.getSdk('i18n.messages');
await messages.load('portal', 'en-US');
await shell.dispose();
```

领域类型扩展见[宿主契约](../../examples/mosaic-shell/src/contracts.ts)。Node同宿主复用loader，每请求建立Shell/SDK，API基址为绝对URL。公开请求默认无用户凭据，私有headers/credentials由宿主按能力注入。

getSdk复用当前作用域的在途创建/实例，失败后允许显式重试。加载/factory有超时和取消范围；远程JS不能保证中断，迟到结果不进入结束实例。首次远程失败可清相应失败缓存，已成功代码不热替换；同producer地址变化要求刷新/重启。

storage显式接收适配器，按应用/能力隔离公共偏好，forUser再按realm/userId分区。保留false/0/空串/TTL，失败抛错。身份变化时dispose({forgetUser:true})清旧用户缓存；同用户普通dispose保留。默认实现不保存Session，分区不授予后端访问权。

React Provider只负责预加载/错误/重试，不拥有Shell销毁权；宿主负责结束实例和旧业务请求。Provider放在交互区域，保留独立SSR正文。Auth领域的身份通知、上下文重建和双标签页接线见[AuthSDK](../auth-sdk/README.md)，Shell不内置Auth协议。

## 后台配置与生效

服务工作区的MF与应用区域维护条目key/名称/target/manifest/expose/启停和分端能力映射，复用service读写权限；引用中的模块删除返回409。公开`/api/public/shell/:appId/bootstrap`只返回所需browser字段；Node`/api/internal/shell/:appId/bootstrap`要求当前服务身份、显式shell-config:read grant及应用owner一致，同时返回该宿主的node/browser选择。私有密钥不进入模块表单或公开投影。

管理API位于`/api/system/federation`，后台BFF使用`/api/federation`。模块与应用的读取含`rowRevision`：模块POST新建仅提交业务字段；模块PUT、模块/应用DELETE必须带编辑时捕获的`expectedRevision`；应用PUT同样必填，不存在时明确为0。应用业务字段为`name/enabled/ownerServiceKey/browser/node`，分端选择为`{shell, bindings}`。删除后保留该key的最后控制修订，重新登记不会让旧页面的基线再次有效。控制修订不存入应用业务映射，也不出现在公开或服务端bootstrap中。

旧基线409保留后台输入，可比较并明确采用服务器值；不自动补最新修订或重试覆盖。应用删除移除映射，随后可删除已无引用的模块；删除也必须比较当前修订。部署组合只初始化缺少的应用和模块，重启保留管理员已保存的选择。修订号用于并发控制，不是MF语义版本或兼容性认证。

Node启动读取一次，SSR每请求创建SDK；首屏水合使用同批browser选择。显式重启browser应用读取最新配置；同producer入口地址变化仍需完整刷新/Node重启，不做热替换。保存、运行加载和服务健康分别表达，停用不能撤回旧JS或代替后端授权。使用步骤见[示例](../../examples/mosaic-shell/README.md)。

```sh
pnpm --filter @mosaic-base/shell test
```

单测覆盖范围、迟到factory、重试、取消及逆序释放。完整实现与验收范围见[计划](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/implementation-plan.md)及[任务](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/tasks.md)。
