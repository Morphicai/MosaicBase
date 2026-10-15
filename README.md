# Mosaic Base

平台提供管理后台、C 端入口、认证与权限、服务目录和 Gateway；业务域通过独立服务接入。开发中的接口和测试数据不承担历史兼容承诺，规则见 [AGENTS.md](AGENTS.md)。

## 开发入口

首次公开 alpha 尚未发布；当前仓库仍为私有仓库，没有可对外使用的同版演示或 Release。已验证的默认部署组合为 Linux arm64、Node 22、SQLite、本地媒体存储和 Redis 7.4.11。生产安装见[自部署指南](docs/SELF_HOSTING.md)，从空卷完成 Setup，自行设置管理员账号与密码。

后台已支持内容/分类发布、真实媒体上传与使用、站点通用配置、人工多语言词条、账号/角色、认证及服务治理。C 端消费公开 API/SDK，支持已发布内容、词条 SSR/CSR 和受控应用入口。具体证据与未完成范围见 [Public Build](docs/PUBLIC_BUILD_REQUIREMENTS.md)。

本地开发使用 Node 22 与 pnpm 9.15.4。先按[环境变量治理](docs/ENVIRONMENT.md)准备配置；不要向 Git 提交已填写的配置文件。

```sh
pnpm install --frozen-lockfile
pnpm --filter 'nest-service^...' --filter @optimus/client-sdk... --filter @optimus/auth-ui... build
mx-env run --no-global -f packages/optimus-api/.env.local -- pnpm dev:api
# 在另外两个终端启动页面服务
mx-env run --no-global -- pnpm dev:next
mx-env run --no-global -- pnpm dev:admin
```

管理后台 `http://localhost:8090`、API `http://localhost:8084`、C 端 `http://localhost:8086`。首次通过后台 `/setup` 创建管理员。旧后台 8082 和可选 Better Auth 服务不属于以上最小开发组合，全部应用端口见[端口登记](docs/PORT_ALLOCATION.md)。

后台运行与操作见 [Admin](packages/mosaic-admin/README.md)，C 端运行与 SDK 边界见 [Portal](packages/optimus-next/README.md)。自由扩展使用[应用接入指南](docs/APPLICATIONS.md)、[独立持久化应用](examples/mosaic-notes/README.md)及仓库内的应用开发 Skill。现有 `@optimus/*` 标识在后续独立命名迁移中处理。

完整跨实例备份恢复、AI 翻译、合伙人/营销/订单和模块微前端明确延期；保留数据卷重建的验收不等于灾难恢复。公网 HTTPS、统一候选与公开分发仍需验收。当前没有发布可用的演示链接；历史截图与验收见[后台功能验证](docs/public-build/ADMIN_FUNCTION_VERIFICATION.md)。

自有源码采用 [MIT](LICENSE)，版权属于 **Morphix**；第三方保留[原许可](THIRD_PARTY_NOTICES.md)。贡献、安全报告和未发布版本记录分别见 [CONTRIBUTING](CONTRIBUTING.md)、[SECURITY](SECURITY.md) 与 [CHANGELOG](CHANGELOG.md)。

## 文档导航

- [文档总入口](docs/README.md)：当前架构、接口、接入与使用说明。
- [平台架构](ARCHITECTURE.md) · [认证架构](docs/AUTH_ARCHITECTURE.md)。
- [路线图](ROADMAP.md) · [待办索引](TASKS.md)：保留未完成和明确延期事项。
- [正式规范](openspec/specs) · [进行中变更](openspec/changes)。
- [历史记录](docs/history/README.md)：验收、评审、研究和已替代计划。

文档维护流程见 [文档治理规则](docs/DOCUMENTATION.md)，执行 `pnpm check:docs` 检查当前文档引用。
