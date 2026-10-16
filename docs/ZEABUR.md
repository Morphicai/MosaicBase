# 在Zeabur部署Mosaic Base

这是一套从Git仓库部署的文件与操作指南。Zeabur负责构建、服务运行、私网连接、域名和HTTPS；不需要自行安装Caddy/Nginx。本文参考官方文档于2026-10-16核对，仓库内检查和云端实际验收分别记录，不能把准备好Dockerfile当作公网已上线。

## 1. 项目与服务

默认在同一个Zeabur项目、同一个环境中创建四个服务。三个应用都关联本仓库、同一分支/候选提交，构建根目录保持仓库根，不能设为packages下的应用目录。采用RustFS时增加一个独立对象服务；采用R2、Supabase、AWS S3或TOS时配置Core连接云端私有桶，详见[文件存储](STORAGE.md)。

| 服务名 | 来源与Dockerfile | 服务端口 | 公网域名 | 持久卷 |
| --- | --- | --- | --- | --- |
| redis | Zeabur的Redis数据库模板 | 按模板显示，通常6379/TCP | 不绑定 | 检查模板已为Redis数据目录挂卷 |
| core | 本仓库，Dockerfile.core | 8084 | 不绑定 | **首次启动前挂载/data** |
| portal | 本仓库，Dockerfile.portal | 8086 | C端域名 | 无 |
| admin | 本仓库，Dockerfile.admin | 8090 | 后台域名 | 无 |

```mermaid
flowchart LR
    Visitor[访客] -->|HTTPS| Portal[Portal]
    Operator[管理员] -->|HTTPS| Admin[Admin]
    Portal -->|私网 API| Core[Core]
    Admin -->|私网 API| Core
    Core --> Redis[Redis]
    Core --> Data[("/data：SQLite 与媒体")]
```

Zeabur可以按服务名选择Dockerfile，也支持显式指定路径。本指南在每个服务的Variables中设置`ZBPACK_DOCKERFILE_PATH=Dockerfile.core`等完整相对路径，避免自动选错。`ZBPACK_DOCKERFILE_NAME`只接受后缀，不能在其中填完整文件名。[官方Dockerfile说明](https://zeabur.com/docs/en-US/deploy/methods/dockerfile)

不要将三个应用都关联默认根Dockerfile后直接部署：该文件不带target时默认产出Admin，并不会同时启动三个应用。Zeabur目前不直接执行Compose，本仓库的[CMS Compose](../docker-compose.cms.yml)继续用于直接Docker安装，不在Zeabur上传执行。

## 2. 先确定地址

1. 部署Redis，查看实际版本、私网hostname、端口、密码与卷。默认生产基线是Redis7.4.11；使用其它版本需核对实际运行，不因平台有模板就扩大支持矩阵。
2. 创建三个Git服务，关联仓库；先配置对应Dockerfile路径，再部署。若初次自动部署因缺变量失败，补齐后Redeploy，不取消校验或启用测试绕过。
3. 在Networking → Private读取Core、Portal和Admin的真实hostname。可显示类似core.zeabur.internal，但**不能根据服务显示名推导**；改显示名也不保证hostname变化。[官方私网说明](https://zeabur.com/docs/en-US/deploy/networking/private-networking)
4. 给Portal和Admin各绑定一个域名，可先用控制台生成的zeabur.app域名，也可使用自己的域名。两者使用HTTPS，Core和Redis不生成公网入口。[公网与域名](https://zeabur.com/docs/en-US/deploy/networking/public-networking)

以下仅用示例域名说明地址归属：

| 地址 | 用途 |
| --- | --- |
| https://site.example.com | Portal首页、博客、文档、用户登录 |
| https://site.example.com/api | 浏览器/外部公开SDK入口，由Portal转发至私网Core |
| https://admin.example.com | 后台页面和自身BFF，不代替C端公开SDK入口 |
| http://实际Core私网hostname:8084/api | 仅供Admin/Portal的服务端与平台内部使用 |

## 3. 按服务填写Variables

三个不含秘密值的模板可逐项照填到面板；不要提交填写后的副本，也不要将真实值放进Issue、截图或日志。平台变量引用使用`${VARIABLE}`，已由其它服务暴露的变量以面板实际名称为准。[变量及引用规则](https://zeabur.com/docs/en-US/deploy/config/environment-variables)

- Core：[core.env.example](../deploy/zeabur/core.env.example)。
- Portal：[portal.env.example](../deploy/zeabur/portal.env.example)。
- Admin：[admin.env.example](../deploy/zeabur/admin.env.example)。

模板中的尖括号必须替换成实际hostname/域名，空秘密必须在面板生成/填写；不能原样粘贴后视为配置完成。不要把必需秘密放进Dockerfile的ARG或构建命令。

Core模板默认local。选择对象存储时，将[S3变量模板](../deploy/storage/s3.env.example)合并到Core环境，按供应商填写endpoint/region/私有桶。自部署RustFS另按[RustFS变量模板](../deploy/storage/rustfs.env.example)选择Dockerfile.rustfs、挂自己的/data卷，先等健康后再启动Core；不要把该卷与Core的SQLite卷共用。云端真实连接验收按用户决定留待后续，代码/配置检查不代替实际云请求。

### Core

| 配置组 | 填写方式 |
| --- | --- |
| 数据库/媒体 | DATABASE_PROVIDER=sqlite、SQLITE_DATABASE_PATH=/data/sqlite/optimus.db、STORAGE_PROVIDER=local、STORAGE_DATA_DIR=/data/media；保持默认路径 |
| Redis | CACHE_PROVIDER=redis，REDIS_HOST/PORT/PASSWORD映射到实际Redis模板连接信息，REDIS_DB=1。不要用localhost，也不要用Core的PORT作为Redis端口 |
| Core自身API | OPTIMUS_API_BASE_URL和OPTIMUS_API_URL填http://实际Core私网hostname:8084/api；GATEWAY_PUBLIC_ORIGIN填相同地址但不带/api |
| 服务探测 | MOSAIC_ADMIN_BASE_URL填http://实际Admin私网hostname:8090；OPTIMUS_NEXT_BASE_URL填http://实际Portal私网hostname:8086 |
| 公开站点与认证 | SITE_PUBLIC_URL和AUTH_PUBLIC_ORIGIN填Portal的HTTPS origin；SITE_DOMAIN填Admin的HTTPS origin；均不带路径/尾部/api |
| 运行模式 | NODE_ENV=production、PORT=8084、DB_SYNCHRONIZE=false、TEST_MODE=false、BYPASS_CAPTCHA=false、BACKUP_ENABLED=false |

Zeabur直接启动容器，不执行Compose的变量映射；因此这里填写实际消费key `AUTH_PUBLIC_ORIGIN`，不能只填Compose输入用的MOSAIC_AUTH_PUBLIC_ORIGIN。同理，MOSAIC_BIND_HOST和MOSAIC_PORTAL_PORT不是Zeabur的绑定设置。平台监听使用PORT，Core入口将其传给APP_PORT并绑定0.0.0.0。

签名/加密秘密各自使用独立随机值：JWT_SECRET、CLIENT_USER_JWT_SECRET、CRYPTO_SECRET、SERVICE_TOKEN_SECRET、OPTIMUS_INTERNAL_CALL_SECRET、MOSAIC_PREVIEW_SECRET至少32字符。AUTH_SECRET_ENCRYPTION_KEY和AUTH_IDENTIFIER_LOOKUP_KEY分别为32随机字节的标准Base64。Redis密码使用该实例实际配置。所有秘密跨Redeploy/Restart保持稳定，不能每次启动重新生成。

### Portal与Admin

| 服务 | API地址 | 公开地址与共享秘密 |
| --- | --- | --- |
| Portal | OPTIMUS_API_URL=http://实际Core私网hostname:8084/api | PORT=8086；OPTIMUS_INTERNAL_CALL_SECRET与Core相同；MOSAIC_PREVIEW_SECRET与Core相同 |
| Admin | MOSAIC_API_URL=http://实际Core私网hostname:8084/api | PORT=8090；MOSAIC_ADMIN_PUBLIC_URL=后台HTTPS origin；MOSAIC_PORTAL_PUBLIC_URL=C端HTTPS origin；MOSAIC_PREVIEW_SECRET与Core相同 |

两处共享关系必须保持：内部目录秘密只在Core/Portal共享，预览秘密在Core/Portal/Admin共享。不要将主签名密钥复制到无需要的服务或NEXT_PUBLIC变量。新增应用自己的认证realm使用当前SDK契约；默认Portal使用default-client，本步骤不新增云供应商或翻译Agent。

## 4. 持久卷、权限与健康

**先给Core挂载/data，再进行Setup或上传。** 该卷内保存SQLite与媒体；不能挂到/app、/app/node_modules或应用构建目录。Portal/Admin通过API访问文件，不需要共享Core的卷。Redis使用模板自己的卷，不能与Core共用。[Zeabur卷说明](https://zeabur.com/docs/en-US/operations/data/volumes)

Core托管入口仅为/data/sqlite和/data/media准备目录权限，然后切换node用户运行主进程；不会递归改写文件或重置已有数据。日志仍写镜像内/app/logs及标准输出，持久日志不是/data卷的恢复承诺。现有数据若来自其它UID/实例，应走明确的数据迁移流程，不以递归改权限或重新Setup代替。

Zeabur默认检查TCP监听。可在Settings的Health Check中设置Core的/api/setup/status、Portal和Admin的/api/health。Core安装前也应可探测；查看响应中的数据库状态及迁移日志，不能只看到HTTP200就认定全部业务正常。平台不会执行Compose的depends_on，因此先等Redis可用，再启动Core，最后启动Portal/Admin。[官方健康检查](https://zeabur.com/docs/en-US/operations/monitoring/health-checks)

默认SQLite/local组合只运行一个Core实例。挂卷服务采用Recreate，会有重启中断，不宣称零停机或水平扩容。保留卷重启不是完整跨实例备份恢复；T09仍延期。

## 5. 首次安装与访问

1. Redis和Core就绪后启动Portal/Admin，确认三个应用的健康及Core日志无迁移/连接失败。
2. 在后台域名打开/setup，创建自己的站点与管理员，再用真实验证码登录；没有固定默认账号。
3. 在站点配置核对公开域名、品牌、SEO与语言。已安装实例的站点配置不会因环境变量变化自动覆盖，需要在后台更新。
4. 上传一张真实图片、创建文章、保存草稿并打开预览；预览应指向Portal域名，匿名不能读取未发布草稿/私有图片。
5. 发布后通过Portal的语言路径打开文章，并验证公开图片可读；文档在/docs?locale=zh-CN或/docs?locale=en-US。
6. 若使用C端登录，先在后台配置并发布对应认证来源/项目；外部OAuth供应商的回调应登记到Portal域名/api/auth/callback，再验真实登录、刷新和退出。
7. 保持卷与秘密，Redeploy/Restart Core后检查管理员、文章、词条和原图仍在，并确认再次Setup被拒绝。

本机体验库的账号、文章发布状态和上传图片不随Git上传。新部署为自己的站点；Mosaic博客源稿是可选运营资料，不由Setup导入。公开产品演示不外发运营管理员账号。

## 6. 常见问题

| 症状 | 检查 |
| --- | --- |
| 三个服务都是后台或日志没有Docker构建 | 检查各自ZBPACK_DOCKERFILE_PATH、仓库根目录和服务来源，移除冲突的ZBPACK_IGNORE_DOCKERFILE；不要把完整文件名填进NAME变量 |
| 卡在Deploying/502 | PORT与Networking显示端口一致，监听0.0.0.0；检查Redis、Core迁移及先后启动情况 |
| 后台写操作403 | MOSAIC_ADMIN_PUBLIC_URL必须与浏览器HTTPS origin完全一致，不含额外路径 |
| 图片/数据库重启后消失 | Core的/data是否在首次写入前挂载；不要先删卷再重启 |
| EACCES | 确认使用Dockerfile.core的入口；仅挂载/data；现有文件权限问题需明确迁移处理，不取消非root应用身份 |
| 预览指向localhost或验证失败 | Admin的MOSAIC_PORTAL_PUBLIC_URL和三个服务的预览共享秘密是否一致 |
| C端登录后仍未登录 | HTTPS、来源/项目发布、回调、浏览器Cookie与认证origin；不能通过关闭Secure Cookie修复HTTP IP体验 |
| 改名后内部请求失败 | 使用Networking实际hostname；不要把服务显示名当DNS或把私网地址放到浏览器SDK |

## 7. 维护与验收边界

三个Dockerfile从根[Dockerfile](../Dockerfile)派生，修改构建定义后运行：

```sh
node scripts/zeabur-dockerfiles.mjs --write
node scripts/zeabur-dockerfiles.mjs
node --test scripts/zeabur-deployment.test.mjs
pnpm check:docs
```

本地构建可使用`docker build -f Dockerfile.core -t mosaic-base-core:local .`，另两个入口同理。完整构建仍复用当前三应用builder；首版未为重复云构建成本另拆构建闭包。CPU支持以实际构建/运行平台为准，不能将本机arm64结果扩称Zeabur所有服务器架构已验。

**文件就绪与平台验收分开**：仓库内检查证明构建入口、变量校验和适用容器行为；Zeabur实际仓库关联、构建、卷、域名/TLS、登录回调、发布与重启仍需在目标项目执行。整体状态见[主需求§9](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)，最终发布按[发布指南](RELEASING.md)。
