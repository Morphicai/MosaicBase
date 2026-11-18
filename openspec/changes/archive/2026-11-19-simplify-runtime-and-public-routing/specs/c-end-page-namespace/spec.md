## MODIFIED Requirements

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

### Requirement: 可选业务以一行注册接入

可选业务 SHALL 以"一行注册 + 一个独立镜像 + 可选自有数据"接入:能力取数 SHALL 按既有能力名契约(站点配置、文章、动态内容、词条),身份 SHALL 复用平台会话,业务私有数据 SHALL 自管迁移;启停 SHALL 为纯数据变更(注册行与启用位),SHALL NOT 要求重新编译基座或其它业务。

#### Scenario: 新业务接入
- **WHEN** 开发者按协议交付一个业务镜像并在管理台完成注册与启用
- **THEN** 其命名空间在分发中生效；若注册能确定具体入口则可出现在全局导航，能力取数与身份会话按契约工作

#### Scenario: 启停零重编译
- **WHEN** 管理员停用后再次启用某业务
- **THEN** 仅数据变更生效,基座与其它业务镜像不重新构建

### Requirement: 一个应用可承载多个命名空间

一个业务应用 SHALL 能以多行注册承载多个命名空间:身份行 key 与应用 `MOSAIC_SERVICE_KEY`/federation `ownerServiceKey` 同名并承载第一个命名空间,其余命名空间各占一行分发行、共用 `baseUrl`、按行独立启停;应用数量不等于命名空间数量。

#### Scenario: 多命名空间单应用
- **WHEN** 应用以身份行注册 `/:locale/blog/*`,再以分发行注册 `/docs/*` 与 `/activity/*`,共用同一 baseUrl
- **THEN** 三组 URL 各自命中同一应用的不同页面集,停用其中一行只影响该命名空间,已声明的具体导航入口按行启停联动
