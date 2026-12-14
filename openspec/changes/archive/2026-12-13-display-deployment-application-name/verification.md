# Morphix dev 验收

Mosaic MCP 读取应用 `4`，技术标识为 `morphix-marketing`，显示名为 `Mosaic Base`。从 GitHub 仓库 `the private marketing repository` 的 `main` 精确提交 `6e1fec2b50804749d92eebedfa10818e508164e0` 同步部署声明。新声明摘要为 `d859ed8b527c242b2cba0e3fefca57a71a8b28540c8f00b3dfb0614db91fcccb`。

营销应用继续使用健康部署 `13` 和运行提交 `852049ff847375f5a6007e44415093581ae00ca4`。集成与 Portal 审批均为 `approved`，Portal 路由为 `/marketing/*`。首页、营销页和静态资源、Blog 列表及文章、Admin 登录页返回 200，旧营销入口返回 404。

dev 的五个应用角色使用同一个 amd64 镜像 `mosaic-base/mosaic:2b4f650d-app-display-5808bd4dcb67`，镜像 ID 为 `sha256:b4880218422ccfd98471961ac311564fbed7b957cd1d953524ff7be72d698ebe`。发布包叠加编译后的 Core 模块和 Admin 页面。检查确认原 PostgreSQL 容器、迁移数量和 Blog 路由一致。

Core 97 项测试、Admin 92 项测试和类型检查、营销应用 2 项测试均通过。实际发布镜像在隔离环境连接 Core 测试夹具渲染 Admin 列表及详情，验证新标题和未配置显示名时的默认值。线上显示名由实际 MCP 读回确认。

发布遇到打包校验清单包含自身，以及远端解包权限导致 Compose 中 UID 1000 无法遍历 Core 的编译目录。修正校验范围和文件权限后，以实际运行 UID 验证镜像，再执行发布。失败的实例已自动回滚，最终发布通过。

回滚基线为 `mosaic-base/mosaic:2b4f650d-blog-50b64166680f`。验证过的备份位于 `<internal evidence path>`。回滚到旧解析器前，先在营销仓库撤销显示名声明并同步对应的分支提交。
