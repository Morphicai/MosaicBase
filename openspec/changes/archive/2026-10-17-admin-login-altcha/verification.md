# 验收记录

日期：2026-10-17。基准提交 `e496c1c` 上的 `admin-login-altcha` 工作区。范围为运营后台登录保护与仓库内管理员登录消费者；C 端 Broker/供应商登录不变。

## 实际验证

| 检查 | 结果 | 范围 |
| --- | --- | --- |
| Core `pnpm --filter @mosaic-base/core build` | 通过 | 真实 Nest production 编译，ALTCHA v2 CJS 导出和 TypeScript 声明解析 |
| `node --test packages/optimus-api/scripts/login-protection.test.mjs` | 8/8 | 临时文件 SQLite、现有迁移、真实 PBKDF2；阈值/成功恢复、跨连接原子消费、重放/篡改/跨账号/过期、关闭连接后重开、限流窗口及状态故障 |
| Core Jest 指定四套件 | 28/28 | Setup、个人工作区、用户管理、Gateway；新增 HTTP 阈值、伪造转发头不绕过限流、当前挑战签发及旧图片端点 404 |
| Admin `typecheck` / `test` | 通过 / 34/34 | BFF 同源挑战、白名单错误反馈、429/Retry-After、Cookie、安全及工作区回归 |
| CLI `test` | 20/20 | 包含请求真实签名挑战、实际计算、服务端校验成功及 Bearer 脱敏 |
| Admin `test:setup` | 17/17 | production Core + production Next 构建/启动，随机端口、全新 SQLite/local、memory 普通缓存和 database 认证状态，无 Redis、无固定码、无测试直通 |
| `node --test scripts/package-cms-runtime.test.mjs` | 4/4 | 运行时依赖闭包与原始许可保留，新增浏览器 ALTCHA 许可 |
| `pnpm check:zeabur` | 10/10 | Dockerfile 与规范构建一致、配置与启动入口规则；移除无效验证码旁路变量 |
| 旧控制台语法检查 | 4 文件通过 | Babel 解析登录 JSX/hook/API；未将其计为旧控制台浏览器验收 |
| 已修改 JS 入口 | 26 文件通过 | Node 语法检查，未执行的业务/数据库验收脚本只计调用方式迁移 |
| 文档/命名/许可/UI/Spec 检查 | 全部通过 | 不以文档或历史截图代替功能证明 |

Core Jest 命令：

```sh
pnpm --filter @mosaic-base/core exec jest --config jest.unit.config.js --runInBand --runTestsByPath \
  src/system/setup/setup.sqlite-integration.spec.ts \
  src/system/user/__tests__/personal-workspace.sqlite.spec.ts \
  src/system/user/__tests__/users-access.sqlite.spec.ts \
  src/system/gateway/gateway.service.spec.ts
```

## 真实浏览器流程

空库安装和英文切换、保留输入/清除密码、重复初始化拒绝、360px Setup；正常登录仅账号密码并保留首尾空格、HttpOnly 会话；跨 Origin 挑战拒绝；第三次凭据失败后 widget 自动计算；正确密码缺少证明仍拒绝；错误解拒绝；已经计算的证明在 Core 重启后仍能登录；使用后的证明即使失败计数已清零也拒绝重放；登录后 API 不返回 token；重启/退出和中文暗色 360px 页面、键盘重新验证和无横向溢出。浏览器无 pageerror/hydration 错误。

截图为本次真实 production 页面，非设计稿：

- [正常登录，英文桌面](../../../../docs/history/public-build/screenshots/admin-login-altcha/login-en-desktop.png)
- [计算完成，英文桌面](../../../../docs/history/public-build/screenshots/admin-login-altcha/challenge-en-desktop.png)
- [计算完成，中文暗色手机](../../../../docs/history/public-build/screenshots/admin-login-altcha/challenge-zh-dark-mobile.png)

## 实施中修正的边界

- ALTCHA 的 Svelte 自定义元素在 connectedCallback 的微任务后才提供 configure/verify。初次生产浏览器验收暴露了过早调用，修正后重新完成整条安装/登录验收。
- 依赖安装后 Harness JSX 类型错误来自 React18/19 混合工作区的类型提升。为 `@harness-fe/react-jsx@4.0.0` 声明可选 `@types/react` peer，使它随消费应用解析当前 React 类型；保留现有 Harness 接入，Admin 类型检查与生产构建通过。
- TypeScript4.9/Jest27 不解析 ALTCHA 的 exports-only 包；分别使用精确声明映射和 Jest CJS 映射。Jest 沙箱补入 Node22 原生 Web Crypto/TextEncoder/TextDecoder，执行真实计算，不模拟验证成功。
- Next 默认会读取应用目录的私有 `.env.local`。本次 Setup 验收复制当前源码到无 env 的临时同仓库目录再生产构建，Core 在独立临时目录运行；未读取/改写原体验配置、数据库、账号、会话或媒体。

## 实际边界

本轮未重建三镜像、未部署公网域名，也未执行旧控制台完整浏览器流程、MySQL/PostgreSQL 集成或全部历史验收脚本。生产容器安装脚本已迁移为自动计算流程，尚未以本轮镜像执行；历史 Docker 通过不自动扩展为本轮证明。

网络额度识别 Core 的 socket 对端，经 BFF 的请求共享对端额度；未声称能够识别真实浏览器 IP。默认仍为单 Core/SQLite，多副本和高并发容量另验。PoW 不等同于真人判定。全库含测试的 `tsc --noEmit` 遇到现有 TypeScript4.9/fast-check 声明语法问题，本轮以实际 production 编译、相关 Jest 和 Admin 类型检查为证。

临时服务、临时源码目录及成功验收的秘密/数据库已清理；只将无秘密的界面截图保留在仓库。
