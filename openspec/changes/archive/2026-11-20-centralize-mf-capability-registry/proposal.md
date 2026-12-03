# Proposal

## Why

当前每个应用都要重复登记平台 SDK 并维护 Browser/Node 映射，模块名像是应用所有，平台 Browser 产物也依赖可裁剪的 Default Site。需要让发布方定义能力、平台统一发布、应用按能力名消费，同时保护内置能力和现有身份边界。

## What Changes

- Core 提供统一能力注册表。发布方声明能力 ID、契约、用法及 Browser/Node 产物；消费者按能力 ID 和运行端查询，共用同一 MF 包的能力按包一起启用、停用和回退。Admin 可查看归属、版本、影响范围、审核及实际加载证据。
- 内置能力 ID、命名空间和 MF 容器名由平台预留，只走可信平台发行路径。扩展发布使用绑定服务实例的发布凭据；同一包版本的相同提交幂等，不同内容冲突。业务发布方和常规后台不能替换或停用内置实现。
- **BREAKING**：直接移除逐应用 MF 映射及旧读写接口。应用身份、登录域、运维入口关系和消费授权仍各自独立。没有每应用的版本选择。
- 平台内置 Browser 产物从 Default Site 移到由 Core 控制的制品存储，由 Portal 同源提供；Node 产物只走内部入口。标准部署不新增制品服务。
- 从空库验证官方双端闭环，包括关闭 Default Site 后独立博客的 SSR、语言切换和原生弹窗登录；登录弹窗复用 SSR 的同批 Browser 快照。再开放经审核的 Browser 扩展；私有 Node 扩展要等目录及每个制品请求的授权都能验收才开放。
- 不导入、转换或兼容本次变更前的数据和配置。新注册表保留不可变制品和已发布快照；纯 Browser 宿主刷新或 Node 宿主重启后采用更新。

## Capabilities

### New Capabilities

无。扩展现有的能力管理和联邦加载规范。

### Modified Capabilities

- `capability-module-management`: 统一能力注册、容器名保留、归属及幂等发布，按包审核、启用和回退。
- `federated-capability-loading`: 按全局能力名解析、分端读取及已验证产物加载。
- `shell-sdk-composition`: 全局启动解析、按需初始化与 SSR 快照接续，维持宿主上下文隔离。
- `headless-capability-runtime`: 宿主按需使用能力，移除逐应用映射作为初始化条件。
- `client-application-host`: 默认安装引导全局目录；独立应用无需 MF 映射。
- `default-site-deployment`: 平台 Browser 产物可用性不依赖 Default Site。
- `runtime-naming`: 应用与服务标识和全局能力标识分离。
- `service-ops-workspace`: 运维关系与能力注册表分工；区分声明依赖、发布状态和实际加载。
- `application-extension-reference`: 仓库外发布方按自有名字发布，由独立消费者按能力名加载。
- `i18n-public-read`: 词条 SDK 通过全局内置能力提供。
- `public-locale-preference`: 语言 SDK 无需逐应用补绑。
- `client-sdk`: 领域 SDK 从全局能力目录取得运行实现，保持上下文隔离。
- `portal-content-rendering`: 参考应用按全局能力消费，SSR 使用同批公开投影。
- `blog-sdk-login-dialog`: 迟到的弹窗也使用该页面所属快照；区分 Default Site 停止时的验收范围。
- `c-end-page-namespace`: 运维入口关系脱离 MF；Portal 保留独立 Browser 制品路径。
- `optional-content-blog`: 安装检查能力是否可解析，博客自有资产与平台制品分开。

## Impact

涉及 Core 的联邦控制面、持久化和部署引导，Admin 的服务治理页面，Portal 资产入口，Shell/SDK/站点适配层，Default Site、官方站接入示例、可选内置博客以及开发者套件。业务 API、Gateway 路由权限和登录域保持各自职责；已有消费者源码改用新契约，标准安装无需旧表、旧接口、旧配置或既有数据库。
