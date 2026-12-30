## MODIFIED Requirements

### Requirement: 通用品牌与固定导航

官网通用品牌名称与 Logo SHALL 来自站点配置。Admin 的「站点 → 导航菜单」SHALL 保存有序的公开页头菜单，每项提供名称和链接。站内路径、批准的 Mosaic 入口和 HTTPS 外链 SHALL 成为有效链接。默认站点与消费公开 Site SDK 菜单的应用 SHALL 按保存顺序显示同一份菜单。尚未保存菜单时，默认站点的页头 SHALL 沿用实际可达的已注册入口路径派生菜单，页脚 SHALL 保持既有入口规则。站点 SHALL 区分尚未配置与已保存的空菜单。应用 SHALL 维护其内部导航。

Mosaic MCP SHALL 通过模型 `builtin.site.navigation` 的 `_singleton` 记录读写与 Admin 共用的菜单。读写 SHALL 分别检查 `platform:site:read`、`platform:site:write` 和调用者当前的文档读写权限。更新 SHALL 传入当前 revision 和完整有序列表。

#### Scenario: 通过 MCP 保存站点菜单
- **WHEN** 有站点写授权和文档写权限的用户通过 MCP 更新菜单，且 revision 匹配
- **THEN** Admin 和公共 Site SDK 读回已保存的菜单，MCP 返回新 revision。

#### Scenario: 站点菜单被并发修改
- **WHEN** Admin 或 MCP 已更新菜单，调用者再用旧 revision 保存
- **THEN** 更新返回 `SITE_MENU_CHANGED`，已保存菜单保持原样。

#### Scenario: 修改品牌后生效
- **WHEN** 已公开的品牌配置更新
- **THEN** 默认站点显示更新后的名称和 Logo。

#### Scenario: 站点内部链接保持语言
- **WHEN** a Zone registers only a route requiring parameters and the site uses default navigation
- **THEN** the default navigation does not invent a concrete URL for that route.

#### Scenario: 启停联动
- **WHEN** a Zone with a concrete entry is disabled and the site uses default navigation
- **THEN** its derived entry disappears from navigation.

#### Scenario: 自定义页头菜单
- **WHEN** 管理员首次编辑现有站点菜单
- **THEN** 编辑器带出当前默认入口，管理员可添加、修改、移除或调整顺序
- **AND** 保存后共享页头按保存的顺序渲染菜单，保存空列表时隐藏主导航

#### Scenario: 共享导航区分主站和店面

- **WHEN** 访客在非首选挂载打开共享 Header 或 Footer
- **THEN** 品牌通过 mosaic:// 返回主站，已绑定条目使用首选入口，店内返回链接留在当前挂载。已解析 href 不再解释

#### Scenario: 入口迁移和旧字面链接

- **WHEN** Admin 或授权 MCP 编辑者保存 mosaic://shop/orders，随后入口迁移，旧菜单还含未绑定的 /shop/orders
- **THEN** 新目标保存为稳定入口绑定与应用内后缀，读取公开菜单得到真实地址。旧 zoneKey 绑定在核实安装实例后显式重绑，无入口 ID 的记录在待核对期间保持隐藏。未绑定的旧字面值保留原语义并提示复核
- **AND** 未知入口拒绝新绑定，停用后隐藏失效链接。保存仍检查权限、完整列表和修订，禁止协议地址直接进入公开 href

#### Scenario: 停用入口不阻塞编辑其他菜单

- **WHEN** 当前修订的已绑定菜单中一个入口被停用，有权用户从 Admin 或 MCP 编辑其他项
- **THEN** 允许原样保留或移除失效绑定，公开菜单继续隐藏该项。拒绝新增、复制或改绑到失效目标，旧修订仍冲突

### Requirement: 默认站使用访客语言并提供切换入口

内置默认站 SHALL 使用访客语言渲染其支持的界面文案，并以 `mosaic.locale` 提供同页语言选择。切换 SHALL 不修改 URL、查询参数或站点默认语言。映射域中启用的语言写入 SHALL 校验请求来自该域已批准的同一公开 Origin。若站点品牌文案在目标语言缺失，现有站点配置回退可继续使用。文案回退 SHALL NOT 覆盖访客的语言偏好。

#### Scenario: 同一首页可以切换和刷新
- **WHEN** 英文浏览器访问 `/`，访客在默认站切换到 `zh-CN` 后刷新
- **THEN** 地址仍为 `/`，默认站切换入口和可翻译界面显示中文，刷新后的原始 HTML 及 `<html lang>` 一致。

#### Scenario: 品牌文案回退不改变语言选择
- **WHEN** 访客选择 `zh-CN`，但站点只填写了英文品牌文案
- **THEN** 英文品牌文案仍可显示，语言选择和其他已翻译界面仍保持 `zh-CN`。

#### Scenario: 站点配置读取失败或没有目标界面词条
- **WHEN** 默认站无法读取站点配置，或访客选择了已启用但暂无界面资源的语言
- **THEN** 默认站显示其可用的英文界面，标注实际界面语言。缺少词条不改写访客偏好。配置不可用时首页和 404 仍有可读内容。

#### Scenario: 映射域只接受本域的语言选择
- **WHEN** 映射域已获准使用公开语言接口，访客在该域切换语言，另有请求从不同 Origin 提交同一选择
- **THEN** 同源选择成功，刷新仍使用该偏好。跨源请求被拒绝，且不写入偏好 Cookie。

### Requirement: 独立业务应用决定如何消费访客语言

独立应用 SHALL 能通过平台契约按模块选择是否跟随访客语言。显式登记的 `{locale}` 路由仍由应用处理；进入这样的路由 SHALL NOT 自动写入访客偏好。应用用平台词条时 SHALL 显式传所选语言，且仍能使用自身文案或本地兜底。

#### Scenario: 部署博客的评论界面使用平台词条
- **WHEN** 同一访客在默认站设为英文，进入部署博客的 `/zh-CN/blog/...` 文章，后台已维护评论界面的英中词条
- **THEN** 博客可通过 `mosaic.locale` 读取英文，并调用 `mosaic.i18n.load(namespace, 'en-US')` 显示英文评论界面；网址、中文文章和评论归属不变。

#### Scenario: 后台词条更新后的公开读取
- **WHEN** 后台更新上述英文评论词条，访客重新请求页面或应用显式刷新当前词条
- **THEN** 页面显示后台保存后的结果；原有 SDK 的命名空间、缓存和缺译文回退契约不变。

#### Scenario: 评论界面词条含标签字样或引号
- **WHEN** 博客将后台词条输出到评论区的正文或可访问性属性
- **THEN** 词条按纯文本显示，标签和引号不改变页面结构或行为；评论区域可标注与文章不同的实际界面语言。
