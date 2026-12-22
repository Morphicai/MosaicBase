# c-end-page-namespace

## Purpose
定义 C 端应用如何用 pathPattern 向 Portal 登记页面命名空间、如何挂载同一应用的多个入口，以及未匹配请求交由 Default Site 处理的边界。平台 MF 资产走保留入口。

## Requirements

### Requirement: 通用 C 端基座只承担壳职责

C 端基座的 Portal SHALL 分发页面命名空间并提供保留的 MF 资产入口；Shell SHALL 提供 SDK 运行能力，不持有页面。Default Site SHALL 作为默认渲染器提供布局、设计系统、导航、认证页面、个人中心、空态和 404。基座不得内置博客、文档或营销页面集。首页 SHALL 由默认渲染器按配置提供，或由精确注册的 `/` 指向业务应用。

#### Scenario: 最小基座无内容页面
- **WHEN** 以最小组合部署基座且未注册任何业务命名空间
- **THEN** 默认站布局、导航、认证、个人中心可用，访问未注册的博客或文档路径得到空态/404

#### Scenario: 首页两种形态
- **WHEN** 未注册 `/` 条目时访问首页，随后注册 `/` 精确条目指向业务应用并刷新
- **THEN** 前者由默认站按站点配置和动态内容渲染，后者由业务应用响应，两种切换均不需要重编译基座

### Requirement: 页面命名空间以 pathPattern 注册

业务页面命名空间 SHALL 通过服务目录注册为 pathPattern;语法 SHALL 支持静态段、`:param` 动态段与结尾 `*` 通配段;同一 pattern MUST 被拒绝(pattern 全局唯一);pattern 变更 SHALL 经管理员裁决;对外公开投影 SHALL 只暴露 key 与 pattern,不暴露 target 地址。

#### Scenario: 注册并挂载
- **WHEN** 业务以 `/blog/*` 注册命名空间并通过裁决启用
- **THEN** 匹配该 pattern 的请求分发到该业务 target,公开投影中出现该 key/pattern

#### Scenario: 重复 pattern 被拒
- **WHEN** 第二个应用注册与已有条目相同的 pattern
- **THEN** 注册被拒绝并指出占用者,不产生第二条生效条目

#### Scenario: 遮蔽提示
- **WHEN** 保存的 pattern 会遮蔽既有注册条目所覆盖的请求范围
- **THEN** 管理台给出遮蔽警告并可查看命中链,保存与裁决仍可继续

#### Scenario: 语言前缀内容页以组合表达
- **WHEN** 业务自行选择使用 `/:locale/blog/*` 或 `/blog/*`
- **THEN** 业务明确登记并处理自己支持的路径，Portal 按原路径分发，不产生语言跳转

### Requirement: 匹配优先级与通配语义

分发匹配 SHALL 按以下优先级裁决:壳保留路由 > 注册 pattern(具体度排序:静态段高于参数段高于通配段,同级段数多者优先)> 壳兜底。通配 pattern(含 `/*`)MUST NOT 设特殊类别,SHALL 走同一优先级;期望的路由效果 SHALL 通过多条目组合实现。显式优先级字段仅可作人工仲裁,SHALL NOT 越过壳保留路由。

#### Scenario: 具体度裁决
- **WHEN** 同时存在 `/blog/*`、`/blog/:slug` 与 `/blog/new` 三条注册,请求 `/blog/new`
- **THEN** 命中 `/blog/new`;请求 `/blog/abc` 命中 `/blog/:slug`;请求 `/blog/a/b` 命中 `/blog/*`

#### Scenario: 通配不吞具体条目与保留路由
- **WHEN** 注册 `/*` 后请求 `/docs/x` 与 `/auth/callback`,其中 `/docs/*` 另有注册
- **THEN** `/docs/x` 命中 `/docs/*`,`/auth/callback` 命中壳保留路由,均不受 `/*` 影响

#### Scenario: 组合达成默认目标
- **WHEN** 部署者注册 `/*` 指向自研站点镜像,同时注册 `/docs/*` 指向文档镜像
- **THEN** 文档命名空间归文档镜像,其余未认领路径归自研站点镜像,壳保留路由不受影响

### Requirement: 壳保留路由清单单源

平台保留路由 SHALL 使用单一清单，至少覆盖 `/api`、`/auth`、`/embed`、`/profile` 和 `/mf` 及其下级路径。业务不得注册保留路径。Portal SHALL 优先分发平台固定入口，避免通配业务路由抢占制品或外部约定的回调。

#### Scenario: 保留路由不可注册
- **WHEN** 业务申请注册 `/profile`、`/api` 或 `/mf/*`
- **THEN** 注册被拒绝并提示为平台保留路由

#### Scenario: 回调入口不被抢占
- **WHEN** 存在通配 pattern 注册且外部身份服务商已配置 `/auth/callback` 回调
- **THEN** 回调请求仍到平台指定的认证页面，不受业务 pattern 影响

#### Scenario: MF 资产不回落到业务页面
- **WHEN** 站点注册了 `/*`，访客请求已发布的 `/mf/` 资产或不存在的制品
- **THEN** Portal 从独立 Browser 制品入口提供资产或返回失败，不把请求转给业务应用或 Default Site

### Requirement: 未注册请求由壳兜底

未命中任何注册 pattern 的请求 SHALL 落到壳:首页由内容驱动渲染器响应(站点配置与动态内容),其他路径给出本地化空态/404;停用某业务命名空间后其 URL SHALL 落回壳兜底而非不可达错误。

#### Scenario: 停用后回落
- **WHEN** 管理员停用 blog 命名空间后访问其原 URL
- **THEN** 返回壳的空态/404 页面(含全局导航),不出现代理或网关错误

#### Scenario: 兜底首页可配置
- **WHEN** 管理员修改站点配置或动态内容后刷新首页
- **THEN** 壳兜底首页内容随之更新,无需重新部署

### Requirement: 可选业务以一行注册接入

可选业务 SHALL 以"一行注册 + 一个独立镜像 + 可选自有数据"接入:能力取数 SHALL 按既有能力名契约(站点配置、文章、动态内容、词条),身份 SHALL 复用平台会话,业务私有数据 SHALL 自管迁移;启停 SHALL 为纯数据变更(注册行与启用位),SHALL NOT 要求重新编译基座或其它业务。

#### Scenario: 新业务接入
- **WHEN** 开发者按协议交付一个业务镜像并在管理台完成注册与启用
- **THEN** 其命名空间在分发中生效；可达的具体入口可出现在自动派生的导航中，运营者也可将其加入集中菜单，能力取数与身份会话按契约工作

#### Scenario: 启停零重编译
- **WHEN** 管理员停用后再次启用某业务
- **THEN** 仅数据变更生效,基座与其它业务镜像不重新构建

### Requirement: 一个应用可承载多个命名空间

一个业务应用 SHALL 可用多条服务登记承载多个命名空间。身份行 key 与 `MOSAIC_SERVICE_KEY` 一致；其它分发行以显式关联归属同一身份，并可分别启停。身份行可以不承载公开路径。应用身份和入口关系 SHALL 不以 MF 配置建立，不根据目标地址推断，也不插入应用专用 MF 映射。

#### Scenario: 多命名空间单应用
- **WHEN** 业务以身份行登记 `/notes/*`，再登记关联的 `/notes-help/*` 与 `/notes-share/*`
- **THEN** 三组 URL 命中同一应用的不同页面；停用一条非身份分发行影响相应命名空间和自动派生的入口，集中菜单由运营者维护

#### Scenario: 服务身份不承载页面
- **WHEN** 应用将身份与页面分别登记，再停用一条页面行
- **THEN** 该页面不再由这条注册行公开；服务身份、其它入口及已登记的共享资源不受影响

### Requirement: 演示与内部路由仅分发不进导航
演示与内部页面 SHALL 可通过已批准的页面路由分发。未明确声明菜单名称且命名空间根不在产品文案表中的页面 SHALL 从自动派生的导航省略。站点运营者 SHALL 可在集中菜单中添加公开页面的具体链接。页面访问仍由路由和权限裁决。

#### Scenario: 演示页不进导航
- **WHEN** 注册 `/design-system-demo(/*)` 且 menuTitle 为空，站点沿用自动派生的导航
- **THEN** 该 URL 经分发可达，自动导航不出现该入口；停用注册行后该 URL 回落默认站 404
