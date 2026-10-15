# Spec Delta

## ADDED Requirements

### Requirement: 治理工作区可恢复且状态不倒退
服务工作区 SHALL 按Core最多50字的小写slug管理key/scope，失败/超时后保留输入并可重试；写入期间 SHALL 防止重复操作和输入变化。迟到轮询 SHALL 不覆盖更新后的状态，当前轮询恢复 SHALL 清除自己的故障，不清除表单校验错误。

#### Scenario: 登记失败重试
- **WHEN** 服务发现或编辑请求失败
- **THEN** 保留输入、解除忙碌并可重试；内置服务保护和服务端权限仍有效

#### Scenario: 轮询与写入竞争
- **WHEN** 写入成功后旧轮询才返回
- **THEN** 旧快照不覆盖新状态

#### Scenario: 空权限字段
- **WHEN** 登记无入口服务或明确清空入口权限
- **THEN** 使用null表达无设置，持久化为空；省略仍保留原值，不写入空串权限或非法空数组

### Requirement: Gateway回滚结果真实可见
Gateway回滚 SHALL 显示是否存在可回滚版本，成功后真实路由 SHALL 使用恢复配置；无历史 SHALL 不伪装为已修改配置。

#### Scenario: 实际路由恢复
- **WHEN** 管理员回滚一个造成目标失效的Gateway修改
- **THEN** 回读版本改变且实际受控管理请求恢复原目标
