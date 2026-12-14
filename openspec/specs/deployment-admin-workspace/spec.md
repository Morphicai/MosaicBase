# deployment-admin-workspace Specification

## Purpose

交付后台用仓库、应用、环境、目标与发布记录的明确关系组织界面，让操作者能正确注册、发布、查询和处理异常。

## Requirements

### Requirement: Domain approval shows the selected environment

部署域名审批 SHALL 在每个环境卡片内仅显示该环境的声明域名、已批域名和待审新增域名；审批 SHALL 继续绑定该环境的指定部署尝试。运行时入口及权限审批 SHALL 仍由服务管理负责。

#### Scenario: Two environments with independent domains

- **GIVEN** 同一应用有 `staging` 和 `prod`，分别声明不同的域名
- **WHEN** 审批者打开 `prod` 的部署域名审批
- **THEN** `prod` 卡片不显示 `staging` 域名，确认只提交 `prod` 和对应部署编号

#### Scenario: Domain approval is separate from runtime entry approval

- **WHEN** 管理员批准部署域名
- **THEN** 界面不把该操作表示为 Gateway 或后台入口已经生效

#### Scenario: The environment has no approved domains yet

- **WHEN** 当前环境尚无已批域名记录
- **THEN** 当前环境显示空值，审批界面仍可正常查看其他环境

### Requirement: Target drill-down keeps the release scope

从部署目标打开某个应用环境的发布历史时，后台 SHALL 保留应用、环境和目标三个维度，并在结果中显示当前范围。目标关联 SHALL 表达部署历史，不能仅凭上次尝试推断当前运行资源。

#### Scenario: An environment was released to two targets

- **GIVEN** 同一应用的 `prod` 先后发布到 A 和 B
- **WHEN** 操作者从 A 的目标详情打开该应用的历史并刷新
- **THEN** 仍只看到该应用 `prod` 在 A 的发布记录，并可明确退出目标筛选

#### Scenario: Open a saved link for a removed target

- **WHEN** 操作者打开带有已移除或不可识别目标的历史链接
- **THEN** 展示可读取的该目标历史，或显示带目标筛选的空态；不自动改为查看所有目标

#### Scenario: Open history from a filtered application list

- **WHEN** 操作者从已筛选环境或目标的应用列表进入发布历史
- **THEN** 历史链接及结果保留所选环境和目标

### Requirement: Application attention summarizes each relevant environment

应用列表 SHALL 保持一应用一行；最近发布表示选中范围内最近的一次尝试。「需要关注」SHALL 汇总范围内每个环境的当前问题，以环境名区分；发布历史 SHALL 仍可查询更早记录。

#### Scenario: A healthy environment does not hide another environment's failure

- **GIVEN** `prod` 最近发布失败，之后 `staging` 发布健康
- **WHEN** 操作者查看应用列表的全部环境
- **THEN** 「最近发布」显示 `staging` 的健康记录，「需要关注」仍指出 `prod` 的失败

#### Scenario: A provider has not confirmed the latest release

- **WHEN** 一个环境的最新发布结果未确认，且目标仍可连接
- **THEN** 「需要关注」指出该环境的结果未确认

### Requirement: Application registration makes the source choice explicit
注册入口 SHALL 区分从仓库注册和使用手动 Git 地址或镜像。仓库模式 SHALL 支持按分支读取部署声明并核对摘要和提交；缺少仓库连接或绑定时，注册界面 SHALL 引导完成接入，并在回到注册后恢复已填内容。手动模式 SHALL 提供已登记手动来源的选择器与「管理已有来源」入口，并支持上传或粘贴声明，无需离开注册流程。

#### Scenario: Confirm a repository declaration without a target

- **WHEN** 授权用户选择仓库和分支，读取有效声明并确认注册，但暂无部署目标
- **THEN** 显示应用名、环境和域名供核对，注册后进入应用详情；可配置目标再显式发起发布

#### Scenario: 注册时没有可用的连接或绑定

- **WHEN** 用户在仓库模式没有可选的仓库连接或已绑定仓库
- **THEN** 注册界面引导完成连接或绑定，完成后回到仓库与分支选择，此前填写的其他内容恢复
- **AND** 在接入完成前不创建应用

#### Scenario: GitHub 接入回跳后恢复

- **WHEN** 用户经引导跳转到 GitHub 创建或安装 App，完成后回到注册
- **THEN** 此前填写的其他内容仍在，只需重新选择仓库与分支

#### Scenario: Switch repository or branch after preview

- **WHEN** 用户切换仓库或分支，或确认时预览已过期
- **THEN** 上次预览不能用于确认，用户能重新读取声明

#### Scenario: A repository or branch becomes unavailable after preview

- **WHEN** 确认时仓库不再可用，或者所选分支已删除
- **THEN** 旧预览失效，表单重新加载仓库或分支列表

#### Scenario: Two code hosts have repositories with the same path

- **WHEN** 可见的两个仓库来自不同连接且路径相同
- **THEN** 选择器、预览与应用详情展示连接名，使操作者能核对来源

#### Scenario: Register using a manual source

- **WHEN** 用户选择 Git 地址或镜像模式
- **THEN** 能选择已登记的手动来源并导入声明，也能在同一流程内新增来源后继续注册

#### Scenario: Manage existing manual sources

- **WHEN** 用户在手动模式打开「管理已有来源」
- **THEN** 可以查看、编辑和移除未被应用引用的手动来源；仍被引用的来源显示引用它的应用且不能移除

### Requirement: Delivery pages keep distinct responsibilities
交付后台 SHALL 以仓库、应用和目标划分职责。仓库页管理仓库连接与托管仓库；应用管理页负责应用从注册到上线；部署目标页只管理部署目标，不再承载发布来源。手动 Git 地址与镜像来源 SHALL 在应用注册的手动模式和应用详情内管理，不作为主导航页面；托管来源的内部名称 SHALL 不出现在普通应用和仓库界面。注册成功 SHALL NOT 自动发起部署。

#### Scenario: View an application linked to a managed repository

- **WHEN** 有仓库读取权限的用户查看托管应用
- **THEN** 来源显示仓库路径及应用注册的分支；界面不要求维护内部来源名称

#### Scenario: View a deployment without repository read permission

- **WHEN** 用户可查看应用但没有读取关联仓库的权限
- **THEN** 界面仅使用现有应用可见的来源信息，不披露新的仓库元数据或详情链接

#### Scenario: Keep Git and image delivery available

- **WHEN** 操作者在注册应用时选择 Git 地址或镜像模式
- **THEN** 可以选择、新建和维护公开 Git、手工 Deploy Key 和镜像来源；仍被应用引用的来源不能移除

#### Scenario: 维护应用正在使用的来源

- **WHEN** 用户查看使用手动来源的应用并进入其来源管理
- **THEN** 可以查看和编辑该来源，不能移除它

#### Scenario: 访问原发布来源页面地址

- **WHEN** 用户访问原「发布来源」页面地址
- **THEN** 进入应用注册的手动来源模式，并能看到已有的手动来源

#### Scenario: Open an approved Portal page from deployment details

- **WHEN** an operator views a verified deployment with an active application declaration and an enabled static page route owned by that declaration
- **THEN** the application detail shows the configured Portal public origin and the route's navigable path
- **AND** release history labels provider endpoints as runtime origins

#### Scenario: View a verified deployment before Portal approval

- **WHEN** an operator views a verified deployment whose application declaration is pending approval
- **THEN** the detail shows the deployment health without a Portal link

### Requirement: Deployable applications have a presentation name
The deployment manifest SHALL accept an optional `displayName` as a non-empty single-line label of at most 128 characters. 有部署写权限的用户 SHALL 能在应用管理中直接修改显示名称并作为覆盖保存，优先于声明的 `displayName`，同步声明 SHALL NOT 改动它；后台 SHALL 标明来源并允许恢复跟随声明。覆盖值 SHALL NOT 改变注册的 `name`、运行声明或 Portal 展示。Admin SHALL use the effective label on deployment views, and the application summary returned by MCP SHALL expose it alongside the stable application identifier.

#### Scenario: Display the configured label after manifest sync

- **WHEN** an operator synchronizes an application manifest that declares a valid `displayName` and the application has no override
- **THEN** deployment views display the configured label
- **AND** deployment authorization and supplier resource selection continue to use the registered `name`

#### Scenario: Use the application identifier as the default label

- **WHEN** an application manifest omits `displayName` and the application has no override
- **THEN** deployment views display its registered `name`

#### Scenario: Rename in Admin without a code change

- **WHEN** 有部署写权限的用户在应用管理中把显示名称改为新值
- **THEN** 应用列表、详情、目标和健康视图使用新值，MCP 应用摘要返回同一名称
- **AND** 权限、授权、供应商应用、运行声明和 Portal 展示不变

#### Scenario: A later manifest sync keeps the override

- **WHEN** 存在覆盖值的应用同步了声明不同 `displayName` 的新声明
- **THEN** 仍显示覆盖值并标明来源；用户恢复跟随声明后显示声明中的值

#### Scenario: Reject an invalid or unauthorized rename

- **WHEN** 新值为空、超过 128 字符或含换行，或用户没有部署写权限
- **THEN** 服务器拒绝修改并保留原显示名称

### Requirement: 应用部署更名为应用管理
「应用部署」SHALL 在菜单、页面标题和文案中更名为「应用管理」，现有路由不变；「部署」SHALL 保留为应用环境内的操作名称。

#### Scenario: 改名不改变地址和权限

- **WHEN** 用户打开原「应用部署」菜单或保存的链接
- **THEN** 进入「应用管理」对应页面，已有的权限判断和链接参数不变

### Requirement: 首次交付在同一应用内完成
注册完成后，用户 SHALL 能在同一应用内选择环境与目标，确认提交、域名、配置和拉取授权后明确触发首次部署，并查看发布结果。缺少拉取授权或可用目标时，应用详情 SHALL 指出缺少的条件并提供入口。注册 SHALL NOT 自动发起部署。

#### Scenario: 首次交付不离开应用

- **WHEN** 用户注册应用后暂无可用部署目标，或所选目标缺少只读拉取授权
- **THEN** 应用详情指出缺少的条件并提供对应入口；条件满足后可在同一应用内选择环境与目标并触发首次部署

### Requirement: 部署前核对版本与声明
托管仓库应用的「部署」界面 SHALL 显示分支最新提交和当前运行提交。提交部署 SHALL 固定用户核对的完整提交 SHA，预检失败或尚未完成时 SHALL 禁止提交并提供重试；相同操作结果未知时 SHALL 保留命令标识以供恢复。最新提交更改了部署声明时，界面 SHALL 提示差异；用户确认后 SHALL 先同步声明再提交部署，取消则不改动已保存的声明。手动来源应用不显示提交差异。

#### Scenario: 部署前显示版本差异

- **WHEN** 已注册的托管仓库应用，其分支在当前运行提交之后有新提交
- **THEN** 「部署」界面显示分支最新提交和当前运行提交，由用户确认要发布的提交

#### Scenario: 预检失败或分支发生变化

- **WHEN** 托管仓库预检失败，或用户确认后分支已不再指向预检提交
- **THEN** 预检失败时不能提交且可重试；分支变化时 Core 拒绝陈旧的预检，不部署其他提交

#### Scenario: 最新提交更改了部署声明

- **WHEN** 「部署」界面读取到的最新提交更改了部署声明
- **THEN** 界面提示声明有变化并显示待同步的摘要；确认后先同步声明再提交部署，取消则已保存的声明不变

#### Scenario: 同步成功而部署未提交

- **WHEN** 声明已同步，但部署提交被拒绝或结果未知
- **THEN** 应用详情分别显示声明已更新和部署未提交的状态及原因，用户可在同一入口重新提交

### Requirement: 审批项集中在应用内
应用详情 SHALL 在同一视图显示最新发布与健康、待审批的域名和 Portal 路由，以及审批生效后的访问入口。审批仍由有权限的用户明确完成。

#### Scenario: 审批项集中在应用内

- **WHEN** 部署健康但存在待审批的域名或 Portal 路由
- **THEN** 应用详情同时显示发布健康、待审批项和审批生效后的访问入口

### Requirement: 应用以稳定标识为边界修改信息
应用的稳定标识 `name` 创建后 SHALL NOT 修改；权限、授权、供应商身份和声明校验继续使用它。应用内 SHALL 可修改显示名称、经同步更新的部署声明，以及各环境的非秘密配置覆盖与秘密。来源与注册分支在应用详情可见。

#### Scenario: 需要更换稳定标识

- **WHEN** 用户希望应用改用另一个稳定标识
- **THEN** 界面不提供修改；需以新名称注册新应用，原应用及其历史保留直到被移除

#### Scenario: 修改环境配置不改变运行版本

- **WHEN** 用户更新某环境的配置覆盖或秘密
- **THEN** 变更记录在应用内，下次部署使用新值，当前运行版本不变

### Requirement: 部署目标的名称可修改，连接身份不可原地修改
有权限的用户 SHALL 能修改部署目标的名称，名称 SHALL 继续满足唯一性和格式约束。改名 SHALL NOT 改变目标标识、凭据引用、已有部署或拉取授权；由接入流程创建的目标在改名后，流程对该目标的重新探活和启用 SHALL 仍然可用。驱动、API 地址、项目和服务器属于目标身份，创建后 SHALL NOT 原地修改；凭据 SHALL 继续通过轮换更新。

#### Scenario: 改名不影响已有记录

- **WHEN** 用户修改一个已有部署记录和拉取授权的目标名称
- **THEN** 发布历史、授权和运行应用保持不变，列表与筛选显示新名称

#### Scenario: 流程归属的目标改名后仍可启用

- **WHEN** 用户修改一个由接入流程创建的目标的名称
- **THEN** 该流程仍可对它重新探活和启用

#### Scenario: 重名或非法名称被拒绝

- **WHEN** 新名称已被其他目标占用或不符合名称约束
- **THEN** 服务器拒绝修改并保留原名称

#### Scenario: 需要更换项目、服务器或面板地址

- **WHEN** 用户需要让发布指向其他项目、服务器或面板地址
- **THEN** 界面不提供原地修改，引导新建目标；原目标及其历史保留直到被移除
