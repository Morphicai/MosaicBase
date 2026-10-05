# Docker 自部署（v1 交付，已废弃）

> **状态：已被替代，仅作历史记录。** 本文基于 `docker-compose.cms.yml`——
> 该文件与整个 `docker/` 目录**不在当前基线**，Docker 部署方案需重做。
>
> 仍然有效的需求是 [PB-09、PB-10](../../PUBLIC_BUILD_REQUIREMENTS.md) 与
> [T02 需求说明](../../public-build/tasks/02-runtime-install.md)；
> 交付物缺失范围见 [现状总览](../../public-build/CURRENT_STATE.md) §4.2。
> 自 `docs/public-build/` 移入；旧路径不再保留：SELF_HOSTING.md`。

当前默认 CMS 组合为 SQLite、Redis、MinIO、API、Portal、Next Admin 和 Better Auth。结构更新由各服务 TypeORM 迁移维护，关闭自动 synchronize。此指南随实现更新，安装验收见 T02、新后台见 T04，最终发布由 T12 复验。

MinIO 公共容器镜像拉取在本轮失败，默认按 [官方安全发布](https://github.com/minio/minio/releases/tag/RELEASE.2025-10-15T17-29-55Z) 的固定源码版本构建。首次构建需要下载 Go 工具链与模块；镜像保留该组件的许可。上游归档后的维护风险会在开源复核中继续评估。

## 本地安装

需要 Docker Compose v2、Node 22 和 pnpm 9。建议先从源码构建，版本化远端镜像由发布任务提供。

```sh
pnpm setup:docker
pnpm docker:cms
pnpm docker:cms:status
```

初始化命令创建 `.env.docker.local`，权限为 0600，生成实例独有的随机秘密，遇到已有文件拒绝覆盖。值不进入控制台或仓库。命令使用 `mx-env` 注入配置及脱敏输出；未安装时运行 `npm install -g morphix-env`。

默认入口为后台 `http://localhost:8080`、网站 `http://localhost:8086`、认证供应商 `http://localhost:8106`。首次进入后台执行 Setup，自己创建管理员；没有默认公共账号/密码。供应商的 `/internal/*` 不向公网代理。

若默认端口已有开发服务，初始化时指定：

```sh
pnpm setup:docker --admin-port 18080 --site-port 18086 --auth-port 18106
```

配置不存在或缺必要秘密时拒绝启动。启动入口会检查签名/加密配置名称；不要使用开发验证码直通或共享固定秘密。

## 状态、日志与停止

```sh
pnpm docker:cms:status
mx-env run --no-global -f .env.docker.local -- docker compose -f docker-compose.cms.yml logs --tail 80 api
pnpm docker:cms:stop
```

普通停止保留数据卷。不要执行 `down --volumes` 作为正常停止，它会删除持久化数据。修改运行配置后重建容器，镜像内不存 `.env` 或本机数据库。

Core SQLite、Better Auth SQLite、媒体和 Redis 使用各自的 Compose 卷。完整备份恢复指南由 T09 提供，单独复制 Core SQLite 不等于整个站点已备份。

## 域名与 HTTPS

公网部署在现有 HTTPS 入口反向代理后台、网站和认证供应商，分别维护 `ADMIN_PUBLIC_URL`、`SITE_PUBLIC_URL`、`BETTER_AUTH_PUBLIC_URL`。对应 Host 和协议应保留，域名不要写成容器内地址；普通 API 仍由 Gateway 承载。

密钥/配置通过本机编辑器 `mx-env edit` 或既有受保护配置工具维护。调整公网入口后，同步供应商应用的回调白名单；Broker 回调为 `${ADMIN_PUBLIC_URL}/api/auth/callback`。是否实际接入某个社交供应商由后台适配器说明，不要求管理 OAuth。

默认 Compose 只发布代理入口。Redis、MinIO、API 和各应用的监听端口不直接绑定公网；认证供应商的浏览器授权入口经代理提供，管理接口在内部网络访问。

正式服务器还需按其网络与域名验证 TLS、Cookie、回调、备份和资源要求；本地安装结果不自动等于公网部署已经完成。

## 验收范围

当前已验证 Linux ARM64/SQLite 的干净构建、Setup、真实验证码登录、记录/图片写入和保留卷重建；详见 [T02 记录](../public-build/T02_RUNTIME_ACCEPTANCE.md)。MySQL、AMD64 与公网 HTTPS 尚未在本轮验证。

独立本地验收使用 `scripts/public-build-runtime-e2e.mjs`，经 mx-env 注入部署配置及 `CMS_TEST_ADMIN_ACCOUNT` / `CMS_TEST_ADMIN_PASSWORD`。它只对 loopback 测试实例执行，首次运行拒绝已安装实例；显式 `CMS_RESUME_ACCEPTANCE=true` 可继续自己的未完成验收，`CMS_VERIFY_RESTART=true` 验证保留卷重建后的状态。验证码必须使用真实挑战，没有生产绕过开关。

当前镜像是发布过程中间结果：私有文件匿名代理的访问控制仍待 T05 修复，完整备份恢复待 T09。因此当前安装验证不能作为已可公网发布的声明。
