# P5：Notes 用户业务、Shell/MF 与 Zone 验收

日期：2026-10-17。基准 62523da 与本阶段工作区；最终提交由 Git 追溯。本记录覆盖 P5/A10。P6 新部署组合、最终候选及 T17 仓库外交付尚未完成，主变更不归档。

## 实现边界

- Notes 暴露自有 `notes.personal` browser/Node MF，SDK 只消费注入的 HTTP。消费者通过统一能力名调用；包内提供类型声明。Shell 和 Core 不增加 Notes 分支、Entity 或业务路由。
- Node 首次使用读取服务授权的配置及同批 browser 投影，每个请求建立并释放 Shell/SDK；公开内容不带 Cookie，只有 Auth 能力接收本次 access Cookie。公开列表的站点/词条也经所选 MF，不再静态构造默认业务 SDK。
- 应用自己的 SQLite migration2 增加 `user_notes`，每条查询/修改/删除按已验证 realm/userId 限定。管理员出版数据保留在原表；不回填虚构用户，不开放用户发布，不清理体验数据。
- 私有页面提供列表/详情、创建/编辑/删除、错误保留与重试。浏览器使用选定 Auth MF 的生命周期适配器，身份待验证/失效时隐藏私有 UI，释放旧作用域，废弃迟到结果；恢复历史页面时重新验证。
- Portal 在转发 Zone GET/HEAD 文档前执行可写续期；API/写入不隐式续期或重放，browser 资源请求不触发文档续期。Gateway 原有 refresh/admin Cookie 剥离规则保持。
- 浏览器只取得 browser 配置及产物；私有页面 CSP 允许所选 browser manifest 来源。管理端修改业务 MF 为独立 HTTP 来源并重启 Notes 后可实际消费，无需重建 Shell。
- 生成器同步新的启动器、类型、产物构建与 owner/grant 要求。默认 Notes 端口改为已登记的 8186/8187，避免与最小 Shell 宿主 8182/8183 冲突。

## 实际验证

`node examples/mosaic-notes/acceptance.mjs` 在独立临时 Core、production Portal/Next、真实 MF 和 Chromium 中通过 15 项场景：

| 范围 | 观察结果 |
| --- | --- |
| 现有出版/管理 | 限定管理身份创建草稿/已发布记录，公开页面和 API 只显示已发布内容；原始端口、伪造签名和错误 Plane 拒绝 |
| 私有 CRUD | 浏览器通过真实 Shell/Auth/Notes remoteEntry 和 chunk 创建、读取、编辑和确认删除，删除后 API 返回404 |
| 用户授权 | A/B/匿名分别验证读/写/删；B返回404、匿名401，原记录不变；body/query 中的他人身份、发布字段和跨来源写入拒绝 |
| SSR 与路由 | 详情原始 HTML 含实际私有正文且转义脚本，保留路径/query/刷新及业务资源，未包含 Node MF 或内部应用地址；缺少记录与越权为404 |
| 写入失败 | 浏览器中断 PUT，保留输入与数据库旧值；显式重试更新同一条，不产生重复记录 |
| 续期 | 临时平台把真实 access 重新签成过期值；同次 Zone 页面 SSR 仍读到用户数据，浏览器收到两条旋转后的 HttpOnly Cookie |
| Node 业务消费 | 独立 Node Shell 经服务授权 bootstrap 与请求级 access Cookie，通过同一 `notes.personal` MF 回读真实记录 |
| 持久化 | Notes 与 Core 分别完整重启后记录、归属和配置仍存在，B仍不能读取A的数据 |
| MF 故障与替换 | browser Notes manifest503时隐藏私有控件，显式重新连接后恢复；后台改成独立跨来源 MF 后真实加载成功 |
| 偏好 | 显式 locale 参数贯穿应用链接与返回相应语言首页；沿用主站公共主题偏好，中文/深色/390px与刷新通过，无横向溢出 |
| 登录/退出 | 匿名深链经真实 AuthUI 密码登录返回原安全地址/query；两个标签页退出同步离开私有页面，后端继续写入401 |
| 故障/停用 | 应用退出为502，主站保持200；停用关闭缓存页面、资源、API和管理入口，恢复后自有数据仍在 |

其他定向检查：Notes 5 项原生模型/迁移测试、Portal 4 项流/代理/续期测试、生成器测试和 Notes 类型声明检查通过。另用生成器新建临时 workspace 应用，验证其模型测试和真实 browser/Node MF 构建后删除；这不是 T17 仓库外发布验收。

`check:docs`、`check:packages`、`check:ports`、`check:sdk-usage`、`check:legacy-client-auth`、端口规则测试、OpenSpec 当前变更严格校验及 `git diff --check` 通过。未把 P6 的全部发布检查或全库测试列为已执行。

```sh
pnpm --filter @mosaic-base/notes-example test
pnpm --filter @mosaic-base/notes-example build
pnpm --filter @mosaic-base/portal test
node examples/mosaic-notes/acceptance.mjs
node --test .agents/skills/mosaic-app-development/scripts/create-app.test.mjs
pnpm --filter @mosaic-base/shell exec tsc --noEmit --skipLibCheck --module NodeNext --moduleResolution NodeNext ../../examples/mosaic-notes/tests/consumer.ts
```

Core、Shell/Auth/content MF、AuthUI、独立参考站点 production 产物的前置构建复用 [P4](verification-p4.md)。本轮没有更改 Core 模型或重跑全部 SDK/站点测试。

## 数据、证据与限制

- 临时脚本生成管理员和用户密码、派生身份及会话，不读工作区私有环境文件。写入只落在新建临时 Core SQLite/媒体和 Notes SQLite；脚本结束关闭自己创建的 Core、Notes、Portal、内部 MF 与外部 MF 测试源，删除自建数据库和媒体目录。现有体验库、账号、会话和上传文件未动。
- 15 项非秘密结果、实际 DOM 与桌面/中文深色移动截图在忽略目录 `examples/mosaic-notes/artifacts/p5`。已实际查看两张代表截图；截图是此参考业务的交互验证，不表示全站重新设计。
- 应用仍是 Node22 实验 SQLite 的单进程参考；没有生产扩容承诺。生产 Docker/Zeabur、自动登记/服务身份、分端产物网络与空卷/保留卷流程由 P6 验收。
- `foundation-acceptance` 和生成器原管理 UI 验收调用方已同步配置/迁移要求并做语法检查；本轮未重跑这两套完整旧 UI 流程。新验收覆盖真实管理 HTTP/公开发布，不能冒充完整旧嵌入 UI 的重验。
- 独立 Zone 启动新文档/runtime；语言通过明确 URL 约定传递，主题复用主站既有偏好 key。没有新增跨应用全局状态框架、MF版本/依赖/发布治理或不可信代码沙箱。

下一阶段按 [P6](tasks.md#6-p6部署文档与最终交付)完成部署组合及最终交付，不将本轮临时服务登记当作默认 Compose 已就绪。
