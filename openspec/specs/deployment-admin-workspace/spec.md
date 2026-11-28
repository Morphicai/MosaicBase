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

注册入口 SHALL 区分从仓库注册和使用手动 Git 地址或镜像。仓库模式 SHALL 支持按分支读取部署声明并核对摘要和提交；手动模式 SHALL 继续支持已登记来源与上传或粘贴。

#### Scenario: Confirm a repository declaration without a target

- **WHEN** 授权用户选择仓库和分支，读取有效声明并确认注册，但暂无部署目标
- **THEN** 显示应用名、环境和域名供核对，注册后进入应用详情；可配置目标再显式发起发布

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
- **THEN** 能选择已登记来源并导入声明，始终可进入「发布来源」新增所需来源

### Requirement: Delivery pages keep distinct responsibilities

发布来源页 SHALL 只管理手动 Git 地址和镜像。仓库连接统一由仓库页管理；托管来源的内部名称 SHALL 不出现在普通应用和仓库界面。注册成功 SHALL 不自动发起部署。

#### Scenario: View an application linked to a managed repository

- **WHEN** 有仓库读取权限的用户查看托管应用
- **THEN** 来源显示仓库路径及应用注册的分支；界面不要求维护内部来源名称

#### Scenario: View a deployment without repository read permission

- **WHEN** 用户可查看应用但没有读取关联仓库的权限
- **THEN** 界面仅使用现有应用可见的来源信息，不披露新的仓库元数据或详情链接

#### Scenario: Keep Git and image delivery available

- **WHEN** 操作者进入发布来源页
- **THEN** 可管理公开 Git、手工 Deploy Key 和镜像来源；旧托管连接不作为该页的入口
