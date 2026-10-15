# Design

## Context

生产main已在监听前执行同一组迁移。当前Docker把大量workspace node_modules和整包复制进每个target，pnpm prune不证明单目标依赖闭包；公开预览在client读取NEXT_PUBLIC_PORTAL_URL，镜像换环境后仍是构建值。

## Decisions

1. Node22 Alpine固定版本、frozen-lockfile构建。Core按冻结锁文件的生产安装及实际workspace依赖闭包准备，前端使用Next官方standalone输出，显式复制Core编译dist及前端standalone/static/public；不依赖主机产物。镜像中无本机.env、会话、数据库、日志和Next缓存。用当前受控源码快照验证，排除并行品牌工作未提交文件。
2. Compose强制管理员/客户端签名、认证加密与标识查询、服务身份、预览和Redis秘密；不共享JWT fallback，固定production/TEST_MODE=false/BYPASS_CAPTCHA=false和BACKUP_ENABLED=false。临时验收随机秘密只通过进程环境，不写命令行或日志。
3. Core健康读取setup/status的实际数据库connected和API状态；前端健康反映进程可服务，业务闭环另验。首次安装未完成仍可健康。
4. BFF按真实文章语言/ID生成完整预览链接，MOSAIC_PORTAL_PUBLIC_URL在运行时读取；UI只打开BFF链接。更新所有仓库调用/指南并移除旧形式，不做别名。
5. 独立Compose project、随机宿主端口和空命名卷，从受控源码构建；实际读图输入验证码而非TEST_MODE。写入内容/公私媒体/词条/配置后force-recreate，保留相同秘密/卷回读；最后只清本project资源。

## Risks / Trade-offs

- pnpm9 deploy源码强制关闭frozenLockfile并重新解析workspace peer，改用frozen生产安装再打包选定workspace包；需实际镜像启动证明依赖与native模块完整；不把构建成功等同可运行。
- 当前只声明Linux arm64、SQLite/local/Redis的实测；公网HTTPS、其它CPU/数据库及完整跨实例恢复另验。
- 部署秘密和数据必须长期保留，重新生成密钥不是重建流程；验收环境生命周期不代替部署者自己的秘密管理。
