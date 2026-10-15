## ADDED Requirements

### Requirement: 文章读取区分缺失与故障

公开文章投影 SHALL 正确声明已发布状态，SDK SHALL 验证核心响应字段。文章SDK SHALL 只在详情HTTP404时返回null；网络错误、非404HTTP错误和不合契约响应 SHALL 抛出错误。列表失败 SHALL 不伪装为空列表。路径参数 SHALL 编码；相同进行中请求可合并，完成后新读取 SHALL 查询当前公开版本。

#### Scenario: 短暂服务故障
- **WHEN** 列表或详情请求遇到网络错误或HTTP503
- **THEN** 调用方获得错误，可显示故障/重试，不得到表示不存在的空结果

#### Scenario: 更新发布版本
- **WHEN** v1读取结束，v2草稿保存后读取，再发布v2并重新读取
- **THEN** SDK先返回v1，发布后返回v2，撤下后的详情为null
