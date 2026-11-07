# Mosaic CMS · 统一启停与验证工具

> 读者：任何操作者（开发者本机、阶段验证机、常驻 Agent）。目标：一条命令起停
> CMS 组合，可增量更新，可自动化验证闭环。**不需要逐个服务手动启动。**
> 本工具是通用的：不针对特定机器，Air 之类的远程主机只是同步目标之一。

## 0. 组成

| 文件 | 作用 |
| --- | --- |
| `deploy/stack.sh` | 统一启停入口：构建/启动/健康等待/状态/日志/停止（本机运行） |
| `deploy/sync.sh` | 把源码增量同步到另一台 Docker 主机（rsync，只传构建上下文） |
| `deploy/probe.mjs` | 自动化验证探针（零依赖 Node，P0/P1/P2 三档，机器可读 JSON） |

依赖：Docker + Compose v2（stack.sh）、rsync + SSH（sync.sh）、Node ≥ 18（probe.mjs）。

## 1. 三分钟上手（本机）

```bash
cd <仓库根目录>
deploy/stack.sh                        # ★ 唯一日常入口:构建+启动+健康等待+摘要
```

首次运行会自动生成 `.env`（600 权限，随机密钥，**不回显值**；生产请按
`.env.cms.example` 填真实域名后再启动）。成功后：

- 管理后台 http://localhost:8090 —— 打开 `/setup` 建管理员账号（或跑探针）
- Portal http://localhost:8086
- Core API http://127.0.0.1:8084/api

端口口径：8084 是本机/内网 API 与探针入口；浏览器访问走 8086（C 端）与 8090（后台），
公网部署经反代把 `/api` 转到 Core（见[端口登记](../docs/PORT_ALLOCATION.md)）。

> 构建耗时预期：「三分钟」是热路径口径。依赖层（各 `package.json`/`pnpm-lock.yaml`）
> 未变时构建是分钟级以内；冷构建（首次，或改了根 `package.json`/锁文件导致依赖层失效）
> 在小内存机器上可达 ~25 分钟，层全命中时 ~40 秒。改源码只重建应用层。

## 2. 常用命令

| 命令 | 作用 |
| --- | --- |
| `deploy/stack.sh` | 构建（增量）+ 启动 + 等健康 + 打摘要 |
| `deploy/stack.sh status` | 三服务状态与健康码 |
| `deploy/stack.sh logs core` | 看某个服务日志（core/portal/admin） |
| `deploy/stack.sh restart admin` | 重启单个服务 |
| `deploy/stack.sh down` | 停止（**保留**数据卷，下次 up 数据还在） |
| `deploy/stack.sh doctor` | 环境体检（docker/磁盘/.env） |
| `deploy/stack.sh env` | 重建 `.env`（破坏性，需输入 yes 确认） |
| `deploy/stack.sh build` | 只构建镜像不启动（预热缓存；可带服务名） |

## 3. 同步到另一台主机（增量，不慢）

```bash
# 在开发机的仓库根目录
deploy/sync.sh peng@some-host /Users/peng/workspaces/morphixai-cms
# 或 dry-run 先看将传什么
deploy/sync.sh peng@some-host /Users/peng/workspaces/morphixai-cms --dry-run
```

然后在**目标主机**上：

```bash
deploy/stack.sh            # 增量构建:依赖层未变时分钟级
```

为什么快：rsync 只传源码（排除 node_modules/dist/.git/.env*）；Docker 分层缓存——
`package.json`/`pnpm-lock.yaml` 没变时依赖层直接命中，只重建应用层。

## 4. 环境变量（已经替你处理好）

- `.env` 由 `stack.sh` 首次生成，**密钥只写文件、不打印、不进日志**。
- 密钥必须跨重建稳定（`AUTH_SECRET_ENCRYPTION_KEY`/`AUTH_IDENTIFIER_LOOKUP_KEY` 是 32 字节 Base64），
  否则已加密数据无法解密——**不要删 `.env` 除非接受数据作废**。
- 本地 `.env*`（含 `.env.auth-e2e.local` 等）**一律不随代码同步**，秘密边界在 `sync.sh` 的排除规则里。
- 改端口/域名：编辑 `.env` 的 `MOSAIC_BIND_HOST`/`MOSAIC_CORE_PORT`/`MOSAIC_PORTAL_PORT`/`MOSAIC_ADMIN_PORT`/`SITE_DOMAIN` 等，然后 `deploy/stack.sh`。

## 5. 自动化验证闭环

```bash
node deploy/probe.mjs                   # P0 基础面(无需任何凭据) ★默认
node deploy/probe.mjs --json            # 机器可读 JSON(自动化判定用)
```

三档探针，从易到难：

| 档 | 验什么 | 前置 |
| --- | --- | --- |
| **P0 基础面** | 三服务健康、发现入口形状、登录方式清单、初始化状态 | 无 |
| **P1 策略面** | 管理员登录端点应答（登录保护/验证码约束下按 4xx 报告） | `--admin-account`/`--admin-password` 或环境变量注入 |
| **P2 全链** | enforced 域名路由到企业方式 | 企业身份源（见下） |

判定闭环：**P0 全过（`p0Closed: true`）= 基础面闭环**；退出码 0=本次执行的检查全过
（缺前置的 `[SKIP]` 项不计），1=存在未过项，供自动化判定。

未初始化的新实例也应 P0 全过：此时身份入口应答 `SYSTEM_NOT_INITIALIZED` 契约，
摘要中 `needsSetup: true`。如需自动化完成初始化，显式加 `--init` 并注入管理员凭据：

```bash
node deploy/probe.mjs --init --admin-account ... --admin-password ...
```

### 全链 SSO（P2，可选，需要企业身份源）

完整链路 `discover → begin → IdP → 回调 → 会话` 需要一个测试 IdP（本仓库开发态用 Keycloak）。
配好后复用仓库现成探针：

```bash
scripts/auth-sso-probe.sh        # C 端租户 SSO 全链
scripts/auth-admin-sso-probe.sh  # 管理端 SSO 全链
```

IdP 夹具不属于本部署（Keycloak 编排是独立验收物）；没有 IdP 时 P2 只报告路由形状，不算失败。

## 6. 首次体验动线（手动，约 15 分钟）

1. `deploy/stack.sh` 起来 → 看到三服务就绪。
2. 浏览器开 http://localhost:8090/setup，建管理员（账号/密码/站点名）。
3. 登录管理后台 → 「身份工作区」三段式：来源 / 登录方式（含发布与策略）/ 应用。
4. C 端面板 http://localhost:8086 输入邮箱 → 走该邮箱命中的登录方式（当前发布的登录方式在管理端「身份工作区」查看）。
5. `node deploy/probe.mjs --json` 确认 P0 闭环。

## 7. 排障

| 症状 | 处理 |
| --- | --- |
| `docker: command not found` | 确认 Docker/OrbStack 在跑，PATH 含其安装目录 |
| 启动超时 | `deploy/stack.sh logs core`；看 `/api/setup/status` 健康码 |
| 端口被占 | `lsof -nP -iTCP:8084 -iTCP:8086 -iTCP:8090 -sTCP:LISTEN`；改 `.env` 端口后重跑 |
| 端口被占但占用者是 docker 运行时自身（lsof 指向 OrbStack/Docker Desktop） | 运行时的残留端口转发，宿主内改端口解决不了：重启 docker 运行时（OrbStack：`orbctl restart docker`；Docker Desktop：Restart）再跑 `stack.sh` |
| 更新没生效 | 确认先 `sync.sh` 再 `stack.sh`；`docker compose -f docker-compose.cms.yml ps` 看镜像创建时间 |
| 数据想重来 | `docker volume rm mosaic-cms_sqlite-data`（管理员与业务数据一起没了） |
| 密钥怀疑泄露 | `deploy/stack.sh env` 重建（需 yes 确认，旧密文无法解密） |

## 8. 安全边界（红线）

- `.env` 含密钥：600 权限、不提交仓库、不打印值、不进日志。
- 服务绑 `127.0.0.1`：不对外暴露；远程/容器层经宿主映射访问（如 OrbStack 的 `host.orb.internal`）。
- 探针输出只有状态与形状，**不含**密码/令牌/密钥。
- 探针凭据只经参数或环境变量注入，用完即弃，不落盘；`--init` 会真实创建管理员，只在明确授权时使用。

## 9. 自动化闭环判定（精确入口）

判断「能力是否闭环」只需三步，全程无需交互、无需读秘密：

```bash
cd <仓库根目录>
deploy/stack.sh                      # ① 确保服务在跑(幂等,增量)
node deploy/probe.mjs --json         # ② 跑探针,拿机器可读结果
```

判定规则（②的 JSON）：
- `p0Closed: true` 且退出码 0 → **基础面闭环**（服务、发现、方式清单、初始化状态）
- `needsSetup: true` → 实例尚未初始化，身份入口为 pre-init 契约（属正确形态）
- `p0Closed: false` → 看 `cases` 里 `pass:false` 的条目，`detail` 给出状态码/形状
- P1/P2 档需要凭据或 IdP 夹具时记 `skip: true`（控制台 `[SKIP]`）：只报告形状，
  不计失败、不影响退出码（见第 5 节）

报告回来时只带摘要（id/pass/detail），不要带 `.env` 内容、密码或令牌。

## 10. 版本与清理

```bash
git log --oneline -1           # 代码版本(需 .git;sync.sh 不同步 .git,目标机上看镜像创建时间)
docker images | grep mosaic    # 镜像版本
deploy/stack.sh down           # 停用但保留数据
docker system prune            # 清理无用镜像层(不删数据卷)
```
