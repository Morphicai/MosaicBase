# Birdview · 架构与方案入口

[无头基座目标架构](headless-foundation-target.html)为2026-10-17首版简化目标图：Shell提供/组装MF、SDK统一MF交付，管理器只登记/选择/加载，后台保存当前条目和应用映射；版本/兼容/依赖图/发布和实例治理后续。数据为[architecture-headless-foundation-target.json](architecture-headless-foundation-target.json)，mapId=`mosaic-headless-foundation-target`，修订9；见[架构](../openspec/changes/archive/2026-10-17-headless-capability-foundation/architecture.md)、[设计](../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md)及[C端拆分](../openspec/changes/archive/2026-10-17-headless-capability-foundation/client-decomposition.md)。目标尚未实现，新增责任以方案为依据。

对应[来源索引](headless-foundation-target.sources.html)与8条定向审查规则只覆盖本方案相关本地指令；不是全仓约束清单。代码基准为`e33fb12`，需求与方案含未提交工作，实施验证未执行。以下Auth地图与活动保留历史版本及原绑定。

[微代码原型](../openspec/changes/archive/2026-10-17-headless-capability-foundation/prototype/README.md)演示真实双端MF、默认替换、增加SDK与应用隔离，[原型评审](../openspec/changes/archive/2026-10-17-headless-capability-foundation/prototype-review.md)说明已验证及未验证范围。它是独立设计实验，不改变本图正式能力未交付的状态。

> 更新：2026-10-04。按需模式；地图和活动是 Agent 声明的文件快照，查看器不监听编辑过程。当前能力以[文档入口](../docs/README.md)、[Auth 指南](../docs/AUTH_ARCHITECTURE.md)和源码核对。

## 从哪里看

| 入口 | 用途 |
| --- | --- |
| [Auth 已审查源码图](auth-current-20260928.html) | 修订 19，固定源码 4d04653；三种登录模式、本地供应商组件及可信完成交接 |
| [历史 Auth Broker 目标架构](auth-multi-provider-target.html) | 保留修订 23 的 Broker 目标；其中管理 OAuth／试登录安排已被当前默认接入设计替代，后续需求应再核对最新文档 |
| [Provider Method Management 活动](activity-auth-provider-method-management.html) | 实例配置、方法发布、试登录与管理台闭环 |
| [Better Auth OIDC 活动](activity-better-auth-oidc-pilot.html) | 独立 Better Auth OIDC 服务试点；Google 真实验收另列 |
| [多路径 UI 试点](auth-ui-multi-method-plan.html) | 展示方案、用户确认后实施、多路径浏览器验证与结果 |
| [跨标签竞态修复](auth-session-race-plan.html) | SDK 请求竞态的确认范围、修复前失败、修复后结果 |
| [2026-09-28 文件对账](RECONCILIATION_2026-09-28.md) | 当时工作树与声明文件清单的对照；不代表今天的状态 |
| [2026-10-02 Provider Settings 对账](RECONCILIATION_2026-10-02.md) | 当前未提交 Provider Settings 改动、活动归属与定向回归结果 |
| [2026-10-03 当前图刷新](REFRESH_2026-10-03.md) | 修正失效源码引用与旧发布规则，说明新规则快照和本轮检查边界 |
| [2026-10-04 登录模式复核](LOGIN_MODES_REVIEW_2026-10-04.md) | 接入此前并行完成的三模式实现；规则和文档基准更新，历史版本绑定保持原样 |

用浏览器打开 HTML 可交互查看；编辑器打开会显示源码。当前图的数据是
[architecture-auth-current-20260928.json](architecture-auth-current-20260928.json)，
目标图的数据是 [architecture-auth-multi-provider-target.json](architecture-auth-multi-provider-target.json)。
当前 Broker 活动使用目标图的历史修订绑定；不要把旧活动重新绑定到新修订。
集成约束页的 `*.sources.html` 是来源索引，分享主图时应一起提供。来源原文按项目内部资料使用。

当前来源、审查选择与编译结果分别为 `constraints.auth-login-modes-20261004.catalog.json`、
`constraints.auth-login-modes-20261004.rules.json`、`constraints.auth-login-modes-20261004.reviewed.json`。
固定源码提交 `4d04653705a7b280bc599f4854864ff8484e98f4`，仅从 5 份来源选定 21 条规则，
不构成全项目规则清单或实现合规证明。修订 17 已保留为独立 JSON，旧活动不改绑。
`freshness-auth-login-modes-20261004.json` 记录渲染时关联文件的变化；新任务先比较
`project.revision` 与待修改源码，复查涉及部分再使用图。历史验收与活动只代表当时范围。

## 平时怎么调用

在当前项目的 Agent 会话中显式调用 Birdview；例如：

```text
$birdview 复用 docs/history/birdview/architecture-auth-current-20260928.json，
对照当前源码核对 C 端 Auth 架构和约束，更新预览；不改产品代码。
```

编码任务说明要完成的行为：

```text
$birdview 在实现这项 Auth 需求前，展示涉及模块、具体文件、适用约束与验证计划。
确认计划后，记录实际实施和检查结果。
```

项目 `AGENTS.md` 当前是 `on-demand`：普通编码任务不自动画图。
主动调用后，Birdview 要求先展示具体方案并取得确认；同一确认范围内不重复确认。
Skill 位于本机 `~/.agents/skills/birdview`，当前为 v0.3.1；仓库只保存项目规则和产物，
换机器需安装完整技能及依赖。它使用调用它的 Agent／模型，不单独提供模型额度。

## 每次变更的记录约定

1. 先读已有 JSON 与源码，复核任务涉及部分，沿用稳定模块 ID。当前实现与未实现目标分别说明。
2. 地图内容改变就递增修订号。新任务的活动文件固定绑定该修订；保留历史地图，不能让旧事件改绑新图。
3. 展示 `planned` 的范围、文件和检查方法；获得对该方案的确认后记录 `editing`。
4. 运行检查时记录 `verifying`；只把实际执行过的命令和结果写入 `checks`，最后记录终态。
5. 对照 Git 实际改动与本任务声明范围。未归属文件写入 `unmappedFiles`，不为消除提示编造归属。
6. 重新生成 HTML 并在浏览器刷新。活动页的并排对照是架构与任务范围，不是两个版本的架构差异。

确定性脚本的调用示例（在项目根目录运行）：

```sh
node ~/.agents/skills/birdview/scripts/validate.mjs \
  docs/history/birdview/architecture-auth-session-race-plan.json \
  docs/history/birdview/activity-auth-session-race-plan.jsonl --authoring

node ~/.agents/skills/birdview/scripts/render.mjs \
  docs/history/birdview/architecture-auth-session-race-plan.json \
  docs/history/birdview/auth-session-race-plan.html \
  docs/history/birdview/activity-auth-session-race-plan.jsonl \
  --constraints docs/history/birdview/constraints.auth-session-race-plan.reviewed.json \
  --repo "$PWD"
```

`--repo` 核对有基准和实现关联的约束文件变化。没有这些关联时保持未核实；文件未变也不能证明合规。
约束发现脚本读取已提交的 HEAD，工作树中新增或修改的规则必须另行审查，不能假定已进入来源清单。

## 使用边界

- 适合有架构边界、跨模块影响或需要评审的任务；复用地图做局部更新，维持按需模式。
- 结构校验不证明架构事实、实际修改范围或历史测试真实执行。后续产品提交不会自动生成活动；源码审查、Git 对账和实际测试仍是交付依据。
- 未测量相对普通工作流的 token、工时和缺陷率。试点的具体结果保留在对应活动/复核记录中，不延用为当前能力证明。
- Fixture、真实本地服务与真实供应商授权各有证据边界；后续验证参考[Auth 验收指南](../docs/AUTH_ACCEPTANCE.md)。
