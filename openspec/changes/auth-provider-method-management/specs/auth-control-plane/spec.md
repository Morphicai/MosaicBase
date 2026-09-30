# Spec Delta

## ADDED Requirements

### Requirement: 实例与具体路径管理

系统 SHALL 关联 Integration 与 Connection 并共用实例配置/凭据引用；直连与原生路径 SHALL 可无远端实例。实例、路径和 Realm Binding SHALL 独立启停/排序；重开总开关 SHALL NOT 覆写子选择。已有身份来源不能因编辑 issuer/tenant/RP 被重定义。读取 SHALL 不回显 Secret，结构迁移 SHALL 使用 SQLite/MySQL 统一 TypeORM 机制。

#### Scenario: 同供应商多 Google
- **WHEN** 管理员导入两个供应商实例的 Google 并同时发布到 Realm
- **THEN** 两个准确 Connection 均可见、独立控制，不重复要求上游 Google Secret

#### Scenario: 实例暂停再开
- **WHEN** 管理员暂停后重新开放实例
- **THEN** 子方法和 Binding 的先前本地开关不变

#### Scenario: 修改身份来源
- **WHEN** 已有映射实例被编辑为另一个 tenant/issuer/RP
- **THEN** 拒绝重新解释既有身份，要求新实例和明确关联
