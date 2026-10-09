# Mosaic Base

平台提供管理后台、C 端入口、认证与权限、服务目录和 Gateway；业务域通过独立服务接入。开发中的接口和测试数据不承担历史兼容承诺，规则见 [AGENTS.md](AGENTS.md)。

## 开发入口

Node 与 pnpm 版本以 [package.json](package.json) 为准。

```sh
pnpm install
pnpm dev:auth
```

认证开发服务：管理后台 `http://localhost:8082`、API `http://localhost:8084`、C 端 `http://localhost:8086`、Better Auth `http://127.0.0.1:8106`。首次通过 Setup 创建管理员，账号由操作者设置。环境配置见 [环境变量治理](docs/ENVIRONMENT.md)，全部应用端口见 [端口登记](docs/PORT_ALLOCATION.md)。

新管理后台使用 `pnpm dev:admin`，入口为 `http://localhost:8090`，提供安装、登录、权限工作台和只读内容列表。运行配置与验证见 [Mosaic Base Admin](packages/mosaic-admin/README.md)；旧后台 8082 在新后台覆盖其业务功能前保留。

## 文档导航

- [文档总入口](docs/README.md)：当前架构、接口、接入与使用说明。
- [平台架构](ARCHITECTURE.md) · [认证架构](docs/AUTH_ARCHITECTURE.md)。
- [路线图](ROADMAP.md) · [待办索引](TASKS.md)：保留未完成和明确延期事项。
- [正式规范](openspec/specs) · [进行中变更](openspec/changes)。
- [历史记录](docs/history/README.md)：验收、评审、研究和已替代计划。

文档维护流程见 [文档治理规则](docs/DOCUMENTATION.md)，执行 `pnpm check:docs` 检查当前文档引用。
