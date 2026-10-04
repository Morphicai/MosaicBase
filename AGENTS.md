<!-- birdview:mode:start -->
Birdview mode: on-demand
Birdview foundation: on
For every authorized coding task, even when the Birdview skill is not activated: read related implementations, callers and applicable design decisions before editing. Resolve questions from source; ask only about material unresolved choices. Keep changes focused and avoid abstractions without concrete benefit. For bug fixes, establish reproduction or concrete failure evidence; favor tests of observable behavior. Verify the original request and report actual checks and limitations honestly. When coordinating with other agents, inspect existing shared task records, record time, base commit and scope there, and clear only your own temporary claims on completion.
These foundation rules do not require reading the skill, creating a map or activity records, starting an architecture review, or requesting approval for routine authorized work. Follow the host's instruction precedence and explicit user directions. The mode below controls the architecture-map workflow only.
Use the Birdview skill only when the user explicitly invokes it through the host skill selector, names Birdview, or asks to see an architecture/change map before editing (for example: 改前先看图). Ordinary coding or feature-planning requests do not activate Birdview.
When active, first inspect existing project maps and report the reusable path or checked locations and why a new map is needed. Follow the skill to validate/reuse the map, preview it, and declare affected modules before editing.
After displaying the map and concrete change plan, wait for user confirmation before implementation. Preparing map and plan artifacts is allowed beforehand. Reuse confirmation of the same displayed plan; confirm material scope changes. Auto mode is not approval. Honor an explicit task-specific waiver.
Planning alone does not authorize code edits or fabricated activity. A one-task request overrides this mode for that task without changing this block. If the skill is unavailable, report it rather than claim its workflow ran.
This is agent guidance, not a filesystem write interceptor. Preserve all instructions outside this managed block.
<!-- birdview:mode:end -->

## 迭代期接口规则

项目尚未上线。开发中的 API、SDK 与组件接口不承担向后兼容承诺；改动接口时同步修改仓库内调用方、文档与测试，并删除仅为旧调用形式存在的端点、别名和委托层。不要为假设中的外部消费者增加兼容代码。数据迁移、密钥和身份安全仍按各自约束处理；上线前再明确稳定接口与兼容策略。

## 开发测试数据规则

项目尚未上线，历史测试数据不构成兼容要求。模型调整可以清理对应模块的旧测试数据并重建当前模型的测试基线；不要为保留旧测试配置、账号或会话增加回填、旧名称转换和运行时兼容分支。清理要明确模块范围，使用现有数据库结构管理机制，并记录实际影响。

## 文档治理

当前入口为 `docs/README.md`，维护规则见 `docs/DOCUMENTATION.md`。当前指南不追加迭代流水；TASKS 只索引未完成和延期工作。已完成变更同步主规范后归档，已替代/停止的计划保留原未完成事实。历史验收和 Birdview 版本记录不作为当前能力证明；移动文档要修正当前引用，不创建旧路径占位。接口及文档变动完成后运行 `pnpm check:docs`。
