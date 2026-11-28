# Design

## Context

[评审稿](../../../../docs/public-build/APP_DECLARATION_GOVERNANCE_DESIGN.html)确定了三份契约和一个发现入口。当前部署注册在构建前解析 YAML，并从中审批 `grants`；现有服务声明轮询只读启用服务，且不会持续跟踪所有 `none` 类型条目。MF 注册表已支持按目标验收、按包切换和私有 Node 投影，当前业务发行通过认证提交。可核对 [部署清单](../../../../docs/DEPLOY_MANIFEST.md)、[服务声明拉取](../../../../packages/core/src/system/service-ops/manifest/service-manifest.service.ts) 和 [MF 注册表](../../../../docs/MF_REGISTRY.md)。

## Goals / Non-Goals

- 开发者能在一个入口看懂应用定义，提供 SDK 的源码可本地测试也可远程消费；手写协议的应用不安装 Mosaic 生成工具。
- 平台能把服务接入、MF 生效和外部公开说明各自查清。发现不能获得开通业务流量、授予权限或激活代码的能力。
- 保留现有 Enhanced MF、Shell 和独立 SSR 请求。首版不做 Hel 格式兼容、静态 import 代理、灰度或进程内热替换，不新增常驻构建服务。

## Decisions

### 1. 开发者交付什么

| 场景 | 需要准备 | 谁使用 |
| --- | --- | --- |
| 通过 Mosaic 部署 | 仓库根的 `mosaic.app.yaml`：构建方式、来源、端口、健康检查、卷、域名、配置和密钥引用。保留现有文件名；评审稿的 `mosaic.deploy.yaml` 是备选名，本次不为区分职责额外改名。 | 部署控制面在构建前校验并保存快照。 |
| 接入页面、API 或管理后台 | 应用声明：页面匹配范围、API 相对转发目标、后台嵌入路径和菜单、业务权限、平台权限申请、可选安装约定。JSON 可以由工具生成，也可以直接手写。 | Core 通过约定的内部 HTTP 地址发现。 |
| 供其他应用加载 SDK | 编写 SDK 模块及契约，声明能力简名、契约主版本和目标端。通过应用声明引用版本化发布包；由工具生成或自建符合 Enhanced MF 的制品。 | Core 校验并导入，Shell 在激活后按能力 ID 加载。 |

应用声明 v2 中，入口用带稳定简名的候选项表达，可声明多个页面入口（例如博客兼容路由），也可只声明 API。后台功能和公开业务 API 可指向同一个服务。管理员仍决定实际 scope、转发目标和授权；声明的是可比较的期望值。后端 API 路由和权限检查在应用内实现，不为每个操作向 Mosaic 登记。授权申请只在应用声明的 `requests` 中定义，业务权限单独定义；有代码资源声明的应用从代码生成或对账，不抄第二份目录。

下例是 Developer Kit 的拟议开发接口，字段以协议 Schema 为准：

```ts
// app.mosaic.ts
export default defineApp({
  name: "Mosaic Notes",
  entries: [
    { id: "notes", type: "page", pathPattern: "/notes/*" },
    { id: "notes-api", type: "publicApi", scope: "notes", basePath: "/public" },
    { id: "notes-admin", type: "admin", embedPath: "/manage", permission: "notes:read" }
  ],
  permissions: { notes: ["read", "write"] },
  requests: [{ code: "auth:introspect", reason: "识别当前登录用户" }],
  publisherKey: "mosaic-notes", // 构建用；平台仍须独立核对
  sdkPackages: [{
    name: "sdk",
    exports: {
      personal: { source: "./src/sdk/personal.ts", major: 1, targets: ["browser", "node"],
        description: "读取当前用户的笔记", usage: "配置 scope 后调用 list()" },
      published: { source: "./src/sdk/published.ts", major: 1, targets: ["browser", "node"],
        description: "读取已公开的笔记", usage: "配置 scope 后调用 list()" }
    }
  }]
})

// src/sdk/personal.ts
export default defineSdk({
  async list({ http, options }) {
    return (await http.get(`/${options.scope}/mine`)).items
  }
})
```

模板在 `pnpm build` 中读取这份应用定义。工具根据稳定标识和 SDK 包版本（来自相应包的 `package.json`）生成发布材料；应用环境的标识和命名空间由运维在接入时确认。构建使用同一个 `publisherKey` 生成 `app.mosaic-notes.personal` 及容器名，Core 必须独立核对，不能信任应用自报归属。给同一 Mosaic 实例接入预发与生产时，不让两个服务实例竞争同一标识或发布命名空间；验收在隔离环境使用与生产一致的命名。

消费方继续声明依赖类型，配置 Notes 的业务 scope，调用 `shell.getSdk("app.mosaic-notes.personal")`。这是 API 目标配置，不是 MF 远程映射。只有消费者需要的执行端才发布；只有同一发布周期的能力才放进同一个包。

### 2. Mosaic 提供哪些 SDK 或插件

| 组件 | 工作方式 |
| --- | --- |
| `@mosaic-base/app-runtime`（拟议） | 框架无关的 `defineApp`、`defineSdk` 和契约类型。有状态 SDK 可用 `defineSdk(async ctx => { ...; return { list, dispose } })`。从单独的 `/server` 入口提供可选静态发现处理器，浏览器产物不会引入文件或服务器依赖。 |
| `@mosaic-base/app-build`（拟议） | 开发现有脚本调用共享构建函数，检查数据、生成应用声明。有 SDK 出口时生成具名 `createSdk(ctx)` 适配入口，复用 Enhanced MF 打包，再生成发布清单、文件索引和摘要。无 SDK 则跳过 MF 工具加载。Core 只读取协议数据，不执行开发者的构建代码。 |
| Developer Kit 模板和框架接法 | 随 Kit 提供安装包、类型、协议 Schema、构建入口和一份服务端挂载例子；用 Node 路由或 Next.js Route Handler 返回同一产物，也可以直接由静态服务托管。首版不分别开发 Webpack、Next.js、Vite 插件，不新设 CLI；出现多项目重复接线再加薄适配。 |
| 现有 Shell / Server SDK | 继续按注册表快照加载 MF，注入当前请求的 HTTP、配置和取消信号，执行工厂并按 Shell 实例清理。私有 Node 继续独立授权，SSR 只把同修订的 Browser 投影交给页面。 |

借鉴 Hel 的是同一实现能本地调试也能远程运行：本地单测用同一工厂和注入上下文；远程使用构建工具生成的入口。开发验收可在隔离环境固定制品版本和摘要，生产加载不做本地实现兜底或绕过审核。没有使用 SDK 的发布方可以自行导出 `createSdk(ctx)`，按协议提供 Enhanced MF 容器。这比让 Shell 同时理解多种模块协议更小，也保留异步初始化、实例状态与 `dispose()`。

### 3. 平台发现、校验与生效

1. **建立发现关系。** Mosaic 托管部署达到健康后，部署控制面写入服务实例、内部来源和部署尝试。自行部署由运维登记内部来源。Core 在首次健康或登记后触发读取，再做有界周期检查。查哪些服务由发现登记决定，不能继续只看 `enabled`、入口类型或首次拉取标记。待接入服务只开放平台控制的基础设施读取，不开放 Portal 的页面/API/后台路由或平台授予的权限；这不等于关闭应用自己已有的供应商域名。
2. **读取应用声明。** Core 读 `GET /.well-known/mosaic-manifest`，校验协议版本、入口冲突、业务权限命名和授权目录。保存发现指纹与待审差异。手写文件与 SDK 输出走同一解析器。接入审核绑定服务实例、配置修订、应用声明指纹和对应部署尝试。授权申请增减和理由变更在接入里展示；批准后才应用差异，旧入口和权限在审批或发现失败期间按已生效状态继续使用。域名审批仍属于部署控制面。
3. **读取可选发布包。** 应用声明只列版本化的同源路径，例如 `/.well-known/mosaic-mf/sdk/1.1.0/mf-release.json`；包里定义生产者、版本、两端的目标摘要与导出、各文件相对路径。MF 发行引用加入发现指纹，但不参与入口和授权差异；仅 SDK 升版不会重开接入审批。Core 只跟随注册来源下的约定路径，不跟随重定向，对文件数量、大小、超时与并发设上限。开发者可使用私网静态服务，禁止把发现路径通过 Mosaic 公共 Gateway 转发出去。校验成功后以摘要保存不可变制品，复用注册表的命名空间、同版本幂等及发布归属规则。导入写入前再次核对来源及授权；Core 不运行远程代码。旧的提交式发布接口和值班脚本在拉取闭环验证后迁移移除，官方导入独立保留。
4. **审核并激活。** 后台按应用展示已声明、当前生效、失败和最近发现时间；MF 审核按目标与制品摘要保存，由独立权限激活/禁用/回滚整包，并核对注册表修订。未审核或任一目标失败时继续选用旧版；应用重新部署只改变候选，不替运维选择版本。停用应用关闭它的 Mosaic 入口和应用公开说明，MF 发布包有独立的停用操作。
5. **对外查询与消费。** Core 从当前生效状态生成应用公开 JSON；Portal 保留 `GET/HEAD /.well-known/mosaic/apps/<appKey>.json`，不转发到应用。公开需授权，未批准、撤销或应用停用返回 `404`。只列可公开入口和已激活的 Browser 能力，使用可重验证缓存或不缓存，保证撤销和版本切换可见。读取说明不会开通业务 API 权限；Shell 仍读同一个全局注册表。纯浏览器消费者启新文档、Node 消费进程重启时采用新的修订。

审批和发现使用两个指纹：发现指纹覆盖完整应用声明；接入指纹只覆盖会影响入口、业务权限、平台授权和接入的字段。MF 引用改动触发包拉取，接入字段未变时不创建新的接入审批。新部署替换仍待审的候选时，审批仍须核对其部署身份。

### 4. 设计评审：落地时必须验证的边界

| 发现 | 规格补强 |
| --- | --- |
| **部署记录和实际响应可能错版。** [部署编排](../../../../packages/core/src/system/deploy/orchestration/deployment-orchestration.service.ts)轮询具体部署，但 [Coolify 读取地址](../../../../packages/core/src/system/deploy/drivers/coolify-driver.ts)取的是应用地址。两者不能直接证明该地址返回的声明来自本次部署。 | 托管模式用发版专属地址，或用平台可核对的本次制品/运行标识识别响应。仅有常驻域名、健康状态、自报版本或相同 Git commit（同提交可以重新构建）均不足。不能证明时只记录待验证，不能批准为该次部署；旧生效配置保持，不能由此推论旧镜像还在运行。 |
| **Gateway 缺项会回退。** [现有解析](../../../../packages/core/src/system/service-ops/service-registry.service.ts)在 scope 已启用但没有该入口映射时回退到 owner；服务目录的一条记录只支持一种入口形态。 | 声明接入的服务用显式允许的入口集合。以服务实例 ID 与声明入口 ID 关联目录投影；一次事务校验并应用该服务管理的入口与授权。缺的入口拒绝转发，冲突时不部分生效，不接管手工记录。不改变本地业务端点的通配路由。 |
| **首次发现与公开接入是两种状态。** [现有轮询](../../../../packages/core/src/system/service-ops/manifest/service-manifest.service.ts)过滤 `enabled`，有 scope 时会通过 Internal Gateway，而 Gateway 也依赖启用的目标。 | 为已登记来源提供仅用于健康、声明和可选制品读取的通道，不复用面向业务的兜底转发。首次健康和声明读取不依赖待批准的权限、安装动作或待激活的 MF；处于运维停用态的记录不参与自动发现。 |
| **发布发现与私有消费不能共用一次签发。** [当前 MF 身份签发](../../../../packages/core/src/system/federation/capability-identity.service.ts)同时写入发布状态、凭据哈希和 Node 能力范围。直接复用它启停发现，会影响同服务正在进行的 Node 消费。 | 发现授权由平台独立维护，绑定服务实例与来源修订；既不签发应用写凭据，也不轮换 Node 消费凭据。接入未生效或发现授权已被撤销时，尚未生效的候选不能首次激活；已经激活的包仍由独立停用操作处理。 |

公开说明路由在 Portal 的业务匹配和站点兜底之前处理；未知标识也不转发。Core 按允许列表组装输出，文本只使用批准公开的字段，SDK 版本从同一次生效修订读取。应用镜像验收应从容器的内部发现地址读取文件，不能只验证宿主机的构建目录。

## Risks / Trade-offs

- **首轮发现绕开接入闸门的用途被扩大** → 只对已登记来源开放固定发现路径，绑定当前实例和登记修订，发现不改业务可达性；HTTP 拉取不携带访客凭据。
- **构建与发现不同步** → 同一版本路径不可变，Core 核对文件和摘要。完整制品到齐前不激活；不要因候选失败撤回已生效包。
- **SDK 回滚与后端回滚不同步** → 能力契约不兼容时使用新 ID。发布方保证旧 SDK 仍能调用列为可回滚版本的后端契约；后台显示需要同步处理的后端部署。已执行过的代码不会因停用被收回。
- **声明过多或出现多份事实来源** → 源码里的 `defineApp` 只生成协议；手写 JSON 的团队可直接托管。模板不再为同一份接入数据要求维护 `registration.json`、`mosaic-app.json` 或另一份手写发布声明。

## Migration Plan

1. 隔离实例先接入一份手写协议的普通应用和 Notes 发布包。确认构建前的部署校验、健康后的发现、接入审批和 MF 审批互不阻塞。
2. 更新部署控制面的在途规范、仓库内应用的声明端点和样例、运维文档与相关测试，再切换无重复授权字段和应用侧提交脚本的基线。不依赖旧测试数据迁移。
3. 用同一协议验证 Developer Kit 在仓库外生成、安装、构建和部署 Notes 与独立工作台，再复验真实业务调用、升级/回滚、按请求隔离和私有 Node 授权。没有通过这些复验前不把新接口写成现行接入指南。
