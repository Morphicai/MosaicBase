# Mosaic 内容引擎公共化架构评审

2026-12-22 · 设计评审 · 首批消费者为 Mosaic CMS 和 Commerce

**建议批准共享字段规则与编辑组件，完整存储引擎适配暂缓。** 以一次“编辑洁牙卡详情”为首个跨应用用例。两个应用对同一字段给出一致的校验、语言回退和公开结果。商品运营仍在 Commerce 内保存和发布，商品成交依赖本地可验证的发布版本。

## 抽取前基线与证据

| 已核对的实现 | 对公共化的影响 |
| --- | --- |
| [公共契约](../../../../packages/content-contract/src/types.ts) 定义 collection、richText、media、multiple、草稿、快照和完整 ContentEngine。[根入口](../../../../packages/content-contract/src/index.ts) 还导出依赖 node:assert 的 [conformance](../../../../packages/content-contract/src/conformance.ts) | 类型声明不能证明运行时支持。先提供浏览器安全入口和独立测试入口，兼容既有导入。仓库源码检索未发现其他包按包名直接消费 |
| [Core ContentEngine](../../../../packages/core/src/system/content-engine/content-engine.service.ts) 管理 Payload 初始化、数据库会话和事务。[站点](../../../../packages/core/src/system/site/site-content.store.ts) 与 [译文](../../../../packages/core/src/system/i18n/i18n-store.ts) 已复用 | 这是 Core 内部的基础设施。同名公共接口要求 registerModel、saveDraft、publishEntry 等领域操作，现有类无法直接代入 |
| [运行时模型](../../../../packages/core/src/system/managed-content/managed-content.types.ts) 使用 multiple、textarea、select 和分类型媒体。[校验](../../../../packages/core/src/system/managed-content/managed-content.definition.ts) 引入 Node 和元数据逻辑。[记录引擎](../../../../packages/core/src/system/managed-content/managed-content.engine.ts) 提供显隐和修订 | 需适配字段、保留约束。显隐无法单独保证已发布内容与编辑草稿隔离 |
| [字段控件](../../../../packages/mosaic-admin/src/components/content-field-control.tsx)、[富文本编辑器](../../../../packages/mosaic-admin/src/components/editor/rich-editor.tsx)、[媒体选择器](../../../../packages/mosaic-admin/src/components/media-picker.tsx) 依赖 Admin 上下文或 Next 路由 | 提取受控视图，应用注入语言与操作。复用 [文章清理规则](../../../../packages/core/src/system/article/utils/content-safety.ts) 时保留服务端执行 |
| [商品字段表单](../../../../packages/order-service/admin-app/src/catalog-fields.jsx) 已复用元数据视图。[目录服务](../../../../packages/order-service/src/business/commerce/commerce-catalog.service.ts) 自管修订、引用和展示资料 | 保留现有领域入口，渐进替换重复字段处理。商品和 CMS 记录各自只有一个写入方，符合 [内容引擎规范](../../../specs/content-engine/spec.md) |

## 分层与依赖方向

以下包与入口为目标设计。箭头表示编译依赖，虚线表示应用在运行时注入能力。

```mermaid
flowchart TB
  Admin["CMS Admin / Next.js"] --> UI["content-ui · React 受控视图"]
  Vite["Commerce / React + Vite"] --> UI
  Admin -.->|语言、媒体、引用| UI
  Vite -.->|语言、媒体、引用| UI
  UI --> Rules["content-engine · 纯字段规则"]
  Core["Core 领域服务"] --> Rules
  Order["Commerce 领域服务"] --> Rules
  Core --> Server["content-engine/server · 富文本清理与引用核验编排"]
  Order --> Server
  Server --> Rules
  Rules --> Contract["content-contract · 类型与错误"]
  Core --> Payload["Core 本地适配 · Payload"]
  Order --> DB["商品本地适配 · TypeORM"]
```

| 层 | 可共享能力 | 消费约束 |
| --- | --- | --- |
| L0 数据契约 | 模型、字段、值、错误路径、修订、引用和能力描述 | 浏览器入口只含可序列化结构和通用错误。测试工具单独导出 |
| L1 纯规则 | 字段规范化、定义兼容性、草稿与发布校验、语言选择、公开字段筛选 | 可在浏览器与服务端执行。输入显式携带语言、模式和经过授权的引用结果。禁止访问网络、数据库、Node 内置模块和框架上下文 |
| L2 并列的 UI 与服务端能力 | UI 提供设计器、动态表单、媒体与富文本控件。服务端提供 HTML 清理、引用解析编排、生成公开值 | UI 只收定义、值、错误和回调。服务端通过调用方提供的解析器校验归属与可见性。两者独立打包 |
| L3 应用与适配 | 每个应用组装依赖，决定 App、操作者、权限、可用字段、发布策略、缓存与事务 | Core 管内容记录，Commerce 管商品类型、目录、销售、发布和成交快照。跨应用访问媒体和元数据使用已授权接口 |
| L4 对外交付 | 复用公开数据格式和渲染规则 | Admin、店铺及 SDK 调用领域 API，仅买家可见的投影进入公开响应。店铺无需加载编辑器 |

按需消费。只读应用使用领域 SDK。只需要表单的应用引入 UI 和规则。自管内容的服务使用规则与服务端入口。只有承诺完整模型、预览和发布语义的适配器才实现完整 ContentEngine。

## 消费者如何接入

以下示例展示拟议调用语义，具体导出名待首个实现确定。

```tsx
// CMS 与 Commerce 在各自的页面中提供字段映射和授权操作
<ContentForm
  fields={approvedFields}
  value={draft}
  locale={locale}
  errors={fieldErrors}
  onChange={setDraft}
  pickMedia={pickAuthorizedMedia}
  resolveMetadata={lookupVisibleMetadata}
/>
```

```ts
// 商品服务从已授权上下文加载定义，客户端只提交值与预期修订
const model = await catalog.loadModel(scope, productId)
const values = validateFields(model, input.values, { mode: "publish", locales })
const safe = await prepareForPublication(values, scopedResolvers)
return catalog.publishIfCurrent(scope, productId, safe, input.expectedRevisions)
```

1. **CMS** 先把生效定义映射为公共字段。集合 multiple 对应 collection，字段多值 multiple 另行处理。textarea 对应 longText，select 对应 enum 并保留选项标签。媒体保留种类、数量和顺序。链接、字段标签、长度和元数据引用需显式保留，缺少无损映射时继续走原控件。原记录接口处理权限和保存。
2. **Commerce** 分类建议类型，商品保存实际类型。服务端按 App 返回生效结构和商品草稿，运营填写图文。前端预检提供即时反馈，服务端重验字段、资源与权限。保存草稿只更新本地草稿，预览绑定确切修订，发布只接受预览过的版本。
3. **发布与读取** 外部资源检查在短事务前完成。事务内复核商品、类型、草稿、销售修订和停售状态，按命令身份幂等写入发布版本并切换指针。公开读取按最新公开规则和引用资格裁剪。资源授权失效时隐藏受影响内容，保留可用文字。原单按成交快照履约。
4. **新增业务** 例如课程服务只需声明课程字段、语言及资源访问方式，提供本地修订与发布操作。课程购买权限和学习进度留在课程服务。若直接采用 CMS 托管，则调用 CMS 领域接口并沿用其记录生命周期。

## 关键反例和验证门槛

直接要求所有服务实现完整 ContentEngine 会引入错误承诺。现有一致性用例允许带点的模型键和可筛选的文本、数字。Core 当前的键格式以及仅允许公开共享枚举筛选的规则会拒绝它们。公共接口的 runTransaction 提供事务对象，但内容写方法没有显式事务参数。接入前需证明写入确实加入调用方事务且异常可以整体回滚。

本次执行 `pnpm --filter @mosaic-base/content-contract test`，1 项测试通过。该 [测试](../../../../packages/content-contract/src/__tests__/content-contract.test.ts) 使用内存模拟适配器。实际数据库事务、跨 App 隔离、双端构建和真实商品发布仍待验证。

| 顺序 | 通过标准 | 失败时的处理 |
| --- | --- | --- |
| 1 契约与规则 | 两个应用运行同一组定义和值用例，包含旧键、缺译、私有字段和未知类型。旧模型读取结果逐字段比对 | 保留旧路径，记录不可映射字段，禁止静默降级 |
| 2 UI 与服务端 | Next 与 Vite 独立构建。浏览器产物隔离 Node、测试工具和其他宿主路由。双端校验一致，服务端清理危险 HTML | 按字段切回原控件，保留旧值 |
| 3 商品试点 | 洁牙卡双语图文、图集重排、并发改稿、撤权、CMS 记录接口离线、Mock 付款及退款通过 | 按 App 回退，冻结新版写入，核对已发布资料与停售状态 |
| 4 完整适配评估 | 第二个独立业务确需完整发布模型时，以真实数据库验证幂等、回滚、固定预览、修订和授权 | 保持按能力接入，继续沿用领域事务 |

## 首轮实现复核（2026-12-22）

[公共规则包](../../../../packages/content-engine/src/index.ts) 已导出五个函数。Core 的 [模型检查](../../../../packages/core/src/system/managed-content/managed-content.definition.ts) 和 [语言取值](../../../../packages/core/src/system/managed-content/managed-content.values.ts) 与 Commerce 的 [目录服务](../../../../packages/order-service/src/business/commerce/commerce-catalog.service.ts) 和 [元数据校验](../../../../packages/order-service/src/business/commerce/commerce-shared-metadata.ts) 已实际调用。此前关于无消费方的结论仅适用于抽取前。规则包通过类型导入依赖契约，两端继续使用本地字段定义。

| 优先级 | 观察与影响 | 验收依据 |
| --- | --- | --- |
| P0 | Commerce 的 saveCategory 只用 fieldChange 和 addedRequiredField 判定不兼容，两者都未检查私有转公开。buyerListing 使用当前分类的公开字段投影旧资料。Core 的 activationConflict 有单独保护。静态检查发现历史私有值可能被直接公开，尚未在运行环境复现 | 有引用时默认拒绝直接放宽，收紧权限即时生效。移除再恢复、翻译和共享引用也要覆盖 |
| P0 | [完整契约](../../../../packages/content-contract/src/types.ts) 使用 kind，新增 ContentFieldRules 使用 type: string。两者只在部分类型上可直接对应。五个纯函数没有统一选项、媒体约束和查询权限 | 两个适配器运行同一批样例，逐字段验证无损转换。未知类型明确拒绝或保留旧控件 |
| P1 | [包入口](../../../../packages/content-contract/package.json) 按 browser 条件切换，默认根入口仍含 Node 测试工具。esbuild 冒烟不能证明 Next 和 Vite 的类型与运行时解析一致 | 前端使用明确的浏览器入口，Node 测试使用 conformance。干净构建并检查客户端依赖图 |
| P1 | 当前买家列表按商品读取分类和渠道，listPublicCategories 还经由完整列表投影。直接加入富文本与图集会放大列表成本 | 新增详情按需读取，分类查询避免解析正文与图集，保留旧 SDK 可见字段和可售过滤 |

复核重跑公共契约 1 项和规则包 4 项通过。此前服务测试与类型检查的范围见 [任务记录](tasks.md)。完整存储适配依旧按第二个业务的实际需求评估。
