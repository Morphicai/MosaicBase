# Mosaic Shell MF 微代码原型

用于验证[首版设计](../design.md)与[架构](../architecture.md)的可行性。**这是可运行的独立设计原型**：真实构建和执行 browser/Node MF，不修改现有平台、依赖锁文件、数据库、账号或服务配置。正式实施仍按[任务](../tasks.md)验收，不能用本原型补勾。

## 运行与体验

从仓库根目录执行：

```sh
cd openspec/changes/headless-capability-foundation/prototype
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm start
```

独立npm依赖与锁文件只在本目录；无需修改workspace或安装整个新平台。启动时输出随机可用的`http://127.0.0.1:端口`，只监听本机。Ctrl+C结束服务；需要指定端口时使用`MOSAIC_DEMO_PORT`。预览配置保存在本目录`data/config.json`，不连接体验库。构建、依赖、配置和截图目录均被本地gitignore排除。

体验顺序：

1. 页面显示默认词条：启动器实际加载Shell MF，Shell只初始化显式选择的基础能力，再通过统一`getSdk('i18n.messages')`取得领域SDK并调用HTTP夹具。
2. 选择“自定义词条MF”并保存：当前页面仍保留旧SDK，点击“重新启动应用”后读取新实现，业务代码不变。
3. 选择“错误导出MF”：看到明确失败，没有默认SDK后备。改回默认并重新启动即可恢复。
4. 点击“登记并绑定偏好MF”：使用已经独立构建、原先未登记的业务SDK；Shell源代码和制品不变。
5. 写入false/0/空串，切换应用A/B：各应用保留自己的配置与storage，清理B不影响A。
6. 打开Node MF链接：在原始HTML看到通过Node MF SDK取得的词条，不依赖浏览器JavaScript占位。
7. 页面底部表单可以编辑条目地址、导出和启停；本原型不做版本验证、依赖图、发布或自动回退。

保存只改变管理配置：浏览器刷新/重新启动应用后读取；Node在宿主启动时读取，保存后既有SSR宿主继续使用原配置，重新启动Node进程才采用新映射。这是进程内启动参数，不新增发布快照/版本模型。

## React接入与用户生命周期

启动后打开`/react`，或从配置演示进入“React接入”链接。业务可以正常导入宿主适配工具：

```js
import { ShellProvider, useSdk } from '../react/adapter.mjs';

// 应用/路由入口预加载所需能力；成功后才渲染业务组件。
// <ShellProvider shell={shell} capabilities={['i18n.messages']}>
//   <LanguagePanel />
// </ShellProvider>

function LanguagePanel() {
  const messages = useSdk('i18n.messages');
  // 在effect或交互事件中调用messages.load(locale)，见web/react-app.mjs。
}
```

适配器只负责React Context、预加载和错误重试，消费宿主的React；没有直接导入SDK实现。类型声明提供能力名称和方法提示，可通过声明扩展新增业务能力；`@mosaic-base/shell/react`仍是未来正式入口，本原型使用真实存在的相对路径。

体验顺序：

1. 完整应用中选择Alice，写入用户缓存，并保存公共偏好。
2. 切换Bob或匿名：旧SDK释放、旧用户缓存清理，新用户显示自己的空缓存，公共偏好仍保留。
3. 同用户点击“完整应用”重建上下文：该用户缓存保留。身份变化才执行用户范围清理。
4. 点击“模拟错误实现”：入口展示失败和重试，业务组件不提前渲染；点击“完整应用”恢复正常映射。
5. 直接打开`/react?app=minimal`：全新页面只加载HTTP/词条MF，不加载storage、身份或用户偏好。请求未配置能力时明确失败；没有隐式补装。

Alice/Bob/匿名是显式身份夹具。真实登录、Cookie/Session、其他应用/标签页的身份通知和完整Next SSR/水合不属于本原型验收。公共偏好与用户缓存是KV分区，不能作为身份或后端授权依据。

## 最小代码怎样对应模块

| 文件 | 责任 | 关键调用 |
| --- | --- | --- |
| [modules/shell.mjs](modules/shell.mjs) | Shell MF提供者与显式装配入口 | createShell → http → storage → getSdk |
| [modules/mf-manager.mjs](modules/mf-manager.mjs) | 映射、加载、实例复用/释放和失败 | capability → moduleKey → factory(context) |
| [load-module.mjs](load-module.mjs) | 使用官方Runtime加载实际MF | registerRemotes / loadRemote |
| [modules/http.mjs](modules/http.mjs) | 通用网络能力，无Auth策略 | 注入fetch，经/api访问服务 |
| [modules/storage.mjs](modules/storage.mjs) | 带应用/能力范围的KV能力 | 0/false/空串、TTL、限定清理 |
| [modules/messages.mjs](modules/messages.mjs)、[custom-messages.mjs](modules/custom-messages.mjs) | 同一词条接口的两个实现 | load(locale)，复用注入http |
| [modules/preferences.mjs](modules/preferences.mjs) | 新增的业务SDK | get/set/clear，复用注入storage |
| [modules/user-preferences.mjs](modules/user-preferences.mjs) | 显式用户缓存SDK | storage.forUser，无存储时明确失败 |
| [react/adapter.mjs](react/adapter.mjs)、[类型声明](react/adapter.d.mts) | 宿主React接入与静态契约 | ShellProvider预加载、useSdk取得就绪实例 |
| [web/react-app.mjs](web/react-app.mjs) | React业务与身份变化接线 | dispose→清理旧用户范围→建立新Shell |
| [module-definitions.mjs](module-definitions.mjs) | 构建条目与演示配置转换 | 条目、应用映射与分端启动信息 |
| [server.mjs](server.mjs) | 配置管理、同源API夹具和Node渲染 | /demo-admin、/api/bootstrap、/ssr |
| [web/app.mjs](web/app.mjs) | 业务/编辑器演示UI与启动器 | 加载Shell，无SDK实现直接导入 |
| [build.mjs](build.mjs) | 独立构建生产者和浏览器启动器 | Webpack官方MF插件，分browser/node |

原型中Portal/API/配置服务共同运行在一个Node进程，借路由表达职责；它不证明真实Core集成或独立服务部署。生产接入应复用当前Core权限、ServiceOps与Gateway，而不是复制这个演示服务器。

## 验证

仓库根依赖中已有Playwright，构建后执行：

```sh
npm run typecheck
node verify.mjs
```

可用`MOSAIC_DEMO_HEADED=true node verify.mjs`查看浏览器。验证创建随机端口和内存配置，使用独立浏览器上下文，结束时关闭自己创建的浏览器/服务；不修改持久预览或体验数据。结果和截图输出到本目录`artifacts/`。

验证实际manifest、remoteEntry和异步chunk请求；覆盖默认替换、新条目/能力别名、Shell制品未重建、错误/恢复、storage和应用隔离、Node启动配置/原始HTML及并发用户/匿名请求实例；React入口等待/失败/重试、身份变化缓存清理与无storage最小应用。类型检查包含新增能力声明和错误方法/未知名称的编译拒绝。

首次MF加载失败时，加载适配在下一次显式重试前清理该远程的失败缓存；真实503恢复后已验证可重新取得SDK。已成功加载的远程不做运行中替换，同名entry变更仍要求刷新/重启。

## 原型边界

- 管理器没有版本比较、契约兼容或依赖图。MF依赖库有自己的原生运行机制；我们没有额外建设治理。
- 浏览器启动器持有官方MF加载适配，Shell拥有业务映射/SDK实例管理。对应Node实例复用同一加载器，每请求重新创建Shell/SDK，避免用户单例。
- 配置演示是无框架控制台，`/react`是独立React消费者；均非正式管理后台或新UI组件库。实际后台仍使用应用内shadcn。
- 配置编辑只在loopback运行，使用明确的演示请求标记。**这不是正式管理员认证**；不要将原型直接公网部署。
- [identity.mjs](modules/identity.mjs)只读取传入的演示用户上下文。`/ssr?...user=`用于请求隔离夹具，**不是登录、Auth Provider或用户授权实现**。
- 未验证真实平台Auth事务、云身份、数据库业务迁移、媒体、完整站点、生产Gateway、CDN/私有桶、Docker/Zeabur或仓库外发布。那些仍须正式实施验收。
- 同源MF与storage范围不提供不可信代码沙箱。公开演示源里只有测试代码和文案，无秘密。

本轮架构判断和下一步建议见[原型评审](../prototype-review.md)。
