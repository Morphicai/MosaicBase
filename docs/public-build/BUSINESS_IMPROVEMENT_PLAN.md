# 业务改进方案与调研依据

日期：2026-10-19。调研源码基准：`de78f9d`。本文是方案与调研记录；A–E已闭环归档。实际能力仍以[总进度](../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)和源码为准。

## 1. 目标与顺序

按用户任务拆分，先保障操作者的修改不会被覆盖或误发布，再验证平台能被仓库外开发者使用。顺序不是一次重构所有模块；每个变更单独完成API、调用方、UI、SDK适用项和真实验收后再归档。

| 顺序 | 业务闭环 | 实施入口 | 使用者验收出口 |
| --- | --- | --- | --- |
| A | 文章编辑、预览与发布安全 | [content-editing-publication-safety](../../openspec/changes/archive/2026-10-19-content-editing-publication-safety/proposal.md) | 两人编辑不会覆盖；预览/发布明确的内容快照；旧版本不漂移 |
| B | 词条、站点与MF配置变更安全 | [managed-configuration-change-safety](../../openspec/changes/archive/2026-10-19-managed-configuration-change-safety/proposal.md) | 旧表单409保留输入；导入有真实差异预览；影响确认与实际SDK/C端回读 |
| C / T17 | 外部应用、扩展包和双端MF交付 | [external-application-delivery](../../openspec/changes/archive/2026-10-19-external-application-delivery/proposal.md) | 仓库外安装制品、独立构建/部署、登记、真实业务、重启与停用 |
| D | 管理员退出与恢复口令 | [admin-session-account-recovery](../../openspec/changes/archive/2026-10-19-admin-session-account-recovery/proposal.md) | 当前/全部会话真实撤销；临时口令只能完成限时改密 |
| E | 按应用运维与真实工作台 | [application-operations-workspace](../../openspec/changes/archive/2026-10-19-application-operations-workspace/proposal.md) | 按业务查入口/配置/故障；只看到有权限且真实的待办 |

A、B先稳定写协议，C据此交付制品；D不改变外部业务的C端Realm协议，但交付后必须复验C的受控管理与委托续期。E使用C的真实独立应用作为案例，不创造没有消费者的管理模型。公网发布仍需先完成适用的账号安全、CI和同版候选验收。

## 2. 实施前基准调研

| 源码基准 de78f9d 的事实及证据 | 影响 | 方案决定 |
| --- | --- | --- |
| [编辑器](../../packages/mosaic-admin/src/components/article-editor-form.tsx)保存后另发publish；[服务端](../../packages/optimus-api/src/system/article/article.service.ts)发布当时的currentVersionId，无预期编辑修订 | A保存v2、B保存v3、A随后发布时无法表达“我确认的是v2” | 内容快照与文章编辑修订分开；旧状态发布拒绝，不能静默发布v3 |
| [版本服务](../../packages/optimus-api/src/system/article-version/article-version.service.ts)允许原地更新未发布版本；[预览凭据](../../packages/mosaic-admin/src/lib/core.ts)仅绑定articleId，公开预览读取当前草稿 | 只增加versionId仍不能保证预览内容固定 | 版本内容追加写；原地编辑入口收敛到新快照；预览绑定articleId/versionId/language和期限 |
| [词条](../../packages/optimus-api/src/system/i18n/i18n.service.ts)、[站点](../../packages/optimus-api/src/system/site/site.service.ts)、[MF](../../packages/optimus-api/src/system/federation/federation.service.ts)保存没有操作者预期修订 | DB事务避免部分提交，不能识别旧页面覆盖 | 每个业务自己的CAS；不建立全局配置发布中心 |
| 词条导入已整批校验并事务写入；merge只补缺，replace替换文件所列同名键，未列键保留 | 不需要重写导入语义；缺少的是写前差异确认与过期预览拒绝 | 共享一个纯计算差异函数，预览/提交使用同一规范化与修订；不新增异步任务队列 |
| [I18nSDK](../../packages/client-sdk/src/business/I18nSDK.ts)默认TTL60秒，有清缓存与在途隔离；主站SSR使用TTL0 | “立即更新”必须区分新SSR请求与已加载浏览器实例 | 增加明确的指定namespace/locale刷新；保留TTL和zh-CN源文回退；不承诺全应用推送 |
| [生成器](../../.agents/skills/mosaic-app-development/scripts/create-app.mjs)限制仓库子目录；[Notes](../../examples/mosaic-notes/package.json)依赖workspace包；Shell包private且没有公共发布事实 | 仓库内可用不能证明独立开发者可安装 | 交付可验证的tarball闭包与外部模板，先用本地制品，不要求公共发布 |
| [后台退出](../../packages/mosaic-admin/src/lib/server-api.ts)只清Cookie；[管理员Token](../../packages/optimus-api/src/system/user/user.service.ts)没有独立会话ID | 两次相近登录不能依靠JWT正文推断独立会话；Cookie清理不等于服务端撤销 | 使用独立随机sid和现有认证状态存储；限制恢复身份，复用credentialVersion撤销全部身份 |
| [服务管理](../../packages/mosaic-admin/src/components/services-manager.tsx)已有状态、安装/manifest/事件/MF；[工作台](../../packages/mosaic-admin/src/app/%28workspace%29/page.tsx)主要为文章与账号卡片 | 不应再造第二份服务目录；需要按使用者任务聚合 | 显式入口归属、分层诊断和按权限的真实待办，复用现有服务事实 |

上述是实施前源码基准的分析，不作为当前缺口清单。实施不启动体验库；A的结果见归档，B的实际复现、已通过范围与剩余验收见[验证记录](../../openspec/changes/archive/2026-10-19-managed-configuration-change-safety/verification.md)。历史验收不作为新增方案已通过的证据。

## 3. 分层与实现约束

```mermaid
flowchart TB
  UI[shadcn后台：编辑、比较、影响确认] --> BFF[同源BFF：身份、Origin、白名单、错误投影]
  BFF --> Content[文章：编辑修订与内容快照]
  BFF --> Config[词条、站点、MF：各自的修订与提交]
  BFF --> Session[管理员会话与受限恢复]
  BFF --> Overview[应用只读聚合与工作台]
  Content --> Media[既有媒体引用与删除协调]
  Config --> Media
  Content --> DB[(短数据库事务与条件更新)]
  Config --> DB
  Session --> State[既有AtomicAuthState：DB默认 / Redis可选]
  External[仓库外独立应用 / MF制品] --> Shell[Shell所选运行SDK]
  Shell --> API[公开内容 / Auth / Gateway]
```

- 后台提交用户意图和预期修订；BFF不生成“最新修订”替用户强行覆盖。冲突保留输入，重新加载是明确动作。
- 写服务拥有本业务修订和原子边界；共享的是校验/错误结构与必要数据库调度，不共享一个全站业务revision。
- 文章/站点的媒体引用仍与删除受理协调。当前StorageTransactions的writeGate保证这个约束，本轮不直接拆掉，不在其事务中进行网络请求。
- SQLite单句CAS与多语句事务必须区分。实施前验证同Connection事务重入；本轮涉及事务通过同一连接级SQLite调度入口串行，MySQL仍用实际DB事务/CAS。该入口只协调连接，不保存业务状态，不宣称多副本已验。若其他事务调用可绕过入口，必须列出并纳入必要调用迁移/回归，不能只修一个队列后宣称全库并发安全。
- 不使用updatedAt毫秒时间戳代替修订；不依赖自动VersionColumn递增就宣称比较成功。必须执行带预期值条件的写入并检查affected。
- 项目未上线：新协议同步修改仓库旧后台、脚本、测试和SDK调用；不增加缺省expectedRevision的兼容分支。数据通过现有迁移机制升级，体验数据不清空、不自动转换。

## 4. 官方资料与取舍

| 调研来源 | 核对结论 | 本项目选择 |
| --- | --- | --- |
| [RFC 9110条件请求](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1) | 状态前置条件用于避免旧表示覆盖新写入；If-Match有自己的HTTP语义 | 控制协议沿用本项目请求体expectedRevision与409，不把它冒充If-Match/412；公开缓存可另行演进 |
| [pnpm workspace协议](https://pnpm.io/workspaces)、[pnpm pack](https://pnpm.io/cli/pack)、[npm pack](https://docs.npmjs.com/cli/v11/commands/npm-pack/) | workspace安装链接与可安装tarball不同；打包会处理workspace引用，但这不自动发布依赖闭包 | 以仓库锁定pnpm9实测tarball内容；提供内部包闭包、根级本地解析与安装锁，不假定npm命令能转换workspace协议 |
| [MF Runtime API](https://module-federation.io/guide/runtime/runtime-api) | 纯运行时可创建实例并登记/加载remote | 沿用已安装enhanced2.9.2/node2.7.52及当前Shell启动胶水，制品内锁定实际依赖；不升级库或引入自动热替换/兼容检查 |
| [Next serverExternalPackages](https://nextjs.org/docs/app/api-reference/config/next-config-js/serverExternalPackages) | 外置依赖由Node实际解析，不能仅因前端打包通过就认为运行时齐全 | 外部Next宿主必须在最终容器内证明依赖与SSR/MF可加载，保留当前React19/Next16版本线 |
| [OWASP会话管理](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) | 退出应涵盖服务端会话失效，浏览器清理不足以表达撤销结果 | 持久sid、当前/全部退出分开；认证状态不可用明确失败；原始JWT/恢复口令不入日志 |

本轮另执行了临时双包workspace实验（pnpm9、独立离线安装、无业务数据/秘密）：依赖未安装时pack拒绝；安装后打包将`workspace:*`写为`1.2.3`，只产出当前包一个tarball，不自动生成依赖包。临时目录已清理。该实验仅验证打包语义，不代替T17真实包/容器验收。

资料核对日期为本文日期；官方当前文档不等同于仓库锁定版本的实测证明。SQLite/MySQL是本轮模型/迁移验证范围；不据此承诺PostgreSQL运行、真实云授权或额外CPU。

## 5. 可验收阶段与不扩张范围

每份Spec均按“隔离失败证据 → 模型与控制协议 → Admin/BFF/SDK调用 → 真实浏览器/API → 当前生产镜像与文档”完成。A/B需要独立DB连接竞争测试；C需要位于仓库和pnpm workspace以外的干净消费者；D需要重启后旧会话仍失效；E需要跨权限和迟到结果测试。只跑类型或只有计划产物不算闭环。

现有[后台验证清单](ADMIN_FUNCTION_VERIFICATION.md)中已经被T18补充的Setup/媒体/Docker条目应同步实际证据，其他未验项保留。CI的MySQL历史漂移/权限快照/Auth夹具，云账号、公网与整版发布沿原变更处理，不被本计划的新增功能掩盖。

AI翻译Agent、完整备份、复杂同页微前端、实时协作编辑、版本兼容平台、配置审批/自动回滚和全站页面配置继续不纳入本轮。已有备份/云端/业务延期事实不补勾。本轮不访问用户真实凭据、不自动推送、发布或写入远程平台。
