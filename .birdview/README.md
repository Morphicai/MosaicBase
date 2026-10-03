# Birdview · Auth 试点入口

> 更新：2026-10-03。按需模式；地图和活动是 Agent 声明的文件快照，查看器不监听编辑过程。

## 从哪里看

| 入口 | 用途 |
| --- | --- |
| [Auth 已审查基线](auth-current-20260928.html) | 地图修订 17，固定源码 a3cd6b8；已复核接入、发布与 FormSchema/challenge，后续变化在页面提醒复查 |
| [历史 Auth Broker 目标架构](auth-multi-provider-target.html) | 保留修订 23 的 Broker 目标；其中管理 OAuth／试登录安排已被当前默认接入设计替代，后续需求应再核对最新文档 |
| [Provider Method Management 活动](activity-auth-provider-method-management.html) | 实例配置、方法发布、试登录与管理台闭环 |
| [Better Auth OIDC 活动](activity-better-auth-oidc-pilot.html) | 独立 Better Auth OIDC 服务试点；Google 真实验收另列 |
| [多路径 UI 试点](auth-ui-multi-method-plan.html) | 展示方案、用户确认后实施、多路径浏览器验证与结果 |
| [跨标签竞态修复](auth-session-race-plan.html) | SDK 请求竞态的确认范围、修复前失败、修复后结果 |
| [2026-09-28 文件对账](RECONCILIATION_2026-09-28.md) | 当时工作树与声明文件清单的对照；不代表今天的状态 |
| [2026-10-02 Provider Settings 对账](RECONCILIATION_2026-10-02.md) | 当前未提交 Provider Settings 改动、活动归属与定向回归结果 |
| [2026-10-03 当前图刷新](REFRESH_2026-10-03.md) | 修正失效源码引用与旧发布规则，说明新规则快照和本轮检查边界 |

用浏览器打开 HTML 可交互查看；编辑器打开会显示源码。当前图的数据是
[architecture-auth-current-20260928.json](architecture-auth-current-20260928.json)，
目标图的数据是 [architecture-auth-multi-provider-target.json](architecture-auth-multi-provider-target.json)。
当前 Broker 活动使用目标图的历史修订绑定；不要把旧活动重新绑定到新修订。
集成约束页的 `*.sources.html` 是来源索引，分享主图时应一起提供。来源原文按项目内部资料使用。

修订 17 的规则来源为 `constraints.auth-current-20261003.catalog.json`，审查选择为
`constraints.auth-current-20261003.rules.json`，编译结果为
`constraints.auth-current-20261003.reviewed.json`。它们固定在源码提交
`a3cd6b8265535384801aaabe6dc1c60f9d9f6e48`：仅从 4 份来源审查了 18 条规则，
不构成全项目规则清单或实现合规证明。旧图修订 16 已保存为独立 JSON，活动记录不改绑。
复核期间并行提交了 `64756f9`（供应商自有 UI 登录等），尚未纳入此基线；
`freshness-auth-current-20261003.json` 记录渲染时的文件变化。新任务先比较
`project.revision` 与待修改源码，复查涉及部分后再使用这张图。

## 平时怎么调用

在当前项目的 Agent 会话中显式调用 Birdview；例如：

```text
$birdview 复用 .birdview/architecture-auth-current-20260928.json，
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
  .birdview/architecture-auth-session-race-plan.json \
  .birdview/activity-auth-session-race-plan.jsonl --authoring

node ~/.agents/skills/birdview/scripts/render.mjs \
  .birdview/architecture-auth-session-race-plan.json \
  .birdview/auth-session-race-plan.html \
  .birdview/activity-auth-session-race-plan.jsonl \
  --constraints .birdview/constraints.auth-session-race-plan.reviewed.json \
  --repo "$PWD"
```

`--repo` 核对有基准和实现关联的约束文件变化。没有这些关联时保持未核实；文件未变也不能证明合规。
约束发现脚本读取已提交的 HEAD，工作树中新增或修改的规则必须另行审查，不能假定已进入来源清单。

## 试点结果与使用判断

- 多路径 UI 试点完成了计划、确认、实施、验证及终态的闭环；具体结果在其活动页。
- 跨标签失效竞态用相同脚本验证修复前 `1 request / authenticated`、修复后 `2 requests / anonymous`。
  新增 3 项可控并发回归修复前失败、修复后通过，SDK 合计 13 项通过；依赖构建和 Portal fixture 通过。
- 2026-10-01 核对九份活动文件：均能找到相同项目、mapId 和修订的地图，全部通过 Birdview 校验，末条记录为 `completed`。其中 Provider Method Management、Auth Broker 基础、Better Auth OIDC 和 Supabase 管理 OAuth 均已记录真实开发检查；真实外部 Google Social 回调仍单独保持未验收。
  校验的是记录一致性，不证明每项历史命令真正运行，也不把其测试结果延用到今天的代码。
- 上一条是当时记录。2026-10-03 复核仍有 9 份活动且版本绑定有效；最近的 inspection、FormSchema 和 challenge 功能没有因此自动生成新活动。当前外部认证验收须按最新 `docs/AUTH_ARCHITECTURE.md` 和对应供应商记录判断，不能延用旧图的笼统结论。
- 2026-09-28 对账曾发现 11 个变动文件未出现在当时三份活动的计划／编辑清单中。
  这是 Git 对照得到的结果，Birdview 本身没有自动发现或拦截它们。
- 未统计与普通工作流对照的 token、工时或缺陷率；这些试点不能证明编码正确率提高。

建议继续用于有明确架构边界、跨模块影响或需要评审的任务，并复用已有地图做局部更新。
当前维持按需模式；源码检查、Git 对账和实际测试仍是交付依据。
