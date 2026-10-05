# T02 Docker 与首次安装验收

日期：2026-10-04。基准：`474159c`，分支 `release/public-build-v0.1`。本轮使用独立 Compose 项目 `morphix-t02` 和新建数据卷，未清理或修改当前 dev 数据。当前使用入口见 [自部署指南](../public-build-v1-deliverables/SELF_HOSTING.md)。

## 实际执行

- Docker/OrbStack：Linux ARM64，Node 22.22.1、pnpm 9.15.4；源码依赖按冻结锁文件安装，本机 node_modules 与环境文件未复制。
- API、Portal、Admin、Better Auth 四个角色镜像成功构建。MinIO 公共镜像拉取失败后，按官方固定安全版本从源码构建，成功启动。
- Compose 配置解析通过；API 内部健康检查使用已有内部调用凭据。Redis、MinIO、API、Portal、Admin、Better Auth 均健康，三个代理入口实际 HTTP 200；供应商 `/internal/*` 公网代理 HTTP 404。
- 镜像源树检查发现本机环境/数据库/Agent 状态文件数量为 0；不把依赖包内的测试资源当作本机秘密。
- 通过 Playwright/Chrome 打开真实 Setup 页面并提交，首次安装 HTTP 201；CLI 查看数据库 connected=true、isInitialized=true。
- 使用生产模式真实验证码及随机专用测试密码完成管理员登录，CLI 具名 actor 请求受保护 `/api/user/one/info` 成功并创建分类。
- 实际 multipart 上传 PNG，Core 保存元数据、MinIO 保存文件；SHA-256 字节核对成功。
- 保留卷重建所有容器后，再次以真实验证码登录，安装状态、分类及原图片字节仍正确。没有使用验证码绕过。

验收脚本为 `scripts/public-build-runtime-e2e.mjs`，配置通过 mx-env 注入，CLI 状态/图片/凭据保存在忽略的本机目录。浏览器验证码由 Agent 从实际截图识别后输入。本轮包含验收脚本错误端点修正及显式 resume，再由最终脚本完成重建验证；不称为全流程一次无错误运行。

## 发现并修复

1. Docker workspace 清单不完整；改为完整包及 pnpm 配置构建。缩小 COPY 时冻结安装暴露缺少 `.pnpmfile.cjs` 的校验错误，已一并保留受控安装配置。
2. 过宽 `*.sqlite*` 规则误排除 SQLite TypeScript 源文件；收窄为实际运行数据库及 WAL/SHM 文件。
3. 关闭 Source Map 后旧 Babel helper 硬编码规则位置导致后台构建失败；核对其无消费者后删除，干净构建通过。
4. 运行命令使用错误的 serve 二进制路径；按安装包 bin 声明修正。
5. Setup 已安装后用另一账号重放返回 201；补充持久化检查与单进程排他，重放/并发返回 409，失败后仍能重试。
6. 文件上传者被 403 误拒；实际查询显示请求用户 ID 为 string、文件所有者为 number，统一按 ID 字符串语义比较后原文件可读。

## 测试与检查

- 配置初始化/启动校验：4 项通过，包含随机秘密、不回显、0600、不覆盖、端口和 synchronize 拒绝。
- Setup：4 组、11 项通过，覆盖真实 SQLite HTTP、并发/重放拒绝、回滚后重试及可选子应用流程。属性测试包含多个故障注入样本。
- 正式变化 `public-build-runtime-install` 严格校验、文档引用、端口检查及差异检查通过。
- 新建本地 SQLite 全部迁移执行成功；容器启动继续调用同一已编译 TypeORM CLI 配置，没有手工 DDL 或另一套迁移路径。

## 范围与待交付

- 本次仅证明当前 ARM64/SQLite 默认组合；没有 MySQL、AMD64、公网 HTTPS 或第三方云认证验收。
- 当前 Admin 是现有 UI，T04 切换 Next；最终镜像与独立安装/恢复由 T12 再验。完整备份恢复仍归 T09。
- 实测私有图片经匿名 `/api/proxy/file` 返回 200。此访问策略缺口归 T05 公开/私有媒体实现，发布前必须修复；本轮不宣称媒体权限安全已通过。
- 基础服务启动成功不代表所有业务功能已经交付。可选业务服务未部署时的目录/菜单与失败提示由 T04 及相应管理页面收敛。
- MinIO 上游已归档且公开镜像不可用，源码构建与许可/维护风险在 T10 复核。本次没有使用本机旧镜像证明全新可安装。
