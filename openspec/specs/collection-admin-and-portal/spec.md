# collection-admin-and-portal Specification

## Purpose

为管理员维护数据集合、schema 与行数据提供一致界面，并让官网使用受控的公开数据和同源渲染器，在未配置或数据不可用时保持明确降级。

## Requirements

### Requirement: 管理端数据集合模块
管理端 SHALL 提供「数据集合」页面（菜单要 `platform:dictionary:read`，增删改的接口要 `platform:dictionary:write`）：集合的列表/新建/编辑（含 schema 的 JSON 编辑、SchemaFormRenderer 实时预览、智能生成）；单个集合的行数据表格 SHALL 按 schema.fields 生成列，支持新增/编辑/删除行，行编辑 SHALL 使用与 C 端填报同一个渲染器。

#### Scenario: 建集合到录数据全程无代码
- **WHEN** 管理员新建集合并定义 3 字段 schema，随后在数据表格新增一行
- **THEN** 表格按 schema 显示 3 列，行数据通过校验落库

#### Scenario: 无权限用户不可见
- **WHEN** 未授权任何 platform:dictionary 码的角色登录
- **THEN** 菜单不显示该节点，直调管理接口返回 403

### Requirement: 官网 features 后台可配且优雅降级
默认官网展示区 SHALL 使用公开 Site Config 的首页说明与展示条目，不隐式请求 site-features 集合。通用数据集合管理及公开读写门禁保持独立。

#### Scenario: 后台改 feature 官网生效
- **WHEN** 管理员通过站点设置修改首页展示条目并刷新
- **THEN** 前台使用新条目，无需额外创建 site-features 集合

#### Scenario: 后端不可用时降级
- **WHEN** 内容服务不可用
- **THEN** 网站保持安全默认布局，内容区显示故障反馈
