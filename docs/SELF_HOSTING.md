# Mosaic Base 自部署指南

本文描述从源码构建的默认CMS安装，不依赖已发布镜像。已验收的组合为Linux arm64、Node22、SQLite/local、可选RustFS多连接与数据库认证状态，Redis7.4.11为可选组合；范围与证据见[主需求状态表](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)。v0.1.0-alpha尚未发布，公网HTTPS及最终同版候选需另验。

Zeabur已停止服务,[Zeabur部署指南](ZEABUR.md)已冻结为历史资产;自托管多供应商方向(Coolify优先)见[迭代方向2026-10-21](public-build/ITERATION_DIRECTION_20261021.md),当前可用安装方式为本页Compose。

## 1. 默认组合与支持边界

[CMS Compose](../docker-compose.cms.yml)定义三个进程：Core(8084)、Portal(8086)、mosaic-admin(8090)，默认无Redis。宿主机默认只绑定loopback的8084/8086/8090，Core供本机探针与同机消费者直连；root [Dockerfile](../Dockerfile)提供core/portal/admin及可选notes/cache target；cache基于Redis7.4.11，构建时更新Alpine包并使用上游redis用户，不改变Redis原许可。

- 数据库：SQLite，卷`sqlite-data`，`/data/sqlite/optimus.db`。
- 媒体：local文件系统，卷`media-data`，`/data/media`。
- 普通缓存：memory；认证状态：database，保存在SQLite中。日志卷`core-logs`；可选Redis见[缓存与认证状态](CACHE.md)。
- 专用服务身份：Core只向消费者各自的只读卷写入自身派生密钥；`site-identity`不包含主密钥或Notes身份。服务目录不保存秘密。
- MySQL、RustFS/云对象存储、Better Auth和其他业务进程不是默认CMS必需容器；可选存储的变量、Compose及验收边界见[文件存储](STORAGE.md)。
- 不因使用alpine基础镜像就声称所有CPU平台可运行；当前没有统一候选的资源下限或跨架构支持证据。发布说明只承诺实际实测组合。

## 2. 安装步骤

需要Git、Docker Engine与Compose v2，并有仓库访问权限。当前尚未公开仓库或发布预构建镜像；以下路径从源码构建。使用独立目录，记录所用提交；生产必须为必需秘密生成独立值，并设置真实域名/origin。

```sh
git clone https://github.com/Morphicai/morphixai-cms.git mosaic-base
cd mosaic-base
cp .env.cms.example .env
# 在本地配置界面/编辑器填写必需值及真实访问地址
docker compose -f docker-compose.cms.yml up -d --build
docker compose -f docker-compose.cms.yml ps
```

必需配置见[专用生产模板](../.env.cms.example)：JWT_SECRET、CLIENT_USER_JWT_SECRET、CRYPTO_SECRET、SERVICE_TOKEN_SECRET、OPTIMUS_INTERNAL_CALL_SECRET、AUTH_SECRET_ENCRYPTION_KEY、AUTH_IDENTIFIER_LOOKUP_KEY和MOSAIC_PREVIEW_SECRET。每项使用独立随机秘密；后两个AUTH key必须为32随机字节的Base64编码，重启/重建保持原值。不要把已填写文件提交到Git或把值输出给Agent。运行过程可通过`mx-env run --no-global -f .env -- docker compose -f docker-compose.cms.yml up -d --build`注入；不要运行会展开秘密的`docker compose config`。完整规则见[环境指南](ENVIRONMENT.md)和[认证架构](AUTH_ARCHITECTURE.md)。

Core入口建立默认站点的初始MF/应用配置，应用不存在时创建，已保存的模块选择、启停与服务配置保持。Node产物由Core私网的`/_mosaic/mf/node/{producer}/`提供；browser产物由Portal的`/mf/{producer}/`提供，不增加制品服务。设置`MOSAIC_DEFAULT_COMPOSITION=false`可自行管理组合；自定义appId/owner需明确登记并提供对应专属身份。

Core入口在监听前运行TypeORM版本迁移，`DB_SYNCHRONIZE=false`；Portal/Admin等待Core健康。Core健康实际校验数据库connected与API状态，首次未安装仍可健康；前端健康只表示页面服务进程可响应，业务与权限需单独验收。Core探测使用容器内地址；Portal 使用仅返回公开前缀的内部 Zone 目录，仍按现有 OPTIMUS_INTERNAL_CALL_SECRET 协议读取；所选 Node MF 配置由自身服务身份、显式 shell-config:read 和应用 owner 校验，不向 Portal 分发平台主密钥。默认固定production，关闭TEST_MODE和延期备份。Portal与Admin在Setup前可报告存活；站点首次成功读取后持有当前配置，Setup前失败不永久缓存为不可恢复状态。

### 统一启停与验证工具（一键脚本）

不需要逐个服务手动启动：仓库自带 [deploy](../deploy/README.md) 通用工具
（`stack.sh` 构建/起停/健康等待、`sync.sh` 向另一台主机增量同步、
`probe.mjs` 自动化验证探针），适用于任何装有 Docker 的主机。首次运行自动生成
`.env`（600 权限、密钥不回显），更新代码靠 Docker 层缓存增量构建。常驻 Agent
（如 Air 上的 Hermes）可按该目录 README 自行操作并跑探针判定闭环。脚本首次生成的
`.env` 覆盖全部 8 项必需秘密（独立随机值），开发与体验即开即用；生产仍须以受管
秘密替换真实值并配置真实域名/origin。

## 3. 首次Setup与登录

1. 打开Admin的`/setup`，填写站点名称、管理员账号、密码；姓名和邮箱为可选。
2. 成功后跳登录页，使用自设账号/密码登录；连续失败后按提示完成自动计算验证，无需识图。
3. 已安装实例拒绝再次初始化；不要为继续使用清空数据库或重跑Setup。

登录保护的阈值、HTTP/API 与 CLI 用法见[管理员登录](ADMIN_LOGIN.md)。无需新增验证码服务、Redis 或密钥；公网必须使用 HTTPS。

新安装系统标签为英文，站点默认en-US并启用zh-CN。Setup站点名称写入英文copy；中文名称/描述独立维护。中文欢迎文章和英文译文分别保存/发布。已有实例的自定义站点语言和内容保持原样。

管理员会话状态默认持久化到当前数据库，无需 Redis。每次登录独立建会话，当前/全部退出会在服务器撤销；临时口令只允许限时首次改密，具体端点和恢复命令见[管理员会话指南](ADMIN_LOGIN.md)。升级后旧的无 sid 管理 JWT 无效，重新登录即可；不清理业务数据。保留数据库卷和原部署密钥，才能在重建后继续验证仍有效的会话。

## 4. 内容与媒体使用

在后台创建分类和文章，填写标题/正文、选择对应语言，上传真实图片并选作封面或正文插图。保存草稿后可授权预览；发布后访客通过`/{language}/blog/{slug}`访问。先只发布中文时英文应为404；两种译文均发布后各自可读。

已发布文章再次保存草稿不应改变访客看到的版本；授权预览显示当前草稿，发布后才更新公开内容。模块验收与本地生产容器主链已有证据，整版候选的统一交互/公网验证继续，见[后台清单](public-build/ADMIN_FUNCTION_VERIFICATION.md)。

## 可选 Notes 用户业务

默认CMS不运行额外业务服务。需要体验独立用户应用时叠加[Notes编排](../docker-compose.notes.yml)：

```sh
docker compose -f docker-compose.cms.yml -f docker-compose.notes.yml up -d --build
```

Notes只在容器内监听8186，无额外公网端口/域名。Core初次登记Zone、嵌入管理及`notes.personal`双端MF；Notes用自己的`notes-data`卷保存私有记录，`notes-identity`只读卷仅包含本服务派生身份。后台发布C端认证来源后，通过Portal的`/notes`进入公开列表，`/notes/mine`管理自己的笔记；管理入口为后台`/embed/mosaic-notes-admin`。后端独立验证用户归属，私有笔记与管理发布记录分离。

保持同一Compose文件组合执行后续启动/重建命令，详见[Notes说明](../examples/mosaic-notes/README.md)。移除可选服务不会删除业务卷；停用仍通过后台服务治理执行。

## 可选 飞书身份源（管理员 SSO 与邀请激活）

管理后台支持以飞书企业自建应用作为身份源：超管按邮箱发出邀请，受邀人经飞书授权完成账号激活与后续 SSO 登录。接入步骤（建应用、权限、重定向白名单、通讯录邮箱前提与可信来源登记）见[管理员登录](ADMIN_LOGIN.md#飞书身份源接入企业自建应用)；生产部署的重定向白名单须使用 Core 的公开 HTTPS 地址。

## 5. 持久化、停止与恢复边界

```sh
docker compose -f docker-compose.cms.yml logs --tail=100 core
docker compose -f docker-compose.cms.yml down
# 保留命名卷，随后启动；不要加 -v
docker compose -f docker-compose.cms.yml up -d
```

命名卷设计用于保留数据库与媒体。当前容器验收已实际保留卷重建并核对原图SHA256、发布/草稿隔离、认证/词条/站点及管理员和客户端身份；未来版本仍需以自己的候选复验。

T09完整备份/跨实例恢复明确延期，本指南不把单独打包数据库卷描述为整站恢复方案。各类持久数据与密钥的恢复策略需专项演练。

## 6. 运行地址与配置

直接Compose部署的公网HTTPS由反向代理提供，默认编排中的应用端口按下表连接；Compose本身未提供80/443监听或TLS证书管理。

| 服务 | 容器内部端口 | 同机反向代理的上游地址 | 公网访问示例 |
| --- | --- | --- | --- |
| Portal | 8086 | http://127.0.0.1:8086 | https://site.example.com |
| Admin | 8090 | http://127.0.0.1:8090 | https://admin.example.com |
| Core | 8084 | http://127.0.0.1:8084 | 无需公网域名（反向代理不暴露） |

公网通常只需开放HTTPS的443端口；80按反向代理的HTTP跳转和证书验证方式启用。8084/8086/8090默认仅绑定宿主机loopback；Core不需要公网域名，反向代理只代理Portal与Admin。若反向代理本身也在容器内，应加入相同Compose网络，分别使用`http://portal:8086`和`http://admin:8090`作为上游。

将自己的两个域名解析到服务器，并在`.env`中设置以下非秘密地址（以下为示例，其他必需秘密仍按生产模板填写）：

```dotenv
SITE_PUBLIC_URL=https://site.example.com
SITE_DOMAIN=https://admin.example.com
MOSAIC_ADMIN_PUBLIC_URL=https://admin.example.com
MOSAIC_PORTAL_PUBLIC_URL=https://site.example.com
MOSAIC_AUTH_PUBLIC_ORIGIN=https://site.example.com
```

Compose将`MOSAIC_AUTH_PUBLIC_ORIGIN`传给Core的`AUTH_PUBLIC_ORIGIN`；Zeabur直接填写`AUTH_PUBLIC_ORIGIN`，具体见[托管部署变量](ZEABUR.md#3-按服务填写variables)。浏览器API、公开图片和外部SDK通过`https://site.example.com/api`访问，无需第三个API域名。首次安装入口为`https://admin.example.com/setup`。

| 配置 | 用途 |
| --- | --- |
| MOSAIC_ADMIN_PUBLIC_URL | 浏览器实际访问后台的规范origin，写请求/安全Cookie依赖它 |
| MOSAIC_PORTAL_PUBLIC_URL | 后台按运行时配置生成授权预览链接，无需因地址变化重建镜像 |
| SITE_PUBLIC_URL | 站点公开地址；部署后在站点配置中维护实际域名 |
| SITE_DOMAIN | Core使用的后台公开origin，与MOSAIC_ADMIN_PUBLIC_URL一致 |
| MOSAIC_AUTH_PUBLIC_ORIGIN | Compose输入变量，传给Core的AUTH_PUBLIC_ORIGIN，使用Portal公开origin |
| STORAGE_PROVIDER / STORAGE_DATA_DIR | 空实例引导provider（默认local）与持久化媒体目录；已有策略不被环境覆盖 |
| MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY | 远程托管连接必需，独立稳定32随机字节Base64；纯local无需此值 |
| MOSAIC_STORAGE_ALLOWED_ENDPOINTS / MOSAIC_STORAGE_LOCAL_ROOTS | 自定义endpoint精确允许列表及本地rootId到绝对持久目录映射；修改需重启，见[存储指南](STORAGE.md) |
| SQLITE_DATABASE_PATH | 当前SQLite持久化文件 |
| CACHE_PROVIDER / AUTH_STATE_PROVIDER | 默认memory / database；独立选择Redis见[配置说明](CACHE.md) |
| MOSAIC_PREVIEW_SECRET | Core与后台共同使用的预览签名秘密 |

MOSAIC_BIND_HOST、MOSAIC_CORE_PORT、MOSAIC_PORTAL_PORT和MOSAIC_ADMIN_PORT控制宿主绑定地址与端口。默认loopback适合本机体验或同机反向代理；本机认证体验使用模板中的localhost入口，生产C端会话保持Secure Cookie，正式域名使用HTTPS，不把HTTP IP下的Cookie行为作为认证支持承诺。公网使用HTTPS时同时设置两个PUBLIC_URL、SITE_PUBLIC_URL和MOSAIC_AUTH_PUBLIC_ORIGIN，并在站点/认证项目维护真实地址。默认MF的browser地址在首次登记时由SITE_PUBLIC_URL确定；后续换域名要在后台MF列表更新相应公开entry并重启Portal/Notes，部署默认值不会覆盖已有选择。

云认证、反向代理HTTPS、回调地址、多机与额外存储按独立部署验收。合伙人、营销和订单业务暂不开放，不默认登记；保留源码待后续完善，不作为此安装过程的必填配置。

## 7. 发布前仍需完成的验证

同一最终候选的完整场景、公网域名/HTTPS与公开资料、源码/历史/生产依赖审查及发布资产对应关系仍须完成。当前本机容器主链通过不等于整版已公开发布；完整跨实例备份恢复继续延期。
