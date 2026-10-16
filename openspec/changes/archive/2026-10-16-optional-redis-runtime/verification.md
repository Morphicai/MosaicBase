# 默认无Redis与可选Redis验收

日期：2026-10-16。源码基准：`22e66668838ebf4dfee23d4229006152eb8e5347`及本变更。默认单Core使用memory普通缓存和database认证状态；Redis显式可选。没有读取、清理或复用体验站数据库、媒体和会话。

## 实现与迁移

新增独立op_auth_state表和版本迁移，不改既有账号、会话、内容或媒体结构。状态键使用命名空间/业务键的SHA256，payload只保存在后端；revision条件写入保证消费和计数的并发语义。读取检查到期时间，按expiry索引每分钟分批清理，保留所有未到期记录。

CACHE_PROVIDER默认memory；AUTH_STATE_PROVIDER独立默认database，可选redis。未知认证provider失败，认证后端故障不回退。Redis认证启用严格错误处理，去掉上游异常中的命令参数，自增与首次TTL通过同一个原子脚本执行。普通Redis缓存保留原有未命中降级契约。

数据库升级/回滚测试验证既有管理员记录不变；新表的重复up可执行，down仅删除认证状态表。MySQL8和PostgreSQL16在独立容器中实际执行本表迁移，schema:log与本表实体一致，不代表全库MySQL漂移或PostgreSQL应用运行已经解决。

## 自动化与真实后端

| 检查 | 结果与范围 |
| --- | --- |
| Core定向Jest | 8个suite、54例通过：数据库状态/迁移/就绪判断及Setup、会话、状态接口、普通缓存回归，含数据库日志及Sentry脱敏 |
| SQLite多连接 | 32路条件创建和消费各一个成功者，64次并发递增准确且不延长原窗口；TTL、清理、1001条有效状态不被淘汰、关闭全部连接后状态保留及缺表故障通过 |
| Redis包测试 | 18例通过，包含共享缓存契约、严格错误拒绝、错误中不含合成私密payload及原子操作 |
| 真实后端专项 | MySQL8、PostgreSQL16、Redis7.4.11共11组检查通过：迁移/新表元数据、条件创建/消费、65次准确计数、固定TTL、命名空间隔离、到期、数据库连接重建和故障拒绝；显式Redis工厂实际使用DB0 |
| 托管配置 | Zeabur10例通过，默认没有Redis变量也合法；三种显式Redis选择校验必需连接字段；非法provider拒绝 |
| Compose | 默认、加Redis、加RustFS、两种叠加共四组合配置通过；实际服务分别为3、4、4、5个。开发Redis profile默认关闭，显式启用后才加入服务 |
| 镜像准备工具 | 默认生成core/portal/admin三个target；with-redis额外生成cache；实际创建隔离构建context并核对新状态实现存在，检查后清理 |

后端容器使用临时随机凭据和独立数据；专项结束后复核没有本次数据库/Redis容器残留，没有修改其它项目服务。

## 数据库日志脱敏复核

新增合成payload测试先在原日志器上失败，确认调试参数、错误对象、慢查询及Sentry context都会包含状态内容。修复放在共享数据库日志入口，只针对op_auth_state：不记录SQL/参数/原始异常，正常原子创建的唯一键冲突不当作故障上报，其余错误记录固定描述。修复后用例通过；最终镜像增加独立日志探针并复验两种生产模式。

## 最终镜像

本机OrbStack的Linux arm64环境，通过三个Zeabur Dockerfile构建最终镜像，退出0；冻结依赖使用Node22.23.3和pnpm9.15.4。首次构建因补充Redis错误脱敏而主动停止；随后补齐数据库日志脱敏后重新构建并复验，仅以下最终构建用于验收。镜像未发布。

| 本地测试镜像 | ID |
| --- | --- |
| mosaic-no-redis-4ae8efc0-core:local | sha256:bb2ac76ffe51b7a4af0a9a81f694881569720a29c6dcb5a8619e0b31d1b7917e |
| mosaic-no-redis-4ae8efc0-portal:local | sha256:e09cd1106f41eaa222addd2f6782a0059dae4528bcf97553cc46bc658179589a |
| mosaic-no-redis-4ae8efc0-admin:local | sha256:354786fbf013fb5c2f52dbdb8538300d0aad14a5765d4eacb2bb02c6edb487c5 |

镜像构建后仅补充验收工具、CI、指南和开发/旧编排配置，不改已验应用运行逻辑。三个应用在实际PID1上均为UID1000；每个镜像的托管校验器SHA256与源码一致，缺少必要配置时退出1。

## 两种完整生产链路

默认database模式只启动Core、Portal、Admin，容器环境没有REDIS_*字段，网络里没有Redis服务。另起独立四服务组合，显式CACHE_PROVIDER=redis、AUTH_STATE_PROVIDER=redis、REDIS_DB=0；两种模式分别完成18组检查，均通过：

1. 新的root所有空/data卷，真实SQLite全量迁移、健康与自定义PORT，三个应用PID1降权。
2. Admin经私网Core渲染Setup、创建独立站点和管理员；Portal消费站点及文档。
3. 用合成私密值调用实际镜像的数据库调试/错误/慢查询日志入口，输出不包含该值；正常生成实际验证码，观察当次验证码后登录，没有测试模式或验证码绕过；后台个人资料及认证readiness符合所选后端。
4. 真实PNG公开/私有上传、JPEG缩略图、公开原图SHA256、私有原图/缩略图匿名拒绝、拥有者读取正确字节。
5. 创建分类和带图片文章、实际发布与Portal SSR；被引用图片删除409，未引用私有文件可删除。
6. 在本次站点通过后台启用内置用户名密码来源及绑定；实际Auth SDK执行注册、会话读取、刷新、退出和再次登录。
7. 在所选后端写入专属探针：未到期状态、已消费票据与限流计数；开始一个真实SDK登录事务后删除并重建Core，保留卷与原秘密。
8. 重建后管理员、站点、媒体字节和客户端会话保留；状态探针及计数相同，已消费票据不可复用；原SDK事务可完成，重复完成被拒绝，再次Setup409。

默认模式清理三个容器、一个命名卷及网络；Redis模式清理四个容器、命名卷及网络，Redis数据使用本次tmpfs；所有清理状态为0。Redis进程未在该平台链路中重建，不将Core重建结果扩大为Redis崩溃恢复证明。

## 文档、交付与限制

当前入口为[缓存与认证状态](../../../../docs/CACHE.md)、[自部署](../../../../docs/SELF_HOSTING.md)和[Zeabur](../../../../docs/ZEABUR.md)。默认三服务、可选编排、环境模板、后台就绪显示和C端双语文档已同步；SDK调用形式保持现有契约。普通缓存和认证状态不再隐式共用provider，切换认证后端不自动复制在途票据，应按指南安排切换。

文档检查通过（260份文档、925处引用），包命名、许可、端口及git差异通过；正式规范严格校验73项通过、0失败。新增Optional Redis runtime CI固定运行相关回归。全仓既有MySQL结构漂移、权限快照和认证夹具问题仍在[开源准备清单](../../public-build-open-source-readiness/tasks.md#3-ci基线收口)，不以本次专项验收代替整版CI和公开发布。

实现提交`e71db70`的[Optional Redis runtime CI](https://github.com/Morphicai/morphixai-cms/actions/runs/38905135534)通过：同一提交上8个Core suite/54例、Redis18例、Zeabur10例均通过。文档、包名、端口、SDK使用及Zeabur部署文件CI也通过；[权限快照CI](https://github.com/Morphicai/morphixai-cms/actions/runs/38905135494)仍复现已知`GET /public/site ×2`，未修改快照或将其标记为已解决。

未执行：Zeabur实际创建/部署、公网域名/TLS、浏览器Secure Cookie完整验收、AMD64、吞吐量或资源下限、跨实例备份恢复、四家云存储和云Redis实测。HTTP请求使用配置的HTTPS origin并手动携带真实登录Cookie；它验证API、SDK和私网链路，不冒充公网HTTPS浏览器验收。默认SQLite保持单Core承诺；其他数据库本次只验证新增状态表和适配器。
