# Auth Provider Settings 对账（2026-10-02）

## 当前工作树

本次核对时有 5 个未提交路径：

- `packages/optimus-api/src/system/client-auth/auth-control-plane.service.ts`
- `packages/optimus-api/src/system/client-auth/onboarding/auth-managed-discovery.service.ts`
- `packages/optimus-api/src/system/client-auth/onboarding/__tests__/provider-settings.http.sqlite.spec.ts`
- `packages/optimus-ui/src/pages/auth-console/SourceManager.jsx`
- `packages/optimus-ui/src/pages/auth-console/auth-console.workflow.test.jsx`

其中前 2 个 API 文件和 2 个后台文件曾出现在已有 Provider Method Management / Provider Settings 活动的文件清单；新的 SQLite HTTP 回归测试文件没有出现在历史活动记录中。不能把它追溯归入旧活动，也不在此处伪造过去的 `planned` 或 `editing` 事件。

## 已执行检查

- Provider Settings SQLite HTTP fixture：13/13 通过。
- Auth Console workflow：7/7 通过。
- 历史 9 份 Birdview 活动均能找到相同项目、`mapId` 与地图修订，全部通过结构校验，末条事件为 `completed`。
- 当前架构图：`optimus-auth-pilot` revision 16，19 个模块、25 条关系。
- 多供应商目标图：`optimus-auth-multi-provider-target` revision 23，23 个模块、46 条关系。
- 本次没有运行完整仓库测试，也没有运行真实供应商写入或 Google 登录；验收文档明确这些边界。

## 当前行为结论

导入缺少运行时 publishable key 的 Supabase Google 草稿后：

- 配置检查返回 `runtime_publishable_key_missing`；
- 登录试验和项目发布保持禁用；
- 补齐共享运行配置后仍需真实试登录，不能把配置就绪当作登录证明；
- 重复导入复用同一 Connection，不创建重复路径；
- service role / secret key 不进入运行时配置。

本次对账只记录工作树与验证范围。若要继续改动这些未提交文件，应先以当前架构 revision 16 建立新的 Birdview 计划，明确是否纳入 Provider Settings 变更及新增测试文件。
