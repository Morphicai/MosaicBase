# Mosaic Base 无头基座架构

状态：2026-10-17首版简化设计，尚未实现。本文定义模块和边界；[设计](design.md)定义配置/运行流程，[C端拆分](client-decomposition.md)定义迁移，[任务](tasks.md)仅跟踪首版实施。[根架构](../../../ARCHITECTURE.md)仍描述当前运行代码。

独立[微代码原型](prototype/README.md)已验证部分目标责任，具体结论/证据边界见[评审](prototype-review.md)。正式平台尚未接入该原型，图中的新增目标不据此算已交付。

## 1. 核心决策

1. Mosaic Shell是独立C端基座，既提供MF又组装MF，向业务方提供统一SDK获取入口。
2. 平台运行时SDK统一MF交付。内部包仅组织实现/类型，最小启动器负责先加载Shell，不成为另一套业务SDK入口。
3. 首版MF管理器只做登记、应用映射、加载、基础上下文注入、实例复用/释放及失败反馈。开发者保证接口兼容、依赖、版本和产物健壮性。
4. 默认基础http/storage等由Shell提供，领域SDK独立MF，页面/流程/业务授权与数据归应用。
5. Portal / Web Gateway负责服务端Web接入；Core Gateway复用Core内部服务目录与HTTP路由，不执行MF模块。
6. 版本管理、兼容性检查、依赖求解、制品完整性、发布快照、实例治理和自动回退明确后续，不作为首版前置。

## 2. 分层与请求关系

```mermaid
flowchart TB
  ADMIN[管理后台：MF登记 / 应用映射 / 启停]
  CONFIG[Core配置API：保存与读取当前配置]
  BOOT[最小启动器]
  SHELL[Shell MF：runtime与统一SDK入口]
  MANAGER[简单MF管理器：查映射 / 加载 / 实例化]
  BASE[基础MF：http / storage / 上下文]
  SDK[领域SDK MF：Auth / 词条 / 内容 / 媒体]
  APP[参考站点 / Zone / 外部业务]
  WEB[Portal / Web Gateway]
  CORE[Core本地API / Core Gateway]
  API[平台与业务服务 / 各自数据]
  ADMIN --> CONFIG -->|读取当前映射| BOOT
  BOOT --> SHELL --> MANAGER
  MANAGER --> BASE
  MANAGER --> SDK
  APP -->|getSdk| SHELL
  SDK -->|使用注入的http| BASE
  BASE -->|浏览器HTTP| WEB --> CORE --> API
  SDK -->|SSR或Node私网调用| CORE
```

配置读取、MF代码加载和业务HTTP分别处理。保存配置只代表保存成功；浏览器刷新或Node重启后采用当前地址。控制台不根据保存推断实例已加载。

| 层 | 首版职责 |
| --- | --- |
| 应用 | 页面/路由、SSR/SEO、流程、权限及自己的业务数据 |
| Mosaic Shell | 独立启动、提供/组装MF、应用上下文、SDK获取和可选框架/UI适配 |
| 最小运行机制 | 显式初始化、application/request实例范围、结束释放和错误；暂不实现通用依赖注入/依赖图框架 |
| MF能力 | 基础与领域SDK factory，由开发者保证兼容/依赖和发布质量 |
| Web接入 | 同源API、Cookie交接、页面/资源与Zone分流 |
| 服务与数据 | Core本地平台能力、Gateway目录路由、目标服务授权和持久化 |

## 3. 三类能力的归属

| 类别 | 归属和方式 |
| --- | --- |
| 共享基础 | Shell提供默认http/storage/上下文、简单MF管理器和必要错误接口；相同接口可由管理员替换MF映射 |
| 领域能力 | Auth、词条、文章、媒体、站点配置等提供MF SDK，Shell按名称取得并注入基础上下文 |
| 应用自有 | 页面、编辑器、布局、业务规则/编排、授权、数据库/迁移与URL/SEO；需要复用时另暴露MF SDK |

共享的是机制与适用实例，用户请求状态不共享。基础能力可替换也可不选，未配置storage的公开应用仍可启动。storage是本地KV/偏好/缓存，公共与用户缓存显式分区；文件对象存储归媒体服务，业务数据库归应用。布局、导航和登录UI均可选。

## 4. 模块拆分与依赖

| 模块 | 首版交付边界 |
| --- | --- |
| 最小启动器 | 从应用配置取得Shell MF地址与导出，加载runtime，不依赖待初始化SDK |
| Shell MF提供者 | 独立构建分端runtime和默认基础MF，带最小可运行宿主；规划`@mosaic-base/shell`，P1工程已创建 |
| Shell MF管理器 | 复用官方MF Runtime，按当前应用映射异步加载factory、复用实例、报告失败 |
| 最小运行上下文 | 向SDK提供http/storage/应用信息，显式隔离application/request状态；按需提取内部包，不先建设通用DI框架 |
| 基础MF | 通用请求与浏览器storage默认实现，不在http写死认证刷新 |
| 领域MF | 复用现有SDK内部实现，MF暴露SDK factory；开发者保证接口和依赖 |
| 接入配置模块 | Core内复用管理权限保存MF条目和应用映射，不做版本仓库/发布系统 |
| Portal与Core Gateway | 复用同源代理、Cookie和服务目录路由；业务后端继续鉴权 |
| 参考应用与Zone | 从现有Next拆分页面/SSR，消费Shell MF SDK，业务各自持有数据 |

分层不强制逐层新增package或容器。内部源码仍按需用`@mosaic-base/*`组织，域SDK对业务运行交付统一MF。

## 5. MF提供与组装

Shell MF暴露稳定runtime factory，运行后通过`getSdk(capabilityKey)`取得映射到的SDK。后台增加MF只改当前应用配置，不新增Shell的JavaScript命名导出；不要求为新增SDK重建Shell。

框架适配属于宿主接入层。React入口以`ShellProvider`预加载页面能力，组件以`useSdk`取得就绪实例；适配工具/类型正常import，领域SDK仍经MF加载。类型契约由开发者维护，不增加运行时版本治理。浏览器身份变化时重建Shell并清理当前应用旧用户缓存，SSR仍每请求创建用户实例。

默认配置作为应用创建起点；管理员直接维护应用自己的显式映射，同一应用/能力/运行端只保留一个选项。首版不实现模板继承、版本比较或自动兼容判断。错误接口、缺失业务依赖由模块作者和应用开发者在接入测试中保证，运行错误如实反馈。

## 6. 首版管理对象

| 对象 | 保存内容 |
| --- | --- |
| MF条目 | key、名称、entry地址、expose、运行端browser/node、启停 |
| 应用能力映射 | 应用、能力名称、所选MF条目、必要公开配置及适用服务端配置引用 |
| 当前宿主 | 当前应用信息、加载中的映射、SDK实例和局部加载错误，不建立集群实例治理表 |

当前配置正常表单校验和后台权限保留；entry URL里可以由开发者自带版本路径，平台不解析、比对或管理版本。模块meta/types可帮助开发，但首版不执行契约版本检查或完整SDK结构验证。

## 7. 多应用、SSR和网络边界

各应用可以选择不同MF地址；跨Zone后建立新Shell上下文。appId、服务scope和Auth Realm/Domain分别表达应用、路由与身份规则，appId不授予访问权。同站点首期沿用共享登录，独立并行账号会话后续设计。

Node宿主启动读取同批分端配置，SSR按请求创建身份实例并把该批安全browser映射/首屏数据交给页面，避免水合另取变化配置。Node启动读取受服务身份、显式grant和应用owner限制。首版不做分端版本配对检查、不承诺可变URL升级原子性；开发者负责发布可兼容的browser/node代码，Cookie/Node私有配置不进入浏览器。

| 交互 | 路径 |
| --- | --- |
| 模块加载 | 启动器/Shell管理器→所配置MF制品源 |
| 浏览器API | SDK→http→Portal→Core本地API或Core Gateway→业务服务 |
| Node/SSR | 请求作用域SDK→Core私网入口 |
| Zone页面 | 浏览器→Portal→Core Gateway→独立页面应用 |

Core Gateway已在Core进程内实现，负责查目录、路径转换/转发、启停和内部身份、签名上下文与追踪；平台本地API交给本地Controller。用户和记录权限由目标服务验证。MF停用在消费者读取新配置后阻止相应获取，不撤回已有JS或自动停用API；业务服务停用和会话撤销沿用后端规则。

## 8. 后续治理与交付状态

后续独立完善：模块版本仓库、契约/共享依赖兼容检查、依赖图/求解/自动初始化、产物清单/摘要与完整性验证、默认模板版本/覆盖合并、不可变组合/发布审批、实例反馈/对账/陈旧状态、灰度/自动回退与热替换。首版不预建这些数据表或把它们写成验收前提。

开发者首版负责MF接口、依赖顺序、browser/node兼容、entry/chunk发布、类型和业务测试。平台保留加载错误、必要资源释放、用户请求隔离、服务端秘密隔离、管理权限及既有认证/业务授权，不额外设计复杂治理。

当前代码基准e33fb12。P1已实现独立Shell MF/基础能力、词条MF与最小Next消费；现有Core/Gateway/Zone仍可复用，P2后台MF管理和正式分端bootstrap已交付，真实认证接线与完整站点迁移尚未完成。只读参考、文档完整和mock均不代替实际browser/Node加载、后台替换、SSR与Zone用户写入验收。T17继续验证仓库外消费和部署；同页业务微前端、完整Auth替换、AI翻译及完整备份维持独立范围。
