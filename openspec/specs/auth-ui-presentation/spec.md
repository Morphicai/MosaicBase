# auth-ui-presentation Specification

## Purpose
Provide recognizable, provider-neutral login method presentation and application customization while allowing installed supplier components to own their authentication interaction and keeping platform session completion authoritative.

## Requirements

### Requirement: Login method logos
Methods SHALL support an optional public logo URL and dark-theme variant. UI SHALL resolve application overrides, supplier images, standard slug icons and a generic fallback. Logos SHALL NOT become executable HTML or script. Invalid logo metadata SHALL be rejected by the provider contract.

#### Scenario: Supplier image fails
- **WHEN** a supplier logo fails to load
- **THEN** the UI displays the standard slug icon or generic fallback and keeps the method usable

#### Scenario: Same brand on multiple paths
- **WHEN** several published methods share the google slug
- **THEN** each remains selectable by its connectionKey and uses the Google brand icon by default

### Requirement: Method selection layout and activation
UI SHALL display form/custom-ui tabs above their content and redirect methods as icon-only buttons below. Available form input SHALL be shown initially even when the Realm default is a redirect. Custom components SHALL start only after explicit activation.

#### Scenario: Form and social login are available
- **WHEN** a Realm publishes form methods and redirect methods
- **THEN** inputs appear beneath top tabs and redirect icons appear below the inputs, including when the default path is a redirect

### Requirement: Method selection feedback, accessibility and keyboard access
Successful cancellation SHALL return to the default input tab without a cancellation error. Icon-only buttons SHALL retain accessible names and tooltips; paths SHALL remain independent. Tab focus SHALL support arrow/Home/End navigation without starting authentication.

#### Scenario: Keyboard method selection
- **WHEN** a user moves tab focus with arrow keys
- **THEN** no custom authentication begins until the tab is activated with Enter, Space or a click

#### Scenario: Supplier cancels
- **WHEN** a custom component successfully cancels its transaction
- **THEN** the default input tab is shown and no platform session is created

#### Scenario: Late supplier completion
- **WHEN** a user leaves a component before an in-flight supplier action completes
- **THEN** the stale callback cannot complete login and its old transaction is cancelled

### Requirement: Component loading and failure recovery
UI SHALL contain component loading and rendering failures, allow retry or return, and display a user-readable missing-component message. Supplier content SHALL retain its own steps and SHALL NOT be forced into a shared authentication state machine.

#### Scenario: Component throws
- **WHEN** an installed custom component throws during rendering
- **THEN** the panel remains available with retry and return actions and the failed transaction is cancelled

### Requirement: Application appearance and SSR
Applications SHALL be able to select card/embedded presentation, theme tokens and custom icon rendering. SSR SHALL render available configuration and safe placeholders without creating custom authentication transactions or executing browser-only supplier code.

#### Scenario: Embedded custom appearance
- **WHEN** an application supplies embedded appearance and custom icon rendering
- **THEN** the content uses the host's surface and selected appearance without a second card, and the custom icon takes precedence

### Requirement: 默认登录入口保留当前访问上下文

内置公开站点的登录入口 SHALL 优先使用站内弹窗，并提供可直接访问的独立登录页。弹窗、独立页和嵌入页 SHALL 采用一致的品牌、主题、字段层次和错误反馈。每种登录方式 SHALL 由已启用的方法配置和现有授权契约决定。

#### Scenario: 从文章打开和关闭登录

- **WHEN** 访客从文章使用键盘打开登录并关闭弹窗
- **THEN** 弹窗获焦、控件可达，关闭后焦点回到原入口，原文章和滚动位置保留

#### Scenario: 使用已配置的登录方式

- **WHEN** 访问独立登录页或应用嵌入登录页，配置提供表单和跳转方法
- **THEN** 表单有清晰的主提交动作，跳转方式具有可访问名称，嵌入模式沿用宿主表面
- **AND** 成功后使用平台验证过的返回目标

### Requirement: 授权状态和账号页面提供可执行反馈

内置登录回调和账户页面 SHALL 使用站点主题与所选语言呈现成功、取消、权限不足、会话失效和服务错误等已有状态。反馈 SHALL 提供返回、重新登录或重试中适用的操作。账户信息 SHALL 在服务端会话验证成功后显示。

#### Scenario: 取消或授权不足

- **WHEN** 认证流程返回取消或服务端权限不足结果
- **THEN** 页面使用当前语言说明结果，分别提供返回登录或返回站点等适用动作，并保留安全的返回上下文

#### Scenario: 直接访问个人中心

- **WHEN** 已登录用户直接打开或刷新个人中心
- **THEN** 首屏显示经服务端验证的账号信息，接管后保持身份呈现一致

#### Scenario: 会话失效或回调失败

- **WHEN** 会话已失效或回调验证暂不可用
- **THEN** 页面只显示相应的安全说明和重新登录或重试操作，隐藏未验证的账号资料与内部错误详情

### Requirement: 登录方式名称随发布目标和界面语言展示

认证方式的发布 SHALL 允许为每个目标配置直接文本或公开词条引用。内置方式首次发布 SHALL 优先提供可读的默认词条。独立页、嵌入页、登录弹窗、管理端 SSO 及适用的企业登录提示 SHALL 使用对应发布目标及所在界面语言的名称。认证方式识别与路由 SHALL 使用方式标识和 Realm。

#### Scenario: 同一登录方式发布到两个项目

- **WHEN** 两个项目引用不同名称或一个项目使用直接名称
- **THEN** 各登录入口使用自己的发布配置
- **AND** 图标入口的无障碍名称和提示与当前展示语言一致

#### Scenario: 登录弹窗使用当前页面语言

- **WHEN** 用户通过站点页头选择语言后打开登录弹窗
- **THEN** 弹窗使用当前页面语言对应的登录方式名称和界面文案
- **AND** 站点页头提供唯一的语言选择入口

#### Scenario: 认证组件收到宿主语言更新

- **WHEN** 宿主在认证组件打开、填写部分表单或开始验证后更新界面语言
- **THEN** 已配置名称同页更新，当前方式、已填字段、验证事务和弹窗状态继续保留
- **AND** 登录提交仍按原方式标识与 Realm 工作

#### Scenario: 初始化后发布内置方式

- **WHEN** 新安装站点发布内置用户名密码方式并预览已提供的英语与简体中文
- **THEN** 显示可读的登录方式，词条可以在后台维护
