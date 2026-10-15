# T12：整版验收与公开发布

> 本文只定义该项的要求与验收标准，不包含实施步骤。所属版本与整体要求见 [首个 Public Build 需求](../../PUBLIC_BUILD_REQUIREMENTS.md)。

## 1. 需求目标

用同一版本完成整版验收、发布源码与镜像、上线对应演示并提供安装、体验和反馈入口。

- 覆盖需求：PB-01 至 PB-15 的整版交付，重点 PB-13、PB-14、PB-15。
- 验收场景：A-01 至 A-12。

## 2. 依赖与启动条件

[T01 发布范围与技术决策](01-release-baseline.md)、[T02 Docker 与首次安装](02-runtime-install.md)、[T03 品牌与设计组件](03-brand-design-system.md)、[T04 后台入口与权限工作台](04-admin-workspace.md)、[T05 内容与媒体发布](05-content-media-publishing.md)、[T06 站点配置与官网博客](06-site-config-portal.md)、[T07 内容与界面多语言](07-localization.md)、[T08 用户与认证管理](08-users-auth-management.md)、[T09 完整数据备份与恢复](09-backup-recovery.md)、[T10 开源安全与使用文档](10-open-source-readiness.md)、[T11 官方演示部署](11-official-demo.md)

T09 完整跨实例备份恢复按用户决定从首个 alpha 延期，A-08 本轮只验数据库、媒体、配置与身份在保留卷重建后的持久化；恢复子项保留“未执行”，不可补勾。其余依赖和验收门槛继续适用。

## 3. 验收标准

1. A-01 至 A-12 的适用范围有真实结果，P0 阻断已解决；A-08 恢复子项及其他明确延期项标注未执行，未完成的真实云能力与 P1 不冒充已交付。
2. 源码标签、镜像、官网/演示版本对应，公开资料能完成安装与一个真实任务。
3. 发布和反馈入口实际可访问，安全报告渠道与已知限制清楚。
4. 全部任务包的证据和收尾链接写入总进度表；缺少实际发布时本任务保持待发布。

## 4. 不包含

不把旧变更中的支付、AI、原生 SMS 或 Auth Core 独立部署追加为首版门槛；未通过的范围不得静默移出 P0。

## 5. 现有实现与说明

- [总需求与验收场景](../../PUBLIC_BUILD_REQUIREMENTS.md)。
- [文档治理](../../DOCUMENTATION.md)。
- [当前未完成事项](../../../TASKS.md)。
- [CLI](../../../packages/optimus-cli/README.md)。
