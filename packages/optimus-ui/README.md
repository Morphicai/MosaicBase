# optimus-ui：保留的旧管理界面

本包保留React/Ant Design旧后台及尚未迁移的业务源码，不属于当前默认CMS部署或新功能实现入口。当前管理后台是[mosaic-admin](../mosaic-admin/README.md)，运行组合见[根入口](../../README.md)，功能迁移范围见[参考表](../../docs/public-build/ADMIN_MIGRATION_REFERENCE.md)。

本包docs、src下的组件和页面说明仅解释旧界面，不能作为Mosaic当前设计语言、默认账号、生产部署或功能已验收的依据。合伙人/营销/订单不因旧页面存在自动开放；旧备份页面不代表完整恢复已交付。

需要维护旧代码时阅读实际调用方与package.json脚本，使用受保护配置和独立测试数据，复用现有权限匹配。新后台使用应用内官方shadcn和BFF会话，不移植旧localStorage认证或组件样式。存量代码的真实问题在[TASKS](../../TASKS.md)追踪，不在此扩展第二份排期。
