## MODIFIED Requirements

### Requirement: 首页文案可配置且优雅降级
首页 Hero 的标题与副标题 SHALL 通过公开 Site Config 消费；接口暂不可用时 SHALL 使用安全默认展示。通用 DynamicContentSDK 独立用于用户自行创建的公开集合，默认首页不隐式请求 dynamic-content。

#### Scenario: 后台改文案首页生效
- **WHEN** 管理员修改站点首页标题并刷新首页
- **THEN** 首页显示新值

#### Scenario: 后端不可用时降级
- **WHEN** 内容服务不可用时访问首页
- **THEN** 安全默认布局仍显示，内容区提供明确故障反馈
