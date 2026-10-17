# Proposal: Mosaic Shell与首版简单MF管理

状态：2026-10-17P1–P6实现与阶段验收已完成；最终证据见[P6](verification-p6.md)。见[架构](architecture.md)、[设计](design.md)、[实施计划](implementation-plan.md)、[C端拆分](client-decomposition.md)及[任务](tasks.md)。[原型评审](prototype-review.md)不计入正式交付进度。

## Why

业务方需要通过Shell复用MF SDK，并能在后台增加/替换默认实现。首版先实现登记、选择、加载和实际使用，避免版本、兼容与完整治理成为接入前置；健壮性和依赖发布质量由开发者保证。

## What Changes

- 独立Mosaic Shell作为MF提供者、组装者和SDK统一入口；平台运行SDK统一MF交付，内部包/类型不形成平行业务入口。
- Shell提供默认http/storage/上下文和简单加载管理；Auth/词条/内容/媒体等领域SDK独立MF，页面和数据归应用。
- 后台只管理MF的key/名称/entry/expose/运行端/启停，以及应用能力映射和必要配置；保存后刷新或重启采用，不实现发布快照/版本仓库/实例治理。
- 管理器按映射加载factory、传入上下文、复用/释放适用实例并反馈错误。接口兼容、依赖顺序、browser/node发布和测试由开发者负责，首版不做版本/契约兼容、依赖图或产物完整性验证。
- Portal仅服务端Web接入，Core Gateway复用服务目录路由与既有身份/权限；拆分现有Next站点，保留SSR/SEO、文档、语言、媒体和认证。
- **BREAKING**：实现时业务SDK运行入口改为Shell/MF，同步消费者、类型/模板/测试/文档并移除旧装配委托，不静默回退本地SDK。
- 保留加载失败反馈、应用/请求状态与秘密隔离、后台写权限及既有Auth/业务授权；真实验证browser/Node、后台替换和Zone用户写入。
- 按六个可独立验收的阶段实施：真实词条消费→后台配置→认证接入→现有站点迁移→Zone用户业务→部署交付。每阶段包含真实数据、正常/失败行为及回读证据。

## Capabilities

### New Capabilities

- `headless-capability-runtime`：最小显式运行上下文、按需初始化/释放与请求隔离，暂不做依赖图框架。
- `client-application-host`：独立Shell、服务端Portal和参考应用分离。
- `shell-sdk-composition`：Shell提供/组装MF、稳定SDK名称入口与基础上下文。
- `federated-capability-loading`：MF统一交付、当前映射加载、分端与失败反馈，版本兼容由开发者保证。
- `capability-module-management`：简单MF CRUD/启停和应用映射保存/替换。
- `zone-user-workflow`：独立业务真实用户流程、授权、导航及持久化/服务停用。

### Modified Capabilities

- `client-sdk`：运行SDK经Shell选定MF交付、使用宿主基础机制，保留领域行为。
- `i18n-public-read`：词条经选定MF消费，保留真实namespace/locale接口、TTL/清缓存与SSR/CSR更新规则。
- `auth-provider-extension`：Node MF对接现有认证注册/准入，不改变账号与Session安全。
- `portal-content-rendering`：参考应用消费MF SDK，保留SSR/SEO与当前站点功能。
- `service-ops-workspace`：应用聚合现有服务/入口并展示配置的能力映射，不新增MF发布/实例系统。

## Impact

影响方案中的Shell、MF提供/加载、当前SDK、简单管理、Portal与参考站点及相关构建/文档/Skill。源码与部署尚未修改，不据设计承诺包/镜像已发布；默认保持简洁无Redis，数据与身份边界沿用。

明确后续：版本仓库/比较、契约/共享依赖兼容、依赖图/求解/自动初始化、制品摘要/完整性、发布审批/不可变快照、默认模板版本合并、实例反馈/对账、灰度/自动回退/热替换。完整Auth替换、同页业务微前端等保持独立范围；T17另验仓库外交付。
