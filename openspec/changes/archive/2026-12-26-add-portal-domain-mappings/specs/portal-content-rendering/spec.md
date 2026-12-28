# Portal 内容展示增量规范

## MODIFIED Requirements

### Requirement: 更新与索引受控

默认站 SHALL 使用配置的公开 Origin 生成 canonical 和 sitemap 地址。启用域名映射时，地址 SHALL 基于已验证的公开挂载或配置指定且已发布的规范入口生成。公开结果 SHALL 排除草稿、预览、Admin 和认证路径。应用 SHALL 负责自身页面的地址和语言元数据。

#### Scenario: 修改配置并重新发布
- **WHEN** 运营者更新并发布站点配置
- **THEN** 默认首页的元数据在正常刷新窗口内反映更新。

#### Scenario: 语言版权与 hreflang
- **WHEN** 应用显式发布按语言区分的页面
- **THEN** 应用负责声明页面的 canonical 和各语言备选 URL。

#### Scenario: sitemap 不含未发布译文
- **WHEN** 某个译文未发布
- **THEN** 默认 sitemap 不为该译文生成 URL。

#### Scenario: 从不同公开挂载读取同一页面
- **WHEN** 同一文章通过主域 `/blog/42` 及另一个域 `/42` 访问
- **THEN** 采纳挂载契约的应用使用已发布规则生成 canonical。独立呈现时使用各自的公开地址，指定规范入口时使用所选规范地址。两者均不使用内部上游地址或未验证的请求头。

### Requirement: sitemap 由默认站单一出口聚合

默认站的 sitemap SHALL 列出首页与具体且启用的公开 Zone 入口。启用域名映射时，入口 SHALL 使用该 Host 已发布且符合索引策略的公开地址。默认站 SHALL NOT 派生文章详情 URL 或猜测路由参数。

#### Scenario: 注册根进入 sitemap
- **WHEN** 沿用路径式分发且一个 Zone 启用 `/docs/*`
- **THEN** `/docs` 出现在 sitemap 中，Zone 停用后消失。

#### Scenario: 域名映射限制索引范围
- **WHEN** 两个使用默认站 sitemap 的 Host 分别开放不同应用入口
- **THEN** 每个 sitemap 仅列出该 Host 下符合索引策略的实际地址。停用某一挂载后，该地址从对应 sitemap 消失。

### Requirement: 默认公开路径不包含语言规则

默认站 SHALL 直接使用语言无关的公开路径。Portal SHALL 在原路径或已批准的 Host 映射范围内分发请求。路径映射只依据已发布规则，Portal SHALL NOT 根据语言插入、删除或替换路径段。应用可处理自己显式登记的语言化路径。

#### Scenario: Default homepage
- **WHEN** 访客打开 `/`
- **THEN** 由该站已注册的首页、已配置的域内入口或内置默认首页响应，不触发语言重定向。

#### Scenario: Blog route
- **WHEN** 应用登记 `/blog/*` 或 `/:locale/blog/*`
- **THEN** 沿用路径式分发时 Portal 只转发匹配的原请求，不选择语言或改写路径。启用域名映射时只替换获批的挂载前缀，语言和其余路径仍由应用处理。

### Requirement: 默认站使用访客语言并提供切换入口

内置默认站 SHALL 使用访客语言渲染其支持的界面文案，并以 `platform.locale` 提供同页语言选择。切换 SHALL 不修改 URL、查询参数或站点默认语言。映射域中启用的语言写入 SHALL 校验请求来自该域已批准的同一公开 Origin。若站点品牌文案在目标语言缺失，现有站点配置回退可继续使用。文案回退 SHALL NOT 覆盖访客的语言偏好。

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
