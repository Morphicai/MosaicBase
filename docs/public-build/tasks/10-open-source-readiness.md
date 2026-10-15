# T10：开源安全与使用文档

> 本文只定义该项的要求与验收标准，不包含实施步骤。所属版本与整体要求见 [首个 Public Build 需求](../../PUBLIC_BUILD_REQUIREMENTS.md)。

## 1. 需求目标

首版源码、构建产物和公开文档可交付，许可与秘密处置明确，首次使用者能依公开资料部署和调用 API。

- 覆盖需求：PB-11、PB-13、PB-15。
- 验收场景：A-09、A-12 的公开资料部分。

## 2. 依赖与启动条件

[T01 发布范围与技术决策](01-release-baseline.md)、[T02 Docker 与首次安装](02-runtime-install.md)、[T03 品牌与设计组件](03-brand-design-system.md)、[T04 后台入口与权限工作台](04-admin-workspace.md)、[T05 内容与媒体发布](05-content-media-publishing.md)、[T06 站点配置与官网博客](06-site-config-portal.md)、[T07 内容与界面多语言](07-localization.md)、[T08 用户与认证管理](08-users-auth-management.md)、[T09 完整数据备份与恢复](09-backup-recovery.md)

首个 alpha 按用户决定明确延期 T09 完整跨实例备份恢复，不将其作为本轮前置门槛，也不宣称已支持恢复。T02 的数据库和媒体卷持久化仍为必需；其余依赖必须满足后才能宣称本项完成。

## 3. 验收标准

1. 许可证、资产使用权和必要声明已确认；源码/历史/镜像风险有检查结果与处置结论。
2. 公开部署无开发认证绕过，浏览器/公开 API/普通错误与日志不暴露秘密。
3. 按公开材料从无私有配置的新环境部署并完成最小 API/SDK 调用。
4. 本任务完成时已对 T02 至 T08 的最终实现复核，并公开 T09 延期的实际限制；只完成前置盘点不算满足本项要求。

## 4. 不包含

不扩展为全平台重构或合规认证；额外云服务配置及远端历史重写按对应授权与实际需求处理。

## 5. 现有实现与说明

- [文档入口](../../README.md)。
- [安全模型](../../SECURITY_MODEL.md)。
- [对外安全说明](../../SECURITY_FOR_CUSTOMERS.md)。
- [CLI](../../../packages/optimus-cli/README.md)。
