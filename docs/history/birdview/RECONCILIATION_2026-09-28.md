# Auth 试点对账（2026-09-28）

## 范围与方法

- 基准提交：`195c7b5b62494348486c93f6b600dd3ee31c33f2`；工作树含尚未提交的 Auth、迁移和文档改动。
- 当前事实图：`architecture-auth-current-20260928.json`，地图 `optimus-auth-pilot` 修订 9；渲染页为 `auth-current-20260928.html`。
- 对照 `git status --porcelain=v1 -uall` 的路径与三份 Birdview 活动记录所有 `planned` / `editing` 事件中的文件路径。排除 Birdview 产物与项目 `AGENTS.md`。这只检查**文件是否曾被声明**，不检查声明时间、改动内容或任务归属。
- 修订 9 校正了已删除的 Portal 组件目录所有权，并把现有 `AuthDialog.tsx` 归入 Portal Auth；旧修订和活动记录保留原样。

## 对账结果

| 项目 | 结果 |
| --- | ---: |
| 当前改动文件 | 151 |
| 曾出现在三份活动记录的计划或编辑文件清单中 | 140 |
| 没有出现在上述清单中 | 11 |
| 三份活动记录的最终阶段 | 均为 `completed` |

未被上述活动文件清单覆盖的路径：

| 范围 | 路径 |
| --- | --- |
| Auth 运行与配置 | `packages/optimus-api/.env.example`；`packages/optimus-api/src/main.ts`；`packages/optimus-api/src/system/client-auth/client-auth.module.ts`；`packages/optimus-api/src/system/client-auth/onboarding/auth-managed-discovery.service.ts` |
| 旧键清理 | `packages/optimus-api/src/system/client-auth/default-client-key-compatibility.service.ts`；`packages/optimus-api/src/system/client-auth/__tests__/default-client-key-compatibility.service.spec.ts`；`packages/optimus-api/src/migrations/1733400000000-RemoveUnusedLegacyAuthTopology.ts` |
| Portal | `packages/optimus-next/src/components/layout/AuthDialog.tsx` |
| 需求与设计 | `docs/AUTH_MULTI_PROVIDER_DESIGN.md`；`openspec/changes/portal-auth-consumption/specs/auth-sdk/spec.md`；`openspec/changes/portal-auth-consumption/specs/auth-ui/spec.md` |

这 11 个路径不是自动认定的越界修改。Birdview 不观察真实编辑过程，也没有记录这些文件各自的编辑时间或责任任务；有些内容可能属于活动完成后的独立工作。不能为了让清单看起来完整而追溯伪造 `planned` 事件。

## 当前状态边界

- 当前事实图反映独立 Auth SDK、共享 Auth UI、Portal SSR、平台会话与现有 Provider Runtime。`docs/AUTH_MULTI_PROVIDER_DESIGN.md` 是下一阶段目标设计，尚未并入当前实现图。
- 现有活动记录中的测试结果属于记录当时的执行声明，本轮未重新运行 Auth 产品测试。`portal-auth-consumption` 的真实 Google 授权码回调验收仍未完成；PostgreSQL 主服务 CLI 仍有 Entity 类型阻断。
- 约束来源目录采集自基准提交的 `HEAD`；`AGENTS.md`、`CLAUDE.md` 和 Auth 文档在当前工作树的未提交变化没有进入该来源快照。规则页明确只含已审查的部分规则，不能视为当前工作树的完整约束或合规证明。
- 当前事实图修订 9 只复核了本轮 `constraintDiscovery.checkedPaths` 中列出的 17 个路径；其余模块证据沿用修订 8 的已审查快照。具体路径仍须在下一次相关变更前复核。

## 本轮验证

- Birdview `validate.mjs --authoring`：15 模块、18 关系、0 错误、0 警告。
- Birdview 约束清单重新编译：6 条规则；实现核验状态仍为 `unverified`。
- HTML 渲染成功；在 1600 × 1000 的 Chromium 视口检查了架构、约束切换和页面脚本错误，未见脚本错误。

下一次以多供应商设计实施具体任务时，应先基于修订 9 建立**该任务**的计划活动图，列出预计文件、约束和验证，再在实施后与 Git 实际改动对账。不要把当前完成的三份历史活动记录重写为新的计划。
