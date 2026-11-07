# Mosaic Base 开发指引

项目与接口规则以[AGENTS.md](AGENTS.md)为准。当前文档入口为[docs/README.md](docs/README.md)，维护规则见[DOCUMENTATION](docs/DOCUMENTATION.md)。修改前阅读相关实现、调用方与正式规范，不从历史交接或旧测试数量推断当前能力。

## 默认运行组合

| 层 | 当前入口 | 职责 |
| --- | --- | --- |
| L0管理 | packages/mosaic-admin，8090 | Next、应用内官方shadcn、中英文、BFF与HttpOnly会话 |
| L0站点 | packages/optimus-next，8086 | Next参考应用、固定导航、SSR/SEO、公开SDK与Zone入口 |
| L1 | packages/optimus-api，8084 | 平台API、身份/权限、服务目录、Gateway、内容与媒体 |
| L2 | examples/mosaic-notes及独立应用 | 自有页面、业务数据与迁移，经SDK/HTTP使用平台能力 |

默认生产安装为[CMS Compose](docker-compose.cms.yml)：Core、Portal、Admin，SQLite/local持久化，无需Redis。默认使用memory缓存与数据库原子认证状态；Redis为可选组合，认证状态不可用时禁止降级。MySQL及云存储是可选组合，PostgreSQL运行时不在当前支持承诺中。

旧optimus-ui、Caddy部署和partner/marketing/order源码保留，但不属于当前最小开发与默认部署组合。不要用dev:all启动全部延期业务。按[根开发入口](README.zh-CN.md#开发入口)和[环境指南](docs/ENVIRONMENT.md)准备配置、构建共享包，只启动本次需要的服务；没有预设通用管理员或免验证码登录保证。

## 实施边界

- 产品名为Mosaic Base，新代码按[品牌命名](docs/BRAND.md)处理；自有包已统一@mosaic-base/*；CLI、SDK导出、变量和协议按[技术命名边界](docs/NAMING.md)另行迁移。
- 接口稳定性承诺、旧调用形态清理与开发测试数据规则按 [AGENTS.md](AGENTS.md) 执行，不在本文重复。
- 管理界面使用应用内官方shadcn，不创建新的共享UI包；后台中英文、主题、留白、键盘和错误态按[界面约定](docs/public-build/ADMIN_UI_COMPONENT_AUDIT.md)维护。
- 业务应用拥有自己的数据库与迁移，不导入Core Entity或共享平台业务表；用[应用接入](docs/APPLICATIONS.md)、[SDK](docs/SDK.md)和[应用开发Skill](.agents/skills/mosaic-app-development/SKILL.md)扩展。
- 平台路由复用服务目录的scope/target；应用本地路由由应用声明，不为每个业务接口增加Core路由。菜单可见不等于业务授权。
- 身份校验和权限在服务端执行，复用统一守卫、资源策略和服务能力grant，不能用手写perms.includes替代通配权限匹配。
- 数据结构通过各服务的TypeORM迁移维护，运行时DB_SYNCHRONIZE=false。数据库/秘密/身份安全依各自约束处理，不为旧测试账号或配置增加兼容分支。
- 配置通过受保护环境注入；不打印.env、密钥、密码、Cookie或签名预览URL。示例只描述key名和配置契约。

## 验证与交付

先建立可复现失败或具体需求，完成真实适用检查，报告实际结果和限制。生产构建与定向测试不等于API全库tsc或全仓测试通过。验收写入使用明确范围的临时数据，不重置已有体验站。

```sh
pnpm check:docs
node --test scripts/check-docs.test.mjs
pnpm check:ports
pnpm check:licenses
openspec validate --specs --strict
git diff --check
```

按改动选择包级测试与构建，命令见包README。文档SDK共享示例用pnpm --filter @mosaic-base/portal check:doc-examples编译/读取；需要本地Core的命令先确认服务就绪。SDK在仓库外的制品安装与部署尚按T17验收，不写成公共npm已发布。

整体状态只更新[主需求§9](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)；文档治理细则（TASKS 索引口径、归档与历史证据规则）见 [AGENTS.md](AGENTS.md) 与[文档治理规则](docs/DOCUMENTATION.md)，不在本文重复。恢复开发入口见[执行计划](docs/public-build/EXECUTION_PLAN.md#7-恢复开发入口)。

源码公开与版本发布按[发布指南](docs/RELEASING.md)分开验收，不能以文档检查通过宣称依赖全部安全或整版已公开发布。
