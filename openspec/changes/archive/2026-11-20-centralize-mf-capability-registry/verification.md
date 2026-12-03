# MF 注册表验收记录

本次使用隔离的空 SQLite 和临时 Compose 项目。开发体验环境、既有数据及外部部署未改动。Browser 扩展和私有 Node 扩展均默认关闭。

| 验收范围 | 验收结果 |
| --- | --- |
| 空卷安装与生产镜像 | Core、Portal、Default Site、Admin 从空卷启动并完成 Setup。Portal 和 Default Site 各有独立服务身份。真实全页登录和回调成功；停止 Default Site 后 Portal 继续提供 Browser 制品。重建容器后注册表、摘要制品和用户会话保留。 |
| 官方制品与回退 | 官方名称和容器名保留；Browser/Node 从同一修订加载。逐能力替换、缺编译产物、过期修订、失败事务均不能留下半个发布。独立博客在切换官方 Auth 后仍用 SSR 修订打开登录弹窗，重启宿主采用新修订，回退并重启后恢复原包。 |
| 应用接入 | Default Site 停止时独立博客仍可访问、弹窗登录和续期；同址不刷新切语言，正常退出。可选 Content Blog 经安装器启停，自己的 Next chunk 与全局 MF 独立存取。最小 Next 宿主实际加载 SSR 和 Browser 词条。 |
| 扩展和权限 | Browser 扩展相同发行并发提交幂等；同版本不同内容、伪造归属和容器名、删除并重建服务后使用旧凭据均失败。Core 和 Admin API 校验读取、审批、启用权限；仅持有 MF 读取权限的角色也能从后台进入注册表，看到内置锁定、发行状态和未观测加载。 |
| 私有 Node | 双端 Notes 发行缺任一审核或审核已撤回时不能生效。Notes 页面通过 Browser SDK 写入专属记录；另一授权消费者通过实际 Node SDK 读取同一记录。Manifest、入口和 chunk 均要求正确授权，撤权后旧快照也不能读；升级和回退同步切换两端。 |
| 开发者套件 | 在仓库外安装真实 SDK tarball，生成并构建独立业务及第二个 Next 消费者，验证 SDK 声明、产物及独立锁文件，无逐应用 MF 配置。此项不等同于部署这两个生成的容器。 |

复验入口见 [MF 注册表指南](../../../../docs/MF_REGISTRY.md#verify-locally)。补充检查包括 Core 的 SQLite 注册表、应用运维和部署组合用例，Shell/Portal/Server SDK 测试、Notes 模型测试、Admin 类型/界面检查，以及文档和权限校验。
