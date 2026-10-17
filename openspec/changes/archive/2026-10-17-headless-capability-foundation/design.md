# Mosaic Base 无头基座设计

状态：2026-10-17P1–P6已交付并完成对应验收，最终部署证据见[P6](verification-p6.md)。[架构](architecture.md)说明边界，[C端拆分](client-decomposition.md)说明迁移，[specs](specs)定义行为，[实施计划](implementation-plan.md)和[任务](tasks.md)定义分阶段交付。本文替代此前版本校验/依赖图/发布治理方案；接口代码为设计示意。

已有[独立微代码演示](prototype/README.md)与[设计评审](prototype-review.md)，验证实际browser/Node MF加载、默认替换、新增SDK及实例范围。原型只使用本机演示API/身份夹具，不表示现有平台接入、认证或正式实施任务已完成。

[伪代码推演](pseudocode-walkthrough.md)串起启动、上下文/实例、真实词条、React/SSR、后台保存与身份变化，说明P1–P3的具体实现取舍；其中接口为设计示意，正式进度仍以任务和实际验收为准。

## Context

现有Next混合页面、SSR、Provider和网关，SDK仍以workspace实现。目标是独立Mosaic Shell通过MF提供和组装SDK，让管理员可登记/增加/替换能力，业务使用稳定名称消费。首版先闭环接入和使用，健壮性、版本及依赖兼容由开发者保证，不建设复杂模块治理系统。

## Goals / Non-Goals

**Goals**：Shell既提供MF又组装MF；运行SDK统一MF交付；默认基础能力与领域SDK分开；后台维护当前模块/应用映射；browser/Node真实加载、SSR和Zone用户业务可用。

**Non-Goals**：版本仓库/比较、契约兼容/完整SDK结构校验、依赖图/求解/自动注入、产物摘要/完整性、发布快照/审批/实例对账、灰度/自动回退/热替换。同页业务微前端、完整Auth替换和Auth Core独立部署仍单独处理。

## Decisions

### 1. 角色和责任

| 角色 | 首版负责 |
| --- | --- |
| 平台维护者 | Shell MF、默认基础实现、简单加载器、管理入口与可运行参考 |
| MF开发者 | SDK接口/类型、依赖/初始化、browser/node兼容、entry/chunk发布和行为健壮性 |
| 管理员 | 登记MF地址/导出/运行端，给应用选择或替换映射、启停并保存 |
| 应用开发者 | 经Shell取得SDK，编写和验证业务，升级/替换后自己确认兼容 |
| 终端用户 | 完成真实业务，加载/权限/业务失败时获得明确反馈 |

平台运行时SDK统一MF交付；内部包组织实现和类型，不形成平行SDK入口。最小启动器是引导机制。MF加载失败如实返回，不静默切换本地SDK或另一认证来源。

### 2. 三类能力归属

| 类别 | 内容与交付 |
| --- | --- |
| Shell基础 | http、storage、应用上下文、简单MF/SDK管理器、局部错误、实例结束释放及应用衔接；默认MF可替换 |
| 领域SDK | Auth、词条、文章、媒体、站点等独立MF，SDK factory接收所需基础上下文 |
| 应用自有 | 页面/布局、编辑器、业务编排/缓存、授权、数据/迁移、URL/SEO；需要复用时自行暴露MF |

storage仅指浏览器KV/缓存/偏好；媒体文件与业务数据库由相应服务负责。布局/导航/登录UI均可选。

### 3. 最小配置与管理界面

| 配置 | 字段 |
| --- | --- |
| MF条目 | key、name、entry、expose、target(browser/node)、enabled |
| 应用映射 | appId、capabilityKey、moduleKey及必要配置；browser公开配置与Node私有配置分开 |
| 应用启动 | Shell入口/导出、当前应用的映射集合及安全宿主信息 |

entry可以是开发者自行带版本路径的地址，平台不比较版本。默认映射在创建应用时作为初始配置，之后应用直接编辑自己的映射；同一应用/能力/运行端只选择一个模块。暂不做模板继承、模块版本记录、配置历史或发布快照。

后台复用现有服务管理和权限，增加两个简单区域：MF列表/编辑（地址、导出、端、启停），以及应用能力映射（默认选择、增加/替换、保存）。保留必填/URL形式/重复key等普通表单校验，不检查语义版本、依赖兼容或SDK全部字段。保存只显示已保存，不建立发布审批、集群实例状态或专门发布工作区。

管理接口需认证和写权限，普通用户不能指定远程代码地址。服务身份、Secret/用户Cookie与私有配置不进入browser描述；沿用既有服务端权限和秘密边界，不新增复杂模块安全治理机制。

### 4. 启动、加载和获取SDK

```mermaid
sequenceDiagram
  participant A as 应用启动器
  participant C as 当前应用配置
  participant S as Shell MF
  participant M as 简单MF管理器
  participant P as SDK MF
  A->>C: 读取Shell入口与当前应用映射
  A->>S: 加载runtime并创建应用上下文
  A->>S: getSdk(能力名称)
  S->>M: 查询当前映射
  M->>P: 用entry/expose加载
  P-->>M: SDK factory
  M->>M: 调用factory并保存适用实例
  M-->>A: 返回SDK或明确加载错误
```

```ts
// 设计示意，首版无版本解析API。
const { createShell } = await loadShell(applicationConfig.shell);
const shell = await createShell({ modules: applicationConfig.modules, hostContext });
const articles = await shell.getSdk('content.articles');
const result = await articles.list({ language: locale });
```

管理器只做：查询映射/启停、调用MF加载、检查约定factory可调用、传入基础上下文、复用当前宿主适用实例、给出loading/ready/error及释放钩子。相同加载可合并并发，失败允许显式重试。缺配置/导出错误不伪装成功；类型和领域接口由开发者测试保证。

最小启动器先加载Shell；Shell内部加载器不依赖尚未加载的可替换http。只初始化应用显式选择的基础能力，若同时选择http/storage则按该顺序建立；未选storage的公开应用可以启动。领域SDK所需能力缺失时明确失败，不暗中补装默认实现。依赖顺序/跨模块调用由开发者在接入代码中显式安排。首版不解析依赖图、不运行契约版本断言、不做自动依赖注入容器。

React接入采用宿主侧薄适配：`ShellProvider`在应用或路由入口预加载当前页面需要的能力，统一展示loading/error和显式重试；子组件通过同步`useSdk(capabilityKey)`取得已就绪实例。未预加载的能力明确报错，不在render中创建SDK。适配器和类型可正常import，SDK实现仍由MF交付；首版不为每个领域新增静态导出。默认类型契约提供名称/方法提示，新增能力由应用补充类型声明，类型检查不替代开发者对替换实现的验证。[原型适配器](prototype/react/adapter.mjs)仅验证客户端接入，尚未证明Next水合或远程RSC。

### 5. 替换与生效

流程：开发者构建/部署MF并自行验证→管理员登记地址/导出/端→选择应用能力映射→保存→浏览器刷新或Node重启→业务实际调用确认。新增能力不需重建Shell，统一通过能力名称解析。

例如把`content.articles`从默认条目改为自定义条目：管理器下次启动按新映射加载，业务仍调用原能力名称。管理员和开发者负责确认新实现兼容；平台只报告实际加载/调用错误，不进行版本验证或自动回退。

已有browser实例保持当前内存SDK，Node下次重启读取配置，不在运行中卸载/换代码。SSR刷新后的首次水合继续用宿主同批browser投影，显式重启浏览器应用才单独读取当前browser映射；整页分端更新须重启Node。保存不证明所有实例已更新；首版不采集集群运行报告。恢复时手动改回映射并重新启动，不实现版本/业务数据自动回滚。

消费者读取到停用配置后阻止相应SDK获取/启动加载；既有Node启动配置与browser内存实例不承诺立即感知。停用不撤回已有JS或自动拒绝全部业务API；业务服务停用、用户权限与会话撤销继续由已有后端能力执行。

### 6. http、storage和请求隔离

| 基础 | 约定 |
| --- | --- |
| http | browser默认同源/api，提供超时/取消和网络错误；实际服务目标仍由Gateway解析 |
| Auth接线 | 可选Auth SDK通过明确钩子接入会话策略；通用http不写死刷新端点，未选Auth无认证请求 |
| 重放 | 写操作不默认自动重试，显式幂等/重放策略由业务提供 |
| storage | local/session与显式memory适配，序列化/TTL/限定范围清理；保留0/false/空串并反馈失败 |
| 缓存范围 | 公共偏好按应用/能力保存；用户缓存在其上增加用户分区，SDK显式选择，分区不授予后端访问权 |
| 作用域 | 基础机制可复用，用户SDK每请求创建，不将Cookie放入跨用户单例 |
| SSR | 不访问window/localStorage；公开内容客户端不带用户凭据，私有信息不进入浏览器产物 |

AuthUI等可选UI适配器接收所选SDK，不暗中创建另一份默认SDK。Cookie签发/刷新/撤销仍由认证服务负责，Portal负责适用交接。storage不保存HttpOnly会话，Base64不作为加密。

浏览器登录、退出或切换用户后，宿主结束旧Shell及SDK、清理当前应用旧用户的缓存，再以新身份上下文启动。公共偏好保留；同用户的普通配置重启不清理该用户缓存。首版不要求运行中替换用户上下文或逐个热更新SDK。其他应用/标签页和真实Auth的身份通知仍须在正式接入中按现有会话机制验证，原型Alice/Bob按钮不代表真实认证。

### 7. SSR、多应用和业务接入

每个应用读取自己的显式MF映射，可以选择相同或不同实现。跨Zone建立新运行上下文，不能假定主站React Provider持续存在。appId不代替服务端身份或数据权限。同站点首期沿用共享登录，独立并行账号会话后续处理。

Node宿主启动时读取node配置及同批安全browser投影，SSR按请求建立用户SDK但使用该批启动配置，并将安全browser映射与首屏状态传给客户端；水合不额外读取另一份配置。首版不建立compositionId/分端版本配对校验，开发者负责保持可变入口、browser/node产物和发布顺序兼容。

参考站点保留Next页面、SSR/SEO、文档/搜索、媒体/语言/身份；Shell只提供运行/能力装配。Portal专注同源API/页面资源分流，Core Gateway沿用目录路由/启停/签名；业务后端验证用户及自有数据范围。Node MF对接现有Auth Provider准入、账号和Session规则，不因简化模块管理而削弱认证安全。

### 8. 技术与交付

加载器复用官方MF Runtime，Node采用对应适配；Shell提供者独立构建，不引入Next MF插件或宣称远程RSC支持。官方依据：[Runtime](https://module-federation.io/guide/runtime/runtime-api)、[exposes](https://module-federation.io/configure/exposes.html)、[Node](https://module-federation.io/plugin/plugins/)、[Next限制](https://module-federation.io/integrations/framework/nextjs/)。具体构建/运行依赖以真实试点固定。

开发者自行保证MF入口/chunk可达、接口与依赖兼容、分端发布正确、代码无秘密。首版不建设产物清单/摘要、版本仓库、签名或完整性校验管线。browser配置只暴露适用入口，Node私有地址/秘密保持服务端边界；默认部署维持简洁，不新增必需Redis/制品服务。

### 9. 正式配置与首个真实SDK

采用独立MF模块/应用配置两个模型，映射与分端Shell选择随应用保存；MF是代码提供者，不复用服务目录或普通字典行。这样服务路由/安装与能力选择各有明确事实源，也不引入独立发布模型。[实施计划§4](implementation-plan.md#4-首版配置与接口契约)定义字段、拟定API、引用删除/原子保存与bootstrap投影。

管理接口复用service读写权限；Node bootstrap复用服务身份、显式`shell-config:read` grant及owner应用限定，新grant不加入默认first-party授权。browser只获得公开投影；HTTP基址、Cookie等私有上下文由宿主提供。此处是启动读取权限，不是模块版本/完整性治理，也不代替受控Auth Provider部署准入。

首个真实领域为现有I18nSDK，保持namespace/locale、TTL/clearCache和响应校验，而非复制演示接口。先抽取结构化HTTP契约和显式认证接线，解决现有基础class自带续期/重放与领域默认构造问题，再封装MF。P1同步调用方并验证真实Next最小production接入，以便在全面迁移前处理框架限制。

## Risks / Trade-offs

- [开发者配置/升级错误] → 首版由接入测试保证，平台给出明确错误，维护者手动恢复映射；不承诺兼容性自动保护。
- [不同实例更新时机不同] → 明确刷新/重启生效，不把保存显示为全部运行成功。
- [依赖错误或启动循环] → 开发者显式安排初始化，加载器引导与可替换http分开；以后按实际需求补依赖治理。
- [用户状态和秘密串用] → 保留请求/应用隔离与后端授权，降低管理复杂度不放宽身份边界。

## Migration Plan

按[六阶段实施计划](implementation-plan.md)和[36项任务](tasks.md)推进：P1真实词条/Shell/最小Next→P2后台配置→P3认证→P4参考站点/Portal→P5 Notes Zone→P6部署/交付。每阶段真实验收、独立提交，全部完成再同步正式规范归档；T17另验仓库外消费。

恢复失败阶段时只回退该阶段代码或手动改回MF选择并刷新/重启，不增加运行时自动回滚系统。对数据结构的影响使用现有迁移机制及本阶段临时数据处理，不以代码回退承诺业务数据回滚。

## 后续治理

延期：版本仓库和兼容判断、依赖图/求解/自动初始化、产物摘要/完整性、默认模板版本与覆盖合并、发布快照/审批、实例反馈/对账/陈旧状态、灰度/自动回退/热替换。以后有明确使用需求再立项，首版不预留整套表/接口或实现假逻辑。

实现基准e33fb12；P1新增独立Shell/最小Next宿主，P4已将参考站点迁成独立MF消费者，并拆分服务端Portal。当前SDK指南分别说明已交付入口和后续范围，阶段证据见[P1](verification-p1.md)、[P2](verification-p2.md)、[P3](verification-p3.md)、[P4](verification-p4.md)与[P5](verification-p5.md)。
