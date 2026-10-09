# Mosaic Base 后台基础验收

日期：2026-10-06。范围：本工作区的 `packages/mosaic-admin`、Core 当前管理员资料与主体状态判定、安装状态错误语义、端口登记、品牌资产生成与文档。固定开发基线仍是 `public-build/v2-baseline`；本记录针对其上的未提交工作区，不代表已有发布标签或生产部署。

验收时 HEAD 为 `4d442669e1c90a9a70c120943b0db416bf3ef944`；实际验证包含本工作区新增和修改文件。

## 结果

新后台使用 `@mosaic-base/admin` / `mosaic-admin`，Next 16.1.0、React 19.2.3、官方 shadcn new-york-v4 标准组件、中性色浅深主题、中英 JSON 字典和 B2 主 Logo。真实链路 **全新 SQLite → Setup → 验证码登录 → 权限工作台 → 只读文章列表 → 退出** 已通过浏览器验证。

| 检查 | 结果 |
| --- | --- |
| 新后台类型检查与生产构建 | 通过，动态入口包含 /、/setup、/login、/articles 与明确的 BFF 路径 |
| 旧后台安装状态调用方 | 已同步 apiStatus 故障语义，查询失败不开放初始化表单；旧后台生产构建通过 |
| BFF HTTP 行为 | 11 项通过：匿名拒绝、未知路径拒绝、HttpOnly/SameSite/Secure、同源写入、白名单资料、过期/故障区分、内容权限、安装与偏好 |
| Core 定向测试 | 6 个 suite / 53 项通过：当前资料投影、停用/删除主体、安装状态故障、真实 SQLite 安装、权限匹配、角色关联与防提权 |
| Chrome for Testing 浏览器链路 | 1 个串行场景通过，使用生产构建与真实完整 Core；本机 Chrome 147.0.7727.15 |
| 登录页代表性文本对比度 | 说明文字在浅色卡片上为 4.74:1、深色卡片上为 6.94:1；不代表全部后续界面已经验收 |
| 端口登记与行为测试 | 登记检查和 5 项规则测试通过；新应用 8090/8091，旧后台保留 8082 |
| 文档与 diff | `pnpm check:docs`、`pnpm check:ports`、`git diff --check` 通过；68 项主规范严格验证通过，后台基础变更已同步并归档 |

## 实际浏览器覆盖

- 全新临时 SQLite 安装首个管理员，已安装实例拒绝再次初始化。
- 验证码正常校验，错误验证码/密码显示对应错误并保留账号；密码清空。
- 登录返回不含 token 的 JSON；Cookie 为 HttpOnly、host-only、SameSite=Lax；HTML、localStorage 和 sessionStorage 不包含会话值，页面脚本不能读取 HttpOnly Cookie。
- Core 实际保存的文章显示在列表中；界面语言切换保持内容语言选择和原文，支持浅深主题。
- 360/768/1440 宽度无页面横向溢出；移动侧栏用 Enter 打开、Escape 关闭并恢复触发按钮焦点。
- 内容编辑者仅具内容读取权限；直调用户列表和文章写接口被 Core 拒绝。
- 传入其他管理员 ID 时，user/me 仍返回当前主体；撤回角色权限后导航与 BFF 立即拒绝内容入口。
- 停用主体使已有会话失效；过期会话回到登录；安装状态查询故障展示重试状态，恢复服务后回到工作区。
- 退出清除浏览器 Cookie，受保护读取返回 401；没有捕获到页面未处理错误。

截图：[安装](../../../../docs/history/public-build/screenshots/mosaic-admin-foundation/setup-1440.png)、[登录](../../../../docs/history/public-build/screenshots/mosaic-admin-foundation/login-1440.png)、[工作台](../../../../docs/history/public-build/screenshots/mosaic-admin-foundation/workspace-1440.png)、[文章](../../../../docs/history/public-build/screenshots/mosaic-admin-foundation/articles-1440.png)、[360px 深色](../../../../docs/history/public-build/screenshots/mosaic-admin-foundation/articles-dark-en-360.png)、[权限拒绝](../../../../docs/history/public-build/screenshots/mosaic-admin-foundation/editor-forbidden.png)、[平台故障](../../../../docs/history/public-build/screenshots/mosaic-admin-foundation/platform-unavailable.png)。


## 运行与数据影响

浏览器测试在 8091 启动新后台的生产构建，Core 监听临时端口，数据库使用全新临时 SQLite。凭据复用项目测试常量，不写入本文；测试结束关闭进程并删除该库。本轮无数据库迁移类、无现有测试数据清理。

测试 fixture 使用真实密码与验证码验证，屏蔽外部 L2 服务的安装调用；不测试远程供应商、短信、邮件、支付或 AI。JSON/status 故障 fixture 不替代公开部署可用性验证。

本地新后台入口为 `http://localhost:8090`，连接当前 Core `http://localhost:8084/api`。Core 刷新后继续使用原有 SQLite 数据库和监听端口；新 Cookie 使用独立名称。当前测试站点已在新后台成功登录、进入工作台、读取其五条文章并退出。运行预览不改站点配置，不重置现有数据。

## 限制和后续

- 本阶段内容列表只读；文章编辑、分类管理、媒体上传、授权预览与发布/撤下 UI 留给 T05；站点配置与译文管理留给 T06/T07。
- Core 没有管理员 JWT 撤销接口：退出清除此浏览器 Cookie，停用、删除与过期由 Core 再验证。跨设备会话撤销尚未交付。
- Docker/Caddy 的生产入口没有切换，新后台 8090/8091 不增加生产宿主机暴露；首版部署由 T02 收口。
- 既有 API 全库类型与白名单外失败测试未在本变更全面修复。Core fixture 使用完整 TypeScript emit，已有诊断进入本机日志；浏览器通过不等于 API 全库类型检查通过。
- 既有包名和协议保持实际名称；新增包与配置使用 Mosaic，旧标识在后续独立变更统一迁移。
- 公开品牌使用声明与许可证根文件仍由 T10 落实；本阶段不把完整 Public Build 标为完成。

## 可复现命令

```sh
pnpm --filter @mosaic-base/admin typecheck
pnpm --filter @mosaic-base/admin test
pnpm --filter @mosaic-base/admin build
pnpm --filter @mosaic-base/admin test:e2e
pnpm --filter nest-service exec jest --config jest.unit.config.js --runInBand --silent --forceExit --runTestsByPath src/system/user/__tests__/current-admin.http.spec.ts src/system/setup/__tests__/setup-status.spec.ts src/system/setup/setup.sqlite-integration.spec.ts src/shared/guards/__tests__/perm-check.spec.ts src/system/user/__tests__/role-membership.spec.ts src/system/user/__tests__/privilege-escalation.spec.ts
pnpm check:ports
node --test scripts/check-port-allocation.test.mjs
pnpm check:docs
git diff --check
```
