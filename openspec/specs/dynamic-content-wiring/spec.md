# dynamic-content-wiring Specification

## Purpose

将动态内容 SDK 接到平台公开字典集合，明确匿名读取、写入门禁与首页降级行为，使可配置文案有真实后端而不依赖页面占位数据。

## Requirements

### Requirement: 动态内容后端接通
DynamicContentSDK SHALL 以公开字典模块为后端（集合 `dynamic-content`，accessType 为 public_read），公开字典读接口 SHALL 匿名可访问；写接口仍受集合 accessType 门禁约束。

#### Scenario: 匿名读取公开集合
- **WHEN** 未携带任何凭证 GET 字典公开接口读 dynamic-content 集合的 key
- **THEN** 返回 200 与该 key 的值

#### Scenario: 非公开集合仍被拒
- **WHEN** 匿名读取 accessType 为 private 的集合
- **THEN** 返回 403

### Requirement: 首页文案可配置且优雅降级
首页 Hero 的标题与副标题 SHALL 通过公开 Site Config 消费；接口暂不可用时 SHALL 使用安全默认展示。通用 DynamicContentSDK 独立用于用户自行创建的公开集合，默认首页不隐式请求 dynamic-content。

#### Scenario: 后台改文案首页生效
- **WHEN** 管理员修改站点首页标题并刷新首页
- **THEN** 首页显示新值

#### Scenario: 后端不可用时降级
- **WHEN** 内容服务不可用时访问首页
- **THEN** 安全默认布局仍显示，内容区提供明确故障反馈
