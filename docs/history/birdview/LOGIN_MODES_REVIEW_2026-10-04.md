# Auth 登录模式源码复核（2026-10-04）

## 范围与基线

- [HTML](auth-current-20260928.html) 与[来源索引](auth-current-20260928.sources.html)。地图 `optimus-auth-pilot` 修订 19：20 个模块、29 条关系。
- 复核源码从 `b1952a5` 开始，包含此前未审查的 `64756f9` 以及后续表单动作、自定义组件生命周期和 UI 展示改动。
- 过程中另一个会话提交文档治理 `4d04653`。已比较该提交：本轮读取的 Auth 产品源码无变化，5 份规则来源的规范要求保持，交付流水及引用移到历史。最终源码/规则基准为完整提交 `4d04653705a7b280bc599f4854864ff8484e98f4`。
- 本轮只更新 `.birdview`。旧修订 17 完整保存，9 份历史活动保持原项目/mapId/修订绑定，不补造新功能的历史 `planned` 或 `editing`。

## 图的修正

| 范围 | 图中表述与已核对实现 |
| --- | --- |
| 顶层模式 | Contract/公开方法/SDK/UI 使用 `form / redirect / custom-ui`；OTP/QR 是供应商能力及可选描述，不是第四种模式 |
| 供应商 UI | 增加本地 `ExampleLogin` 示例模块。组件自己拥有字段、步骤和重试，平台容器只管理展示、事务生命期和可信交接 |
| 组件注册 | 本地组件或 React.lazy 由部署代码注册，`componentKey` 不允许 URL。缺失/异常有明确状态，不静默换 Connection |
| 事务桥 | `invoke`、`onReady`、`onCancel` 回到容器/SDK；owner 存 SDK 私有 Map，组件不取得 owner，也不直接签发平台会话 |
| 最终完成 | Driver 的已验证 identity 存服务端 Cache；只把短期票据交给客户端。`finish` 在来源和身份重验后建立平台 Session，SDK 再查询可信用户 |
| 取消/并发 | invoke/complete/cancel 共用原子事务锁；切换或卸载后的迟到结果不能完成旧登录。取消被拒绝时不声明成功 |
| 表单与展示 | FormSchema 是默认渲染工具；custom-ui 不要求使用它。顶部输入 Tab 和底部跳转 Logo 按 mode 选择，名称/slug/Logo 不提升身份信任 |

核心证据为 `login-modes.ts`、`AuthClient`、`AuthPanel`、`CustomLogin/TransactionLogin`、`createLoginUiRegistry`、Runtime `invoke/complete/cancel`、StateStore 和示例 `ExampleLogin`。未重审的 RCAM、其他供应商存储与部署模块保留原范围说明；当前证据中不引用搬走的旧验收文件作为新能力证明。

## 规则审查

当前提交的发现结果：73 份来源、648 个章节、13 条未解析引用、2 个排除项。来源发现数量不等于生效规则数量。

本轮限定 5 份来源：`AGENTS.md`、三模式指南、FormSchema 指南、Auth UI 展示指南和 RCAM 指南；选定 21 条规则。其余 68 份来源未纳入本轮语义审查。原文由编译器重新定位并查询 Git 行段历史，不手写版本；规则适用与实现验证保持分离。

来源清单、审查选择和编译结果分别在 `constraints.auth-login-modes-20261004.catalog.json`、`constraints.auth-login-modes-20261004.rules.json`、`constraints.auth-login-modes-20261004.reviewed.json`；文件变化快照为 `freshness-auth-login-modes-20261004.json`。关联文件未变不表示合规。

## 本轮验证与边界

- 地图通过 Birdview authoring 校验；当前证据与所有权路径存在。
- 9 份历史活动能找到匹配地图修订并通过结构/语义校验。历史文件路径按当时提交追溯，不改写旧事件。
- 本轮检查 HTML 的桌面/小屏展示、核心节点详情、架构/约束切换和页面脚本错误；不由 HTML 成功推断产品认证通过。
- 运行文档引用检查与 `git diff --check`，确认新增入口有效。
- 本轮未改产品实现，未重跑产品测试、数据库写入、真实云授权或短信发送。当前能力及剩余外部验收参考[Auth 指南](../docs/AUTH_ARCHITECTURE.md)和[验收指南](../docs/AUTH_ACCEPTANCE.md)，不能延用历史图的结论。

本轮完成的是既有源码与架构表达的同步。未来产品变更仍应先复核涉及模块、展示具体计划并绑定固定地图版本，实施后记录实际验证和 Git 范围。
