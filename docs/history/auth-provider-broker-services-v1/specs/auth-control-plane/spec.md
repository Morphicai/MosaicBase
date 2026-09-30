# Spec Delta

## MODIFIED Requirements

### Requirement: Realm 与 Connection 归属
系统 SHALL 允许管理员创建供应商 Integration、导入／配置 Connection 并绑定 Realm。一个 Integration SHALL 共用实例配置和凭据引用并关联多条具体路径；不同 Realm SHALL 可独立发布同一 Connection。客户端不得提交任意 issuer、Driver、实例或公开配置。身份来源有既有引用后 SHALL 不通过编辑切换成另一个来源。

#### Scenario: 多 Connection Realm
- **WHEN** 一个 Realm 启用 Supabase 和企业 OIDC 两个 Connection
- **THEN** 系统仅接受已发布且有效的绑定，并按配置决定排序和默认项

#### Scenario: 实例总开关
- **WHEN** 管理员关闭一个 Integration 再重新启用
- **THEN** 所有子路径在关闭期间不可开始认证，重新启用不改写原本关闭的 Connection 或 Binding

#### Scenario: 修改身份发行者
- **WHEN** 管理员尝试将带既有身份引用的实例切换到另一 Tenant/Project
- **THEN** 编辑被拒绝，需要新实例和显式身份关联
