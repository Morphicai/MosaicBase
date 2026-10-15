# Spec Delta

## MODIFIED Requirements

### Requirement: 本地开发状态明确
控制台 SHALL 区分持久化数据库、原子状态缓存与实例限制。SQLite文件配合Redis SHALL 表达为受支持的单实例基础形态，SQLite内存或memory缓存 SHALL 仅表示开发条件；条件自检 SHALL 不冒充实际部署、云认证或容量验收。

#### Scenario: 本地 SQLite 开发
- **WHEN** 运行SQLite和memory缓存
- **THEN** 明确为单进程开发，生产基础条件未满足

#### Scenario: 持久化单实例
- **WHEN** 使用SQLite文件与Redis
- **THEN** 表示满足单实例基础条件及其限制，不提示必须更换外部数据库，也不声称已通过完整生产部署验收

## ADDED Requirements

### Requirement: 高级管理写流程可恢复
关联策略、争议审查与供应商设置 SHALL 真正保存并可重新读取。失败/超时 SHALL 保留输入并允许重试，忙时 SHALL 阻止重复写入和输入变化；供应商版本冲突 SHALL 不覆盖较新的配置。

#### Scenario: 关联策略校验
- **WHEN** 保存非法关联来源或JSON
- **THEN** 明确失败且旧策略不变，合法修改可保存回读

#### Scenario: 供应商设置冲突
- **WHEN** 管理员基于旧revision保存
- **THEN** 拒绝覆盖；重读当前设置后可再次保存
