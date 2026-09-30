# Spec Delta

## ADDED Requirements

### Requirement: 实例方式与发布状态可管理

管理台 SHALL 按实例展示方法目录、已部署支持情况、上游开关、本地开关、检查结果、Realm 发布及一条准确不可用原因；SHALL 支持刷新/检查/选择导入/独立启停和项目排序。敏感值 SHALL write-only。

#### Scenario: 两个 Google 同时发布
- **WHEN** 管理员分别开放 Auth0/Supabase 的准确 Google 路径
- **THEN** 后台保留两条可管理记录，公开配置/默认 UI 展示全部有效路径

#### Scenario: 上游未知
- **WHEN** 管理读取缺权限或过期
- **THEN** 显示 unknown/stale/观察范围，不将其显示为已关闭或已验证

#### Scenario: 编辑凭据
- **WHEN** 管理员读取或编辑实例凭据配置
- **THEN** 只能写入/轮换，不能读取既有明文


### Requirement: 统一认证来源配置流程

后台 SHALL 通过认证来源、项目登录两个主要入口完成配置。来源创建 SHALL 按供应商显示必要字段，运行和可选管理凭据分别保存，稳定技术 key 自动生成。登录方式 SHALL 复用来源配置并独立验证、启停和发布到多个项目；SHALL 提供可操作的中文失败原因和检查记录。显示名称变化 SHALL NOT 改变 Runtime 指纹或账号归属。

#### Scenario: 来源保存后继续发布
- **WHEN** 管理员保存一个来源并选择稍后发布
- **THEN** 来源已保存且可以继续编辑，项目没有被自动发布

#### Scenario: 复用登录方式
- **WHEN** 管理员把已验证方式发布到第二个项目
- **THEN** 使用同一 Connection 和共用凭据，不要求重新导入或重复填写 Secret

#### Scenario: 修改展示名称
- **WHEN** 管理员修改来源或项目登录按钮名称
- **THEN** 稳定 key、身份映射和已验证 Runtime 指纹保持原有意义
