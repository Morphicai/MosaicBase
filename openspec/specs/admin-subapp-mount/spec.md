# admin-subapp-mount Specification

## Purpose
让 Mosaic Admin 在保留现有 iframe 默认模式与显式回退的前提下，通过已审核服务目录以同源 ESMApp 方式挂载可信第一方管理子应用（如 Commerce、Mosaic Notes），复用宿主导航、主题、语言、弹层容器与管理网关授权，并支持子应用独立版本发布与撤权。

## Requirements

### Requirement: 同一服务入口支持两种渲染方式

Admin SHALL 通过已审核的服务入口配置选择 iframe 或 ESMApp。已有 iframe 入口 SHALL 继续可用。两种方式 SHALL 共享菜单、宿主链接与入口权限。ESMApp 仅对获准的可信第一方入口开放。

#### Scenario: 审批同源代码信任

- **WHEN** 应用已完成普通入口审批并声明了 ESMApp
- **THEN** 宿主 SHALL 使用 iframe，直至超管明确批准已验证版本的指定入口作为可信第一方代码。代码信任只作用于该入口的同源执行。服务级信任和服务授权独立审批

#### Scenario: 已启用 ESMApp 的入口发布新版本

- **WHEN** 同一个已启用 ESMApp 的入口关联到新部署尝试
- **THEN** 宿主 SHALL 暂停该入口的 ESMApp 访问并显示版本待审提示，超管可显式切回已审核的 iframe 入口。新部署的同源授权须再次明确确认，审批界面 SHALL 清除上一部署尚未保存的选择

#### Scenario: 切换与回退

- **WHEN** 管理员将现有履约入口切到 ESMApp，随后切回 iframe
- **THEN** 同一个履约详情链接在两种方式下均可打开同一记录，并保留有效业务权限

#### Scenario: 审批后切回 iframe

- **WHEN** 有服务入口配置权限的管理员在现有服务入口管理中提交并激活 iframe 模式
- **THEN** 系统记录变更人和时间，下次进入或刷新使用原 iframe 地址，并保留原菜单和履约深链

#### Scenario: 完整 Commerce 后台切换渲染方式

- **WHEN** 管理员将完整 Commerce 入口切换到 ESMApp
- **THEN** 原有权限下可访问的订单、商品目录、支付连接、应用设置与应用切换均可用。试点只覆盖订单时，完整入口继续使用 iframe

### Requirement: 授权的服务端工作区

Admin SHALL 在通过入口授权后请求 ESMApp 服务端片段，核对目标、协议及资产范围，再将片段放入右侧工作区并激活配套版本的浏览器资源。履约服务 SHALL 对片段和业务 API 分别校验用户、操作权限和 App 数据范围。

#### Scenario: 直达履约详情

- **WHEN** 有权限的运营打开或刷新履约详情
- **THEN** 首屏右侧呈现服务端渲染的履约数据，激活后可在同一记录执行已授权的业务操作

#### Scenario: 未授权访问

- **WHEN** 用户访问未获授权的入口或其他 App 的履约单
- **THEN** 未授权入口不发起片段请求，未授权记录不出现在片段、初始化数据或 API 响应中

#### Scenario: 运营重试已有履约单

- **WHEN** 具备该 App 订单写权限的运营在 Commerce 订单详情中，对一条可重试的直接履约 Mock 订单执行已有重试操作
- **THEN** 同一订单可读回履约结果，审计关联实际操作员和原订单，切回 iframe 后可读取同一结果

#### Scenario: 页面已打开但缺少写权限

- **WHEN** 操作员仅有读取权限，或其写权限在打开页面后被撤销
- **THEN** 写请求按当前权限被拒绝，履约状态不发生变化

#### Scenario: 代理请求越界

- **WHEN** 浏览器请求其他应用、未登记的上游目标或试图覆盖操作员身份
- **THEN** Admin 拒绝或忽略伪造身份，对越界目标不发起上游请求

### Requirement: 宿主导航与生命周期

Admin SHALL 保持左侧菜单和顶部栏，管理浏览器 URL 和历史。子应用 SHALL 通过宿主契约导航、使用主题和语言，并将弹层挂到约定容器。离开工作区 SHALL 清理请求、监听器与弹层。

#### Scenario: 弹层与菜单切换

- **WHEN** 运营打开并关闭履约弹窗，切到另一菜单，再用浏览器后退
- **THEN** 弹窗关闭后焦点返回触发入口，切走后无残留弹层，后退恢复原履约地址

### Requirement: 宿主布局与业务内容边界

Admin SHALL exclusively own the global header, page title, left navigation, Commerce group menus, current-route highlighting, and global responsive layout. Commerce SHALL render only the business content area and business overlays. Admin SHALL pass a layout context containing the content max width and inline/block spacing. Commerce SHALL apply the same context to loaded content, skeletons, empty states, error states, and dialogs without hard-coded page-level margins.

#### Scenario: Commerce route title and menu

- **WHEN** an operator opens `/embed/order-service/order`, `/product`, `/connection`, or `/settings`
- **THEN** Admin shows the corresponding page title and Commerce submenu, while Commerce does not render a duplicate global header or top-level navigation

#### Scenario: Shared content spacing

- **WHEN** Admin changes the workspace content spacing configuration
- **THEN** Commerce content and skeleton states use the same max width and padding without a Commerce source change

### Requirement: Commerce catalog interaction

Commerce SHALL provide product, category, and subscription-group views as tabs within the product route. Category, subscription-group, product editing, channel configuration, and buyer preview SHALL use the shared shadcn-compatible dialog and overlay root. Dialog state SHALL preserve the current route and restore focus when closed.

#### Scenario: Catalog tab switch

- **WHEN** an operator switches between products, categories, and subscription groups
- **THEN** only the selected view is rendered, the current App scope is preserved, and the ESMApp instance remains mounted

#### Scenario: Edit product in dialog

- **WHEN** an operator opens a product editor
- **THEN** the editor opens in a dialog with localized fields, category, subscription group, controlled extension fields, and save/cancel actions using shared UI components

### Requirement: Structured loading and request errors

Commerce SHALL use layout-matched skeletons for initial App, product, order, and detail loading. Request failures SHALL identify the phase and resource class, distinguish fragment, business API, permission, and missing-resource failures, and provide a retry without leaving the host layout.

#### Scenario: Business API failure

- **WHEN** a product, order, or settings request returns 404 or another failure
- **THEN** the page shows a resource-specific error and retry action, and does not report a generic ESMApp fragment failure

#### Scenario: 片段或激活失败

- **WHEN** 片段请求超时、协议不兼容或浏览器入口加载失败
- **THEN** 右侧显示错误和重试，宿主导航仍可使用

### Requirement: ESMApp 主题、语言和弹层接入契约

- Admin SHALL 在工作区和弹层容器的共同祖先应用当前主题和共享 CSS 变量。应用 SHALL 使用约定的主题变量。切换主题时，工作区和已打开的弹层 SHALL 同步更新，无需重新挂载。
- Admin SHALL 在服务端请求片段时提供当前后台语言。应用 SHALL 用支持的语言渲染并在 `snapshot` 中返回实际使用的 `locale`，客户端 SHALL 使用相同语言激活。首期切换语言时，宿主 SHALL 为当前地址重新获取并激活片段，保持深链接且不增加历史条目。
- Admin SHALL 为每个工作区实例创建弹层容器，通过浏览器的 `ActivationContext.overlayRoot` 提供，并按宿主弹层规则摆放。应用 SHALL 在启动入口为共享 UI 配置该容器，使 Dialog 及嵌套 Select、Popover 使用同一目标。应用卸载时 SHALL 释放弹层及其焦点和滚动锁，宿主移除该实例的容器。

#### Scenario: 中文深色首屏与嵌套弹层

- **WHEN** 运营以中文深色主题打开履约详情，激活后打开包含 Select 的 Dialog，再切换主题
- **THEN** SSR 与激活后的语言一致，弹窗和下拉均完整显示并随主题更新，关闭后焦点返回触发入口

#### Scenario: 当前详情切换语言

- **WHEN** 运营在履约详情切换 Admin 语言
- **THEN** 宿主保持当前详情地址，替换为新语言的片段并清理旧实例，客户端使用该片段确认的语言激活

### Requirement: 可复用的入口与发布契约

宿主 SHALL 通过服务入口解析 ESMApp 工作区，应用可通过独立发布更换片段及配套资产。应用登记 SHALL 无需为每个子应用修改 Admin 源码。

#### Scenario: 独立发布与回滚

- **WHEN** 应用在同一登记入口完成 ESMApp A → B → A 版本切换
- **THEN** Admin 无需重新构建，重新进入工作区能加载对应版本，既有已打开页面仍可使用其配套资产和兼容 API

#### Scenario: 加载已审核版本的资源

- **WHEN** 注册型 ESMApp 在片段中声明客户端入口和样式
- **THEN** 其资产文件名 SHALL 包含对应内容的完整 SHA-256。应用 SHALL 保留兼容窗口内的旧资源，每个版本的可执行依赖 SHALL 使用相同的内容寻址约定。宿主 SHALL 校验代理返回的内容，拒绝内容不匹配或重定向

### Requirement: Commerce 管理请求共用入口

Commerce SHALL 通过 ESMApp 请求能力提交应用内相对路径。Admin SHALL 通过绑定已登记服务的管理入口转发请求。转发 SHALL 复用现有管理网关的路由授权，由服务校验操作员权限、App 和资源归属。代理 SHALL 保留写请求来源校验、实际操作员审计、上游状态码及业务错误。浏览器 SHALL 无法指定上游地址或替换操作员身份。

#### Scenario: 管理请求切换

- **WHEN** 运营在 Commerce 查询应用设置、新建分类或编辑商品
- **THEN** 请求通过同一管理入口完成，业务错误可读回，并在确认无调用方后移除 Commerce 专用代理与重复路由表

#### Scenario: 受限操作员访问

- **WHEN** 只读操作员提交写请求，或运营访问其他 App 的资源
- **THEN** 管理入口和 Commerce 的现有权限边界继续生效，业务数据不发生越权变更

### Requirement: Commerce 使用统一挂载点

Admin SHALL 显式保留 `/commerce` 作为 Commerce ESMApp 挂载基址，管理菜单、标题及地址映射。Commerce SHALL 根据 ESMApp 当前地址选择订单、商品、支付连接或应用设置。工作区内导航 SHALL 复用同一挂载实例。原有 `/embed/order-service` 深链 SHALL 保留业务查询参数并可恢复原记录。其他已登记应用继续使用其现有入口。

#### Scenario: 内部导航与直接打开

- **WHEN** 运营切换 Commerce 菜单或使用浏览器前进后退
- **THEN** 地址和内容同步，无新增片段请求或实例重挂载

- **WHEN** 运营直接打开或刷新 Commerce 子路径
- **THEN** Admin 在授权后准备包含目标子路径的首屏片段，未知子路径返回明确的未找到状态
