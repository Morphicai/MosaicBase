## MODIFIED Requirements

### Requirement: 官网 features 后台可配且优雅降级
默认官网展示区 SHALL 使用公开 Site Config 的首页说明与展示条目，不隐式请求 site-features 集合。通用数据集合管理及公开读写门禁保持独立。

#### Scenario: 后台改 feature 官网生效
- **WHEN** 管理员通过站点设置修改首页展示条目并刷新
- **THEN** 前台使用新条目，无需额外创建 site-features 集合

#### Scenario: 后端不可用时降级
- **WHEN** 内容服务不可用
- **THEN** 网站保持安全默认布局，内容区显示故障反馈
