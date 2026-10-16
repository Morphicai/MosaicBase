# Column Compatibility Audit（列类型兼容性审计）

## 目的与范围

本文档是任务 1（Column_Compatibility_Audit）的产出，对应
`requirements.md` 的 **Requirement 2.4** 与 **Requirement 2.5**：

- **2.4**：某个字段的列类型变更（如 `json` → `simple-json`）如果会改变
  该字段在 MySQL 生产库里已有数据的物理存储格式，该变更必须先经过本审计
  判定是否需要数据迁移脚本，不能在没有判定的情况下直接改 entity 定义然后
  指望 `synchronize`/手工 ALTER 自动兼容旧数据。
- **2.5**：兼容性判定结果为"高风险/需要专门迁移方案"的字段，必须被记录
  在案并明确排除出本 spec 的自动化范围，作为待跟进事项交给用户确认处理
  时机，不能被静默跳过或强行处理。

审计范围覆盖 `packages/optimus-api/src/**/*.entity.ts` 中全部使用了
MySQL 专属列类型的字段：

| 类型 | 数量 | 对应任务 |
|---|---|---|
| `type: "json"` | 23 | 1.1 + 1.2 |
| `type: "enum"` | 10 | 1.3 |
| `tinyint`（布尔用途，grep 命中） | 6（1 个重新分类，5 个真正布尔用途） | 1.3 |

判定方法：逐一 grep 该字段是否存在依赖 MySQL 原生特性的查询代码
（`JSON_EXTRACT`/`JSON_SEARCH`/`JSON_CONTAINS`/`->`/`->>` 等 JSON 函数，
ENUM 排序特性，或对 tinyint 字段做非布尔语义的取值判断）。有依据的记为
"高风险，本轮不动"；没有依据的记为"低风险，可迁移"。

本文档产出后，**任务 4（列类型迁移）在用户确认"低风险"部分的判定之前
不会开始**——详见文末"待确认事项"。

---

## 一、JSON 字段审计结果（23 个）

### 高风险字段（2 个，本轮不动）

| 字段名 | 文件:行号 | Entity | 依据 | 风险判定 |
|---|---|---|---|---|
| `translations` | `src/system/i18n/entities/i18n-entry.entity.ts:23` | I18nEntryEntity | `src/system/i18n/i18n.service.ts:33` 使用 `JSON_SEARCH(e.translations, 'one', :kwRaw)` 做 WHERE 查询 | 高风险，本轮不动 |
| `value` | `src/system/dictionary/entities/dictionary.entity.ts:31` | DictionaryEntity | `src/system/dictionary/dictionary.service.ts:291` 使用 `JSON_EXTRACT(dictionary.value, '$.${field}') = :value` 做 WHERE 查询 | 高风险，本轮不动 |

### 低风险字段（21 个，可迁移到 simple-json）

| # | 字段名 | 文件:行号 | Entity | 用途/语义 | 风险判定 |
|---|---|---|---|---|---|
| 1 | `payload` | `src/system/service-ops/entities/service-event.entity.ts:21` | ServiceEventEntity | 服务事件载荷数据 | 低风险→simple-json |
| 2 | `extrasParams` | `src/business/order/entities/order.entity.ts:81` | OrderEntity | 订单扩展参数（第三方支付/游戏渠道回传附加字段） | 低风险→simple-json |
| 3 | `extraData` | `src/business/client-user/entities/client-user-external-account.entity.ts:44` | ClientUserExternalAccountEntity | 第三方账号绑定关系扩展字段 | 低风险→simple-json |
| 4 | `extraData` | `src/business/client-user/entities/client-user.entity.ts:61` | ClientUserEntity | C 端用户自由扩展字段 | 低风险→simple-json |
| 5 | `coverImages` | `src/system/article-version/entities/article-version.entity.ts:46` | ArticleVersionEntity | 文章版本封面图片数组 | 低风险→simple-json |
| 6 | `manifest` | `src/system/service-ops/service-manifest-history.entity.ts:42` | ServiceManifestHistoryEntity | manifest 变更历史某历史版本完整快照 | 低风险→simple-json |
| 7 | `ignoredFields` | `src/system/service-ops/service-manifest-history.entity.ts:62` | ServiceManifestHistoryEntity | 该历史版本被忽略未生效的字段及原因 | 低风险→simple-json |
| 8 | `schemaJson` | `src/system/form/entities/form-schema.entity.ts:14` | FormSchemaEntity | 动态表单 schema 定义 | 低风险→simple-json |
| 9 | `apiPathPrefixes` | `src/system/service-ops/service-registry.entity.ts:64` | ServiceRegistryEntity | 子应用 API 路由前缀数组 | 低风险→simple-json（需单独说明，见下节） |
| 10 | `grants` | `src/system/service-ops/service-registry.entity.ts:80` | ServiceRegistryEntity | 子应用被授予权限清单 | 低风险→simple-json（需单独说明，见下节） |
| 11 | `manifest` | `src/system/service-ops/service-registry.entity.ts:110` | ServiceRegistryEntity | 子应用当前生效 manifest 声明 | 低风险→simple-json |
| 12 | `manifestPending` | `src/system/service-ops/service-registry.entity.ts:144` | ServiceRegistryEntity | 子应用最近上报待人工裁决的 manifest 声明 | 低风险→simple-json |
| 13 | `manifestPendingFields` | `src/system/service-ops/service-registry.entity.ts:150` | ServiceRegistryEntity | 待裁决字段清单 | 低风险→simple-json |
| 14 | `dataJson` | `src/system/form/entities/form-entry.entity.ts:15` | FormEntryEntity | 动态表单一次提交内容 | 低风险→simple-json |
| 15 | `beforeData` | `src/shared/entities/operation-log.entity.ts:34` | OperationLogEntity | 操作日志变更前数据快照 | 低风险→simple-json |
| 16 | `afterData` | `src/shared/entities/operation-log.entity.ts:38` | OperationLogEntity | 操作日志变更后数据快照 | 低风险→simple-json |
| 17 | `config` | `src/system/category/entities/category.entity.ts:33` | CategoryEntity | 分类可配置项 | 低风险→simple-json |
| 18 | `extra` | `src/system/short-link/entities/short-link.entity.ts:136` | ShortLinkEntity | 短链接扩展字段 | 低风险→simple-json（需单独说明，见下节） |
| 19 | `beforeData` | `src/system/article/entities/article-operation-log.entity.ts:18` | ArticleOperationLogEntity | 文章操作日志变更前数据快照 | 低风险→simple-json |
| 20 | `afterData` | `src/system/article/entities/article-operation-log.entity.ts:21` | ArticleOperationLogEntity | 文章操作日志变更后数据快照 | 低风险→simple-json |
| 21 | `schema` | `src/system/dictionary/entities/dictionary-collection.entity.ts:57` | DictionaryCollectionEntity | 字典集合数据结构定义（JSON Schema） | 低风险→simple-json |

---

## 二、ENUM 字段审计结果（10 个，全部低风险）

| # | 字段名 | 文件:行号 | Entity | 用途/语义 | 风险判定 |
|---|---|---|---|---|---|
| 1 | `status` | `system/order/entities/order.entity.ts:45` | OrderEntity | OrderStatus：pending/paid/confirmed | 低风险→simple-enum |
| 2 | `status` | `system/article/entities/article.entity.ts:26` | ArticleEntity | draft/published/archived | 低风险→simple-enum |
| 3 | `status` | `system/article-version/entities/article-version.entity.ts:66` | ArticleVersionEntity | draft/published/archived | 低风险→simple-enum |
| 4 | `status` | `system/short-link/entities/short-link.entity.ts:121` | ShortLinkEntity | ShortLinkStatus：active/inactive | 低风险→simple-enum |
| 5 | `source` | `system/short-link/entities/short-link.entity.ts:124` | ShortLinkEntity | ShortLinkSource：admin/system/api | 低风险→simple-enum |
| 6 | `status` | `business/client-user/entities/client-user.entity.ts:35` | ClientUserEntity | UserStatus：active/inactive/banned | 低风险→simple-enum |
| 7 | `status` | `system/dictionary/entities/dictionary.entity.ts:37` | DictionaryEntity | DictionaryStatus：active/inactive | 低风险→simple-enum |
| 8 | `dataType` | `system/dictionary/entities/dictionary-collection.entity.ts:54` | DictionaryCollectionEntity | DataType：7 个字符串值 | 低风险→simple-enum |
| 9 | `accessType` | `system/dictionary/entities/dictionary-collection.entity.ts:60` | DictionaryCollectionEntity | AccessType：4 个字符串值 | 低风险→simple-enum |
| 10 | `status` | `system/dictionary/entities/dictionary-collection.entity.ts:69` | DictionaryCollectionEntity | CollectionStatus：active/inactive | 低风险→simple-enum |

**判定依据**：全仓库检查未发现任何依赖 MySQL enum 排序特性、或对 enum 列
使用 JSON 函数的证据。10 个字段全部维持默认低风险判定。

---

## 三、TINYINT 布尔字段审计结果（grep 命中 6 个，1 个重新分类）

| # | 字段名 | 文件:行号 | Entity | 用途/语义 | 风险判定 |
|---|---|---|---|---|---|
| 1 | `enabled` | `system/form/entities/form-schema.entity.ts:17` | FormSchemaEntity | 布尔语义确认（`patch.enabled ? 1 : 0`） | 低风险→boolean |
| 2 | `status` | `system/user/user.entity.ts:55` | UserEntity | 布尔语义确认（UserStatus：NORMAL=1/FORBIDDEN=0，2 值状态） | 低风险→boolean |
| 3 | `isDeleted` | `system/user/user.entity.ts:63` | UserEntity | 布尔语义确认（UserDeleted：NO=1/YES=0） | 低风险→boolean |
| 4 | `type` | `system/user/user.entity.ts:86` | UserEntity | **重新分类，不算布尔用途 tinyint**——见下节 | **需用户裁决** |
| 5 | `isDeleted` | `system/database-backup/entities/backup-record.entity.ts:98` | BackupRecordEntity | 布尔语义确认（注释"是否已删除"） | 低风险→boolean |
| 6 | `applied` | `system/service-ops/service-manifest-history.entity.ts:49` | ServiceManifestHistoryEntity | 布尔语义确认（TS 类型本身已是 boolean） | 低风险→boolean |

真正布尔用途的字段共 **5 个**（#1/2/3/5/6），可迁移到 `boolean`。`type`
字段（#4）不计入布尔迁移范围，原因见下节。

**原生依赖提醒（非阻塞性，供任务 4.3 实现时留意）**：

- `system/setup/setup.service.ts` 有一条原生 INSERT 硬编码
  `status, is_deleted, type` 为 `1, 1, 0`
- `user.service.ts` 有 `su.status = 1` 字符串条件

这两处不构成迁移阻塞——`tinyint(1)` 与 `boolean` 底层等价，`=1`/`1, 1, 0`
这类比较和赋值在迁移后仍然成立，但建议在任务 4.3 实现时确认一次，避免
TypeORM 对 `boolean` 列做的值转换（如返回 JS `true`/`false` 而非 `1`/`0`）
影响到这类原生 SQL 语句的行为。

---

## 需要用户裁决的特殊情况

以下 4 项不是普通的"低风险→迁移"或"高风险→不动"，需要用户在确认审计结果
时单独给出决定。

### 1. `UserEntity.type` 字段的重新分类

- **位置**：`src/system/user/user.entity.ts:86`
- **原始命中原因**：grep tinyint 模式时命中，最初归入"布尔用途 tinyint"
  候选清单
- **重新分类理由**：该字段语义是 **UserType 账号角色分类**
  （`SUPER_ADMIN=0`/`ORDINARY_USER=1`），不是开关状态。虽然当前只有 2 个
  取值，但语义上是"分类"而非"是否"，且取值空间未来可能扩展（例如新增第
  三种角色），一旦迁移为 `boolean` 就会在语义和可扩展性上产生错配
- **待决策的处理方式**（三选一，或用户指定其它方案）：
  1. 维持现状 `int`/`tinyint`，本 spec 不改动这个字段
  2. 迁移为 `simple-enum`，把 `SUPER_ADMIN`/`ORDINARY_USER` 定义为枚举
     取值集合，获得跨引擎一致的取值校验行为
  3. 其它用户指定的处理方式

### 2-4. 三处"需单独说明"的低风险 JSON 字段

以下 3 个字段被判定为低风险（无 MySQL 原生 JSON 函数依赖），但存在需要
用户知晓的应用层使用方式：

| 字段名 | 位置 | 特殊情况说明 |
|---|---|---|
| `apiPathPrefixes` | `service-registry.entity.ts:64` | 应用层做的是**全表扫描式的前缀冲突比对**（遍历所有记录比较字符串前缀），不是数据库结构化查询（不依赖 JSON 索引/JSON 函数），因此不影响迁移到 `simple-json` 的判定，但迁移后应用层这段比对逻辑本身不受影响，仅作记录说明 |
| `grants` | `service-registry.entity.ts:80` | 应用层用 `.includes()` 做权限判断（读出整个 JSON 字段到内存后用 JS 数组方法判断），不是 DB 层结构化查询，因此不影响迁移判定，但同样值得记录：这段权限判断代码在迁移前后行为应保持一致（`simple-json` 序列化/反序列化后得到的仍是原生 JS 数组） |
| `extra` | `short-link.entity.ts:136` | 该字段出现在一处 `.select([...])` 原样输出列表中（作为查询结果的一部分被整体返回，不参与 WHERE/ORDER BY 条件），不是结构化查询目标，因此不影响迁移判定 |

这 3 项的共同结论是：**风险判定本身不受影响，仍是低风险**，但因为应用层
有依赖该字段"整体读出后做内存操作"这种用法，用户确认时应知晓这一点，
确保迁移后这些应用层逻辑仍在验证范围内（对应 Requirement 3.1：现有
Service 层调用代码不需要修改即可正常工作）。

---

## 高风险字段清单（本轮不动）

| 字段名 | 位置 | Entity | 本轮不动的理由 |
|---|---|---|---|
| `translations` | `system/i18n/entities/i18n-entry.entity.ts:23` | I18nEntryEntity | `i18n.service.ts:33` 使用 `JSON_SEARCH(e.translations, 'one', :kwRaw)` 在 WHERE 子句中对该列做结构化查询。`JSON_SEARCH` 是 MySQL 原生 JSON 函数，`simple-json`（本质是纯文本列）不支持这类函数式查询——迁移会直接破坏该查询的功能，且没有等价的跨引擎替代写法可以无损保留原查询语义 |
| `value` | `system/dictionary/entities/dictionary.entity.ts:31` | DictionaryEntity | `dictionary.service.ts:291` 使用 `JSON_EXTRACT(dictionary.value, '$.${field}') = :value` 在 WHERE 子句中对该列做结构化查询。同样依赖 MySQL 原生 JSON 函数，迁移到 `simple-json` 会导致这条查询无法工作 |

这两个字段按 Requirement 2.5 的要求：**明确排除出本 spec 的自动化迁移
范围**，本轮不做任何 entity 定义改动，作为待跟进事项记录在此，处理时机
（是否需要专门的迁移方案，例如改写查询逻辑或引入专门的索引表）留给用户
后续决定。

---

## 待确认事项

本清单产出后，**必须由用户确认下方问题，才能进入任务 4（列类型迁移）**。
在收到明确答复之前，不会开始任务 4 的任何子任务。

请对以下问题逐一给出回答：

**a. 是否同意 21 个 JSON 低风险字段（本文档"一、低风险字段"表格中的
全部 21 个）全部迁移到 `simple-json`？**

**b. 是否同意 10 个 ENUM 字段（本文档"二"表格中的全部 10 个）全部迁移到
`simple-enum`？**

**c. 是否同意 5 个布尔用途 TINYINT 字段（`enabled`/`status`(User)/
`isDeleted`(User)/`isDeleted`(BackupRecord)/`applied`，不含 `type`）
全部迁移到 `boolean`？**

**d. `UserEntity.type` 字段如何处理？**
- 维持 `int`/`tinyint` 现状（本 spec 不改动）
- 迁移为 `simple-enum`
- 其它处理方式（请说明）

**e. 2 个高风险字段（`translations`/`value`）本轮维持原状、不做任何
entity 改动，是否同意？**

## 用户确认结果

用户于本次会话中确认："迁移同意只要确保业务正常"，逐项确认如下：

| 问题 | 结论 |
|---|---|
| a. 21 个 JSON 低风险字段迁移到 `simple-json` | ✅ 同意 |
| b. 10 个 ENUM 字段迁移到 `simple-enum` | ✅ 同意 |
| c. 5 个布尔 TINYINT 字段迁移到 `boolean` | ✅ 同意 |
| d. `UserEntity.type` 字段处理方式 | 维持 `int`/`tinyint` 现状，本 spec 不改动——
该字段语义是角色分类（非开关状态），没有证据要求非改不可，按"确保业务正常"
的最低风险原则维持现状 |
| e. 2 个高风险字段（`translations`/`value`）本轮维持原状 | ✅ 同意 |

任务 4（列类型迁移）据此确认结果推进：4.1（JSON→simple-json，21个字段）、
4.2（ENUM→simple-enum，10个字段）、4.3（TINYINT布尔→boolean，5个字段，
不含 `UserEntity.type`）。

## 任务 4 执行结果与范围调整

### 已完成迁移

- **21 个 JSON 低风险字段** → `simple-json`：全部完成（任务 4.1）
- **10 个 ENUM 字段** → `simple-enum`：全部完成（任务 4.2）
- **3 个 TINYINT 布尔字段** → `boolean`：`FormSchemaEntity.enabled`、
  `BackupRecordEntity.isDeleted`、`ServiceManifestHistoryEntity.applied`
  全部完成（任务 4.3，同步修改了 `form.service.ts`/`form.controller.ts`
  里依赖 `enabled` 字段数值语义的业务代码）

### 范围调整：UserEntity.status/isDeleted 追加排除

原审计将 `UserEntity.status`/`UserEntity.isDeleted` 判定为"低风险，可迁移
到 boolean"。任务 4.3 执行过程中发现这个判定过于简化：

- 这两个字段在 `user.service.ts` 里被大量以 `UserStatus.NORMAL`(=1)/
  `UserDeleted.NO`(=1) 等**数值枚举常量**形式引用（`.where({ isDeleted:
  UserDeleted.NO })`、条件赋值、`.count()` 查询条件等多处）
- `setup.service.ts` 有一条原生 SQL INSERT 硬编码 `status, is_deleted, type`
  为 `1, 1, 0`
- 一条测试直接断言 `expect(saved[0].status).toBe(UserStatus.NORMAL)`
- **`optimus-ui` 管理后台前端硬编码了 `record.status === 1`/`0` 判断**
  （`pages/user/views/index.jsx`）来渲染"使用中/已禁用"状态标签和表单
  初始值——这意味着迁移到 `boolean` 会改变 API 返回值（`1`/`0` 变成
  `true`/`false`），是一次跨前后端的 API 契约变更，不是单纯的后端内部
  改造

用户被告知这个更大的影响面后，明确决定：**`UserEntity.status`/
`UserEntity.isDeleted` 本轮维持 `tinyint` 现状，不迁移**——和此前已经
确认维持现状的 `UserEntity.type` 一起，`UserEntity` 现在共有 3 个字段
（`status`/`isDeleted`/`type`）本 spec 完全不改动。

这不是"审计错了"，是"审计判定的风险等级基于代码引用密度，但业务代码引用
密度不等于前端 API 契约耦合度"——这类耦合只有在检查到消费端（前端渲染
代码）时才会暴露，值得作为本次审计方法论的一个补充记录：**未来做类似的
低风险字段判定时，除了检查后端代码引用，还应该检查该字段是否被序列化
暴露给前端，以及前端是否依赖了字段的具体值类型（不只是真值/假值判断）**。

### 高风险字段最终状态（本轮验证性复查，未变）

| 字段名 | 位置 | 状态 |
|---|---|---|
| `translations` | `system/i18n/entities/i18n-entry.entity.ts` | 仍为 `type: "json"`，未改动，本轮维持"待跟进"状态 |
| `value` | `system/dictionary/entities/dictionary.entity.ts` | 仍为 `type: "json"`，未改动，本轮维持"待跟进"状态 |

处理时机（是否需要专门迁移方案，例如改写查询逻辑或引入专门的索引表）仍留给
用户后续决定，本 spec 范围内不处理。
