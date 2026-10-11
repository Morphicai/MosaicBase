# Mosaic Base 自部署指南

本指南对应当前CMS部署定义，目标版本为v0.1.0-alpha，尚未完成当前生产候选的全新安装验收。历史Docker构建/重建记录见[2026-10-09验收](../openspec/changes/archive/2026-10-09-public-build-t02-docker-install/verification.md)，其测试安装状态不能证明production空卷首次Setup。实际缺口见[执行计划](public-build/EXECUTION_PLAN.md#3-t02验证当前部署与首次安装)。

## 1. 默认组合与支持边界

[CMS Compose](../docker-compose.cms.yml)定义四个进程：Redis、Core(8084)、Portal(8086)、mosaic-admin(8090)。宿主机暴露8086/8090，Core在容器网络内；root [Dockerfile](../Dockerfile)提供core/portal/admin三个target。

- 数据库：SQLite，卷`sqlite-data`，`/data/sqlite/optimus.db`。
- 媒体：local文件系统，卷`media-data`，`/data/media`。
- 缓存：Redis，卷`redis-data`；日志卷`core-logs`。
- MySQL、MinIO/Aliyun、Better Auth和其他业务进程不是默认CMS必需容器；额外组合需单独配置与验收。
- 不因使用alpine基础镜像就声称所有CPU平台可运行；当前没有统一候选的资源下限或跨架构支持证据。发布说明只承诺实际实测组合。

## 2. 安装步骤草案

先使用独立目录和当前源码版本，配置文件不进入Git。生产必须为必需秘密生成独立值，并设置真实域名/origin；不能沿用开发固定值。

```sh
git clone <your-repo-url> mosaic-base
cd mosaic-base
cp .env.example .env
# 在本地配置界面/编辑器填写必需值及真实访问地址
docker compose -f docker-compose.cms.yml up -d --build
```

必需配置由Compose声明，包括REDIS_PASSWORD、JWT_SECRET、CRYPTO_SECRET和MOSAIC_PREVIEW_SECRET。Auth凭据/身份安全的完整配置规则仍按[环境指南](ENVIRONMENT.md)和[认证架构](AUTH_ARCHITECTURE.md)核对；不能把此短列表当作所有生产安全要求。

Core入口运行TypeORM版本迁移，`DB_SYNCHRONIZE=false`；Portal/Admin等待Core健康。当前健康脚本只匹配返回中是否含databaseStatus，生产验收仍须实际核对connected、Setup状态和受保护请求，不能仅凭容器healthy判断整个业务可用。

## 3. 首次Setup与登录

1. 打开Admin的`/setup`，填写站点名称、管理员账号、密码；姓名和邮箱为可选。
2. 成功后跳登录页，使用自设账号/密码和实际验证码登录。
3. 已安装实例拒绝再次初始化；不要为继续使用清空数据库或重跑Setup。

新安装系统标签为英文，站点默认en-US并启用zh-CN。Setup站点名称写入英文copy；中文名称/描述独立维护。中文欢迎文章和英文译文分别保存/发布。已有实例的自定义站点语言和内容保持原样。

## 4. 内容与媒体使用

在后台创建分类和文章，填写标题/正文、选择对应语言，上传真实图片并选作封面或正文插图。保存草稿后可授权预览；发布后访客通过`/{language}/blog/{slug}`访问。先只发布中文时英文应为404；两种译文均发布后各自可读。

已发布文章再次保存草稿不应改变访客看到的版本；授权预览显示当前草稿，发布后才更新公开内容。完整链路与权限、窄屏/键盘、缓存时限的当前生产验证仍需补齐，见[后台清单](public-build/ADMIN_FUNCTION_VERIFICATION.md)。

## 5. 持久化、停止与恢复边界

```sh
docker compose -f docker-compose.cms.yml logs --tail=100 core
docker compose -f docker-compose.cms.yml down
# 保留命名卷，随后启动；不要加 -v
docker compose -f docker-compose.cms.yml up -d
```

命名卷设计用于保留数据库与媒体。重建后是否保持原图字节、文章引用、认证配置和登录能力需要当前候选实测；历史重建成功不是所有后续版本的证明。

T09完整备份/跨实例恢复明确延期，本指南不把单独打包数据库卷描述为整站恢复方案。各类持久数据与密钥的恢复策略需专项演练。

## 6. 运行地址与配置

| 配置 | 用途 |
| --- | --- |
| MOSAIC_ADMIN_PUBLIC_URL | 浏览器实际访问后台的规范origin，写请求/安全Cookie依赖它 |
| NEXT_PUBLIC_PORTAL_URL | 后台授权预览打开的访客站地址 |
| SITE_PUBLIC_URL | 站点公开地址；部署后在站点配置中维护实际域名 |
| STORAGE_PROVIDER / STORAGE_DATA_DIR | 默认local存储与持久化媒体目录 |
| SQLITE_DATABASE_PATH | 当前SQLite持久化文件 |
| MOSAIC_PREVIEW_SECRET | Core与后台共同使用的预览签名秘密 |

云认证、反向代理HTTPS、回调地址、多机与额外存储按独立部署验收。合伙人、营销和订单业务暂不开放，不默认登记；保留源码待后续完善，不作为此安装过程的必填配置。

## 7. 发布前仍需完成的验证

当前production配置、空卷、真实Setup/验证码 → 内容/媒体发布 → 卷重建字节校验；构建上下文/镜像中无本机配置、运行数据或认证绕过；非root卷权限、健康语义、域名/HTTPS；公开资料让首次使用者独立完成一次API/SDK调用。本轮文档整理没有运行Docker或恢复服务。
