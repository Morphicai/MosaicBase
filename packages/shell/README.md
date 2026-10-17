# Mosaic Shell

独立无头宿主：按应用映射加载MF SDK，复用当前作用域实例并在结束时释放。基础http/storage可选，领域能力由独立MF提供。当前交付P1基础，不包含后台MF配置、真实Auth或整站迁移。

仓库根执行：

```sh
pnpm --filter @mosaic-base/shell build:mf
pnpm --filter @mosaic-base/client-sdk build:mf
pnpm --filter @mosaic-base/shell-example build
node examples/mosaic-shell/scripts/acceptance.mjs
```

验收前置与数据边界见[最小宿主](../../examples/mosaic-shell/README.md)。没有公共npm/镜像发布承诺。

## 入口

| 入口 | 用途 |
| --- | --- |
| `@mosaic-base/shell` / `contracts` | transport/factory/配置/宿主及可扩展SdkRegistry类型，不导出领域实现 |
| `@mosaic-base/shell/bootstrap` | browser官方MF适配和startShell；P2公开配置读取工具不代表Core接口已交付 |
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

React Provider只负责预加载/错误/重试，不拥有Shell销毁权；宿主负责结束实例和旧业务请求。Provider放在交互区域，保留独立SSR正文。真实Auth通知/双标签页属于P3。

```sh
pnpm --filter @mosaic-base/shell test
```

单测覆盖范围、迟到factory、重试、取消及逆序释放。未完成范围见[计划](../../openspec/changes/headless-capability-foundation/implementation-plan.md)及[任务](../../openspec/changes/headless-capability-foundation/tasks.md)。
