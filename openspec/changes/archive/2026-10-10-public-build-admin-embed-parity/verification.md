# Verification

2026-10-10，完整 Core、全新临时 SQLite、实际 Node 示例服务与生产构建的新后台。不写开发库，不修改本地秘密配置。

## 实际检查

- Core 身份自省/内置服务定向测试 19 项；后台 BFF 15 项；server-sdk 19 项；service-auth-guard 20 项；admin-embed VM 2 项通过。
- Core 生产构建通过；新后台生产构建与类型检查通过；partner/order/marketing 现有管理页构建通过。三份 UMD 资产统一从 admin-embed 源同步，仓库内调用方改用 Gateway baseURI 并接收身份更新。
- 嵌入阶段真实浏览器 24 项通过：实际安装失败与重试、Gateway 探测、二层目录授权菜单（第三层被 Core 拒绝）、目标后端读写、同源 sibling 伪造消息拒绝、第三方父 DOM/Cookie 隔离和独立 HTML 的 CSP 隔离、跨 scope/服务/平台与过期/伪造身份拒绝、语言/主题同步、主动与到期前自动续期、无入口直达拒绝、只读主体业务写 403、第一方 Cookie 导航加载、停用撤销、360px 不溢出。
- 一次新启动开发模式验收也通过 19 项，水合警告未复现；验收脚本保留水合错误捕获，不硬编码 Radix ID 或静默忽略异常。

验收脚本：`packages/mosaic-admin/scripts/foundation-acceptance.mjs`，生产模式始终构建独立输出目录，截图/结果写入系统临时目录。最终浏览器证据目录：`mosaic-foundations-VPRVkW`。截图与结果随验证范围保留，临时 API/示例进程与 SQLite 清理。

## 定位结果与归属

| 表象与曾检查的假设 | 实际依据 | 修正及归属 |
| --- | --- | --- |
| 独立第三方页能读 document.cookie，初查 CSP 是否失效 | 返回的是 401 JSON，未执行第三方 HTML；Next 的 308 将 `/admin/scope/` 改为 `/admin/scope`，不再匹配 scoped Cookie Path，第一方也因此加载失败 | 宿主配置 skipTrailingSlashRedirect；浏览器确认最终路径保留尾斜杠、200 HTML 受到隔离，第一方 Cookie 加载通过 |
| 改配置后旧生产产物仍跳转，曾继续核对 Cookie 发送与解析 | 跳转规则已进入构建路由清单，复用旧产物不能验证新配置 | 验收始终重新构建独立目录；不保留复用旧输出的测试入口 |
| 示例 SDK 已更新，现有子服务仍有旧握手实现 | partner/order/marketing 存在独立 UMD 副本和 referrer/绝对路径调用 | 构建前同步同一源文件，调用方使用 baseURI、相对 Gateway 路径与身份更新；不扩展旧业务页范围 |

未向上游提交 issue：尾斜杠归一化属于框架约定，水合问题在最终构建及新启动验证中未复现，尚无稳定依赖缺陷证据。

## 未覆盖边界

本次不证明公网多机部署、所有真实业务服务页面、生产持久化、云供应商授权/远程凭据轮换、邮件/SMS、AI 翻译或备份。示例业务数据在独立进程内存中，结束后清理。

API 全库 tsc 仍有现存 fast-check types57 与旧编译器解析等问题；生产构建和本次定向测试通过不表示全库类型检查通过。
