# c-end-page-namespace

## Purpose

C 端页面命名空间契约:业务应用以 pathPattern 注册接入 Portal 分发,壳(默认站)兜底未注册请求。拆分期(split-c-end-business)确立注册/匹配/保留路由/壳兜底/一行接入的基础契约;整合期(consolidate-c-end-apps)补充一应用多命名空间与演示行仅分发语义。

## Requirements

### Requirement: 通用 C 端基座只承担壳职责

通用 C 端基座(壳)SHALL 提供布局与设计系统、全局导航、认证与个人中心、空态与 404、能力取数与页面命名空间分发;壳 MUST NOT 编译内置任何内容页面集(博客、文档、营销页)。首页 SHALL 由壳兜底渲染器以配置内容驱动,或由注册的 `/` 精确条目指向业务镜像。

#### Scenario: 最小基座无内容页面
- **WHEN** 以最小组合部署基座且未注册任何业务命名空间
- **THEN** 壳可用(布局、导航、认证、个人中心),不存在博客或文档页面,访问这些路径得到壳的空态/404

#### Scenario: 首页两种形态
- **WHEN** 未注册 `/` 条目时访问首页,随后注册 `/` 精确条目指向某业务镜像并刷新
- **THEN** 前者由壳兜底渲染器按站点配置与动态内容渲染,后者整页由该业务镜像响应,两种切换均不需要重编译基座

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
- **WHEN** 业务内容页遵循既有 `/{语言}/…` URL 契约(如博客列表与详情)
- **THEN** 该业务以组合 pattern 表达(如 `/blog` 与 `/:locale/blog/*`),语言前缀与无前缀跳转行为保持既有契约不变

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

壳保留路由 SHALL 有单一清单来源(至少覆盖 `/api`、`/auth`、`/embed`、`/profile`),对清单内路径的注册 MUST 被拒绝;清单 SHALL 随壳新增固定路由同步,外部约定的回调与固定入口 SHALL 因此不可被业务注册抢占。

#### Scenario: 保留路由不可注册
- **WHEN** 业务申请注册 `/profile` 或 `/api`
- **THEN** 注册被拒绝并提示为壳保留路由

#### Scenario: 回调入口不被抢占
- **WHEN** 存在通配 pattern 注册且外部身份服务商已配置 `/auth/callback` 回调
- **THEN** 回调请求仍由壳处理,不受任何业务 pattern 影响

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
- **THEN** 其命名空间出现在分发与全局导航中,能力取数与身份会话按契约工作

#### Scenario: 启停零重编译
- **WHEN** 管理员停用后再次启用某业务
- **THEN** 仅数据变更生效,基座与其它业务镜像不重新构建

### Requirement: 一个应用可承载多个命名空间

一个业务应用 SHALL 能以多行注册承载多个命名空间:身份行 key 与应用 `MOSAIC_SERVICE_KEY`/federation `ownerServiceKey` 同名并承载第一个命名空间,其余命名空间各占一行分发行、共用 `baseUrl`、按行独立启停;应用数量不等于命名空间数量。

#### Scenario: 多命名空间单应用
- **WHEN** 应用以身份行注册 `/:locale/blog/*`,再以分发行注册 `/docs/*` 与 `/activity/*`,共用同一 baseUrl
- **THEN** 三组 URL 各自命中同一应用的不同页面集,停用其中一行只影响该命名空间,导航按行启停联动

### Requirement: 演示与内部路由仅分发不进导航

演示页面与内部路由 SHALL 以无 menuTitle 的注册行接入(命名空间根不在产品文案表中):分发生效、URL 可访问,但 MUST NOT 出现在全局导航;停用注册行即下线。

#### Scenario: 演示页不进导航
- **WHEN** 注册 `/design-system-demo(/*)` 且 menuTitle 为空
- **THEN** 该 URL 经分发可达,全局导航不出现该入口;停用注册行后该 URL 回落默认站 404
