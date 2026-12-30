## MODIFIED Requirements

### Requirement: 内置能力 ID 保留且不能覆盖

平台 SHALL 在业务发布前预留官方 MF 容器名、整个 `mosaic.*` 命名空间和内置 ID，包括 `mosaic.shell`、`mosaic.http`、`mosaic.locale`、`mosaic.storage`、`mosaic.auth`、`mosaic.site.config`、`mosaic.i18n`、`mosaic.content.articles`、`mosaic.content.dynamic`、`mosaic.navigation`、`mosaic.content.entries`、`mosaic.commerce.buyer`。仅可信发行入口能增加或切换内置发行；业务账号和常规后台不得抢占、改名、覆盖、停用或删除。

#### Scenario: 尚未导入内置时抢注
- **WHEN** 平台首次启动尚未导入 `mosaic.content.articles`，业务发布方尝试抢注同名能力
- **THEN** 请求因保留 ID 被拒，而不是因为当前数据库恰好有一行记录

#### Scenario: 常规后台无法替换内置
- **WHEN** 常规后台操作者尝试修改 `mosaic.auth` 的地址、替换主体、停用或删除
- **THEN** UI 不提供相应入口；直接调用管理 API 也被拒绝，原配置保持

#### Scenario: 平台发行升级与回退
- **WHEN** 可信平台发行引入相容且已验证的官方 `mosaic.auth` 新版本，随后执行受控回退
- **THEN** 始终只能使用该内置能力的官方已验证版本；业务发布方不能通过贴相同版本号来参与切换

#### Scenario: 扩展试图占用平台容器名
- **WHEN** 扩展使用合法的自有能力 ID，但产物的 MF 容器名冒用已预留的官方名称
- **THEN** 平台拒绝发行生效，不改变任何内置记录

### Requirement: 扩展命名空间与平台保留名分离

业务能力 SHALL 使用 `app.<appKey>.<capability>`，MF 包亦使用该命名空间。内置能力和业务能力分别解析；消费者显式使用所需 ID。

#### Scenario: 业务文章扩展
- **WHEN** 应用发布自己的 `app.editor-tools.articles`
- **THEN** 该能力不覆盖内置的 `mosaic.content.articles`。

## ADDED Requirements

### Requirement: 官方能力目录与配套切换

可信发布方 SHALL 将 shell、auth、content、commerce 四个官方发布方从 platform 前缀迁至 mosaic 前缀。Shell 启动项单独加载。完整目录 SHALL 有 12 个 Browser 与 10 个 Node 标识，仅存储与买家能力限 Browser。Commerce 可选，目录与实际激活状态分列。导航语义切换与 MF 标识切换 SHALL 可以分别回滚。

#### Scenario: 旧页面与新发布并存

- **WHEN** 导航契约已升级，随后管理员切换官方命名并重新启动宿主
- **THEN** 新 SSR 与 Browser 使用同修订的匹配制品，旧文档使用已固定的旧投影直到刷新。拒绝混用不同契约或修订，回滚恢复配套宿主、注册记录和制品

#### Scenario: 业务发布保留命名空间

- **WHEN** 业务发布方使用 mosaic 前缀提交任意发布方或未在用的能力名
- **THEN** 发布被拒绝，已有 app 命名空间、权限及启用状态保持不变

#### Scenario: 延迟启动跨越切换或回滚

- **WHEN** Shop 或 Checkout 收到 HTML 后延迟启动，期间全局 MF 命名已切换或回退
- **THEN** 取得与文档配套的投影或在安全条件下刷新恢复。不得无限刷新、重复提交交易或将不兼容的投影交给 Shell
