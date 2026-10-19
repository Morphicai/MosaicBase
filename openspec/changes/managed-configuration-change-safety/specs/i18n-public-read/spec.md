# Spec Delta

## ADDED Requirements

### Requirement: 显式刷新取得当前词条

所选词条MF SDK SHALL 提供指定namespace/locale的显式刷新，跳过该key旧缓存和在途复用；TTL、源文回退与现有load/t/clearCache语义保持，失败不得伪装为空成功。

#### Scenario: 旧请求晚到
- **WHEN** 刷新开始前的旧请求在刷新新结果之后完成
- **THEN** 新缓存与界面不被旧响应覆盖，语言和namespace不串用

#### Scenario: 后台更新后的两种消费
- **WHEN** 后台保存词条后发起新的SSR请求，并在CSR显式刷新
- **THEN** 两处读取实际新值；不声称其他未刷新应用的缓存已经即时失效
